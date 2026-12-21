import { DEV_AUTH_BYPASS } from '../config/constants';
import { DeviceType, SessionState, TransferRecord } from '../types';
import { createSignalingAdapter, SignalEnvelope, SignalingAdapter } from './signaling';
import {
  BUFFERED_HIGH_WATER,
  BUFFERED_LOW_THRESHOLD,
  DATA_CHUNK_BYTES,
  getRtcConfiguration,
  ICE_CONNECT_TIMEOUT_MS,
} from './webrtcConfig';

export interface LocalPeerIdentity {
  peerId: string;
  deviceName: string;
  deviceType: DeviceType;
  deviceFingerprint: string;
}

export interface PreparedTransferItem {
  index: number;
  name: string;
  filename: string;
  size: number;
  original_size: number;
  compressed_size: number;
  ratio_saved: number;
  file_count: number;
  compression_mode: string;
  sha256: string;
  packaged: 'raw' | 'zip';
  mode: 'individual' | 'zip' | 'auto_zip';
  archive_name: string;
  auto_extract: boolean;
  origin_path: string;
}

interface PreparedTransferManifest {
  transfer_id: string;
  mode: 'individual' | 'zip';
  items: PreparedTransferItem[];
}

export interface WebRTCConnectionEvent {
  session: SessionState;
  connectionKind: 'direct' | 'relay';
}

export class WebRTCRpcError extends Error {
  readonly status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = 'WebRTCRpcError';
    this.status = status;
  }
}

interface RpcPending {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: number;
}

interface ReceiveSlot {
  receiveId: string;
  activityId: string;
  item: PreparedTransferItem;
  received: number;
  startedAt: number;
  queue: Promise<void>;
  error: Error | null;
  eofReached: boolean;
  resolveEof: (() => void) | null;
  rejectEof: ((err: Error) => void) | null;
  waitEof: Promise<void>;
}

interface DataFrameHeader {
  tid: string;
  idx: number;
  off: number;
  len: number;
  eof: boolean;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function generateGlobalCode(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const code = 100000 + (arr[0] % 900000);
  return String(code);
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function encodeDataFrame(header: DataFrameHeader, payload: Uint8Array): ArrayBuffer {
  const headerBytes = textEncoder.encode(JSON.stringify(header));
  const buffer = new ArrayBuffer(4 + headerBytes.byteLength + payload.byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, headerBytes.byteLength, false);
  const out = new Uint8Array(buffer);
  out.set(headerBytes, 4);
  out.set(payload, 4 + headerBytes.byteLength);
  return buffer;
}

function decodeDataFrame(buffer: ArrayBuffer): { header: DataFrameHeader; payload: Uint8Array } {
  const view = new DataView(buffer);
  const headerLen = view.getUint32(0, false);
  const headerSlice = new Uint8Array(buffer, 4, headerLen);
  const header = JSON.parse(textDecoder.decode(headerSlice)) as DataFrameHeader;
  const payload = new Uint8Array(buffer, 4 + headerLen, buffer.byteLength - 4 - headerLen);
  return { header, payload };
}

function waitForBufferedAmountLow(channel: RTCDataChannel): Promise<void> {
  if (channel.bufferedAmount <= BUFFERED_HIGH_WATER) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      channel.removeEventListener('bufferedamountlow', onLow);
      channel.removeEventListener('close', onClose);
      channel.removeEventListener('error', onError);
    };
    const onLow = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      reject(new Error('WebRTC data channel closed during transfer'));
    };
    const onError = () => {
      cleanup();
      reject(new Error('WebRTC data channel error during transfer'));
    };
    channel.addEventListener('bufferedamountlow', onLow);
    channel.addEventListener('close', onClose);
    channel.addEventListener('error', onError);
  });
}

async function fetchJsonError(resp: Response, fallback: string): Promise<{ message: string; status: number }> {
  let message = fallback;
  try {
    const data = await resp.json();
    if (data && typeof data.detail === 'string') {
      message = data.detail;
    }
  } catch {
    void 0;
  }
  return { message, status: resp.status };
}

async function postActivity(payload: Record<string, unknown>): Promise<TransferRecord | null> {
  try {
    const resp = await fetch('/api/local/transfer/activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) return null;
    return (await resp.json()) as TransferRecord;
  } catch {
    return null;
  }
}

async function detectConnectionKind(pc: RTCPeerConnection): Promise<'direct' | 'relay'> {
  try {
    const stats = await pc.getStats();
    let selectedPair: Record<string, unknown> | null = null;
    stats.forEach((report) => {
      const rec = report as unknown as Record<string, unknown>;
      if (rec.type === 'transport' && typeof rec.selectedCandidatePairId === 'string') {
        const pair = stats.get(rec.selectedCandidatePairId) as unknown as Record<string, unknown> | undefined;
        if (pair) selectedPair = pair;
      }
    });
    if (!selectedPair) {
      stats.forEach((report) => {
        const rec = report as unknown as Record<string, unknown>;
        if (rec.type === 'candidate-pair' && (rec.nominated || rec.selected) && rec.state === 'succeeded') {
          selectedPair = rec;
        }
      });
    }
    if (!selectedPair) return 'direct';
    const pairRec = selectedPair as Record<string, unknown>;
    const localCand = typeof pairRec.localCandidateId === 'string'
      ? (stats.get(pairRec.localCandidateId) as unknown as Record<string, unknown> | undefined)
      : undefined;
    const remoteCand = typeof pairRec.remoteCandidateId === 'string'
      ? (stats.get(pairRec.remoteCandidateId) as unknown as Record<string, unknown> | undefined)
      : undefined;
    if (localCand?.candidateType === 'relay' || remoteCand?.candidateType === 'relay') {
      return 'relay';
    }
    return 'direct';
  } catch {
    return 'direct';
  }
}

export class WebRTCTransport {
  private readonly instanceId = makeUuid();
  private hostAdapter: SignalingAdapter | null = null;
  private hostRoomCode = '';
  private activeAdapter: SignalingAdapter | null = null;
  private pc: RTCPeerConnection | null = null;
  private rpcChannel: RTCDataChannel | null = null;
  private dataChannel: RTCDataChannel | null = null;
  private localIdentity: LocalPeerIdentity | null = null;
  private remoteIdentity: LocalPeerIdentity | null = null;
  private role: 'host' | 'guest' | null = null;
  private roomCode = '';
  private sessionId = '';
  private activePeerId: string | null = null;
  private pendingPeerId: string | null = null;
  private iceQueue: RTCIceCandidateInit[] = [];
  private rpcPending = new Map<string, RpcPending>();
  private receiveSlots = new Map<string, ReceiveSlot>();
  private connectionKind: 'direct' | 'relay' = 'direct';
  private connected = false;
  private hostConnectTimer: number | null = null;
  private onConnectedCb: ((event: WebRTCConnectionEvent) => void) | null = null;
  private onDisconnectedCb: ((reason?: string) => void) | null = null;
  private onHostStatusCb: ((status: 'idle' | 'ready' | 'negotiating' | 'connected') => void) | null = null;

  setCallbacks(callbacks: {
    onConnected?: (event: WebRTCConnectionEvent) => void;
    onDisconnected?: (reason?: string) => void;
    onHostStatus?: (status: 'idle' | 'ready' | 'negotiating' | 'connected') => void;
  }): void {
    this.onConnectedCb = callbacks.onConnected ?? null;
    this.onDisconnectedCb = callbacks.onDisconnected ?? null;
    this.onHostStatusCb = callbacks.onHostStatus ?? null;
  }

  get isConnected(): boolean {
    return this.connected && this.rpcChannel?.readyState === 'open' && this.dataChannel?.readyState === 'open';
  }

  get activeConnectionKind(): 'direct' | 'relay' {
    return this.connectionKind;
  }

  get currentRoomCode(): string {
    return this.hostRoomCode || this.roomCode;
  }

  async startHosting(roomCode: string, localIdentity: LocalPeerIdentity): Promise<void> {
    this.localIdentity = localIdentity;
    if (this.hostAdapter && this.hostRoomCode === roomCode) {
      this.onHostStatusCb?.(this.connected ? 'connected' : this.pendingPeerId ? 'negotiating' : 'ready');
      return;
    }
    await this.stopHosting();
    const adapter = createSignalingAdapter(roomCode, this.instanceId);
    this.hostAdapter = adapter;
    this.hostRoomCode = roomCode;
    adapter.onMessage((msg) => {
      void this.handleHostSignal(msg);
    });
    await adapter.connect();
    this.onHostStatusCb?.('ready');
  }

  async stopHosting(): Promise<void> {
    if (this.hostAdapter) {
      const adapter = this.hostAdapter;
      this.hostAdapter = null;
      this.hostRoomCode = '';
      if (this.activeAdapter === adapter) {
        this.activeAdapter = null;
      }
      await adapter.close();
    }
    if (!this.connected) {
      this.onHostStatusCb?.('idle');
    }
  }

  private async handleHostSignal(msg: SignalEnvelope): Promise<void> {
    const adapter = this.hostAdapter;
    if (!adapter || !this.localIdentity) return;

    if (msg.type === 'join-request') {
      const reqCode = String(msg.payload?.code ?? '').trim();
      if (this.activePeerId && msg.senderId !== this.activePeerId) {
        await adapter.send({
          type: 'join-reject',
          targetId: msg.senderId,
          payload: {
            status: 403,
            message: 'Session locked to 2 authenticated peers',
          },
        });
        return;
      }
      if (this.pendingPeerId && msg.senderId !== this.pendingPeerId) {
        await adapter.send({
          type: 'join-reject',
          targetId: msg.senderId,
          payload: {
            status: 403,
            message: 'Session locked to 2 authenticated peers',
          },
        });
        return;
      }
      if (reqCode !== this.hostRoomCode) {
        await adapter.send({
          type: 'join-reject',
          targetId: msg.senderId,
          payload: {
            status: 403,
            message: 'Invalid global pairing code',
          },
        });
        return;
      }

      this.pendingPeerId = msg.senderId;
      this.activeAdapter = adapter;
      this.role = 'host';
      this.roomCode = this.hostRoomCode;
      this.sessionId = makeUuid();
      this.remoteIdentity = {
        peerId: String(msg.payload?.peerId ?? msg.senderId),
        deviceName: String(msg.payload?.peerName ?? 'Remote Peer'),
        deviceType: msg.payload?.deviceType === 'laptop' ? 'laptop' : 'desktop',
        deviceFingerprint: String(msg.payload?.deviceFingerprint ?? msg.senderId),
      };
      this.onHostStatusCb?.('negotiating');

      try {
        await this.setupHostPeerConnection(adapter, msg.senderId);
      } catch {
        this.pendingPeerId = null;
        this.teardownPeerConnection();
        this.onHostStatusCb?.('ready');
      }
      return;
    }

    if (msg.senderId !== this.pendingPeerId && msg.senderId !== this.activePeerId) {
      return;
    }

    if (msg.type === 'sdp-answer' && this.pc) {
      const sdp = msg.payload?.sdp as RTCSessionDescriptionInit | undefined;
      if (sdp) {
        await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await this.flushIceQueue();
      }
      return;
    }

    if (msg.type === 'ice-candidate' && this.pc) {
      const candidate = msg.payload?.candidate as RTCIceCandidateInit | undefined;
      if (candidate) {
        if (this.pc.remoteDescription) {
          await this.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
        } else {
          this.iceQueue.push(candidate);
        }
      }
      return;
    }

    if (msg.type === 'session-close') {
      await this.handleRemoteDisconnect('Peer closed the session');
    }
  }

  private async setupHostPeerConnection(adapter: SignalingAdapter, targetId: string): Promise<void> {
    this.teardownPeerConnection();
    const pc = new RTCPeerConnection(getRtcConfiguration());
    this.pc = pc;
    this.iceQueue = [];

    const rpc = pc.createDataChannel('proxshare-rpc', { ordered: true });
    const data = pc.createDataChannel('proxshare-data', { ordered: true });
    this.attachRpcChannel(rpc);
    this.attachDataChannel(data);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        void adapter.send({
          type: 'ice-candidate',
          targetId,
          payload: { candidate: event.candidate.toJSON() },
        });
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') {
        if (this.connected || this.pendingPeerId) {
          void this.handleRemoteDisconnect('WebRTC connection lost');
        }
      }
    };

    if (this.hostConnectTimer !== null) {
      window.clearTimeout(this.hostConnectTimer);
    }
    this.hostConnectTimer = window.setTimeout(() => {
      if (!this.connected && this.pendingPeerId === targetId) {
        this.pendingPeerId = null;
        this.teardownPeerConnection();
        this.onHostStatusCb?.('ready');
      }
    }, ICE_CONNECT_TIMEOUT_MS);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await adapter.send({
      type: 'sdp-offer',
      targetId,
      payload: {
        sdp: pc.localDescription?.toJSON(),
        sessionId: this.sessionId,
        peerId: this.localIdentity?.peerId,
        peerName: this.localIdentity?.deviceName,
        deviceType: this.localIdentity?.deviceType,
        deviceFingerprint: this.localIdentity?.deviceFingerprint,
      },
    });
  }

  async connectToRoom(
    rawRoomCode: string,
    localIdentity: LocalPeerIdentity
  ): Promise<WebRTCConnectionEvent> {
    const cleanCode = rawRoomCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      throw new WebRTCRpcError('Enter a valid 6-digit global pairing code', 400);
    }
    if (this.hostRoomCode && cleanCode === this.hostRoomCode) {
      throw new WebRTCRpcError('Cannot connect to your own global pairing code', 400);
    }
    if (this.connected) {
      throw new WebRTCRpcError('Session locked to 2 authenticated peers', 403);
    }

    this.localIdentity = localIdentity;
    this.role = 'guest';
    this.roomCode = cleanCode;
    const adapter = createSignalingAdapter(cleanCode, this.instanceId);
    this.activeAdapter = adapter;

    let remoteSignalId: string | null = null;
    const pc = new RTCPeerConnection(getRtcConfiguration());
    this.pc = pc;
    this.iceQueue = [];

    return await new Promise<WebRTCConnectionEvent>((resolve, reject) => {
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        this.teardownPeerConnection();
        void adapter.close();
        if (this.activeAdapter === adapter) {
          this.activeAdapter = null;
        }
        this.role = null;
        this.roomCode = '';
        this.pendingPeerId = null;
        reject(err);
      };

      const succeed = async () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        const kind = await detectConnectionKind(pc);
        this.connectionKind = kind;
        this.connected = true;
        this.activePeerId = remoteSignalId;
        const event = this.buildConnectionEvent(kind);
        this.onConnectedCb?.(event);
        resolve(event);
      };

      const timer = window.setTimeout(() => {
        fail(new WebRTCRpcError('WebRTC connection timed out. Check the 6-digit code or network NAT.', 408));
      }, ICE_CONNECT_TIMEOUT_MS);

      const maybeReady = () => {
        if (this.rpcChannel?.readyState === 'open' && this.dataChannel?.readyState === 'open') {
          void succeed();
        }
      };

      pc.ondatachannel = (event) => {
        if (event.channel.label === 'proxshare-rpc') {
          this.attachRpcChannel(event.channel, maybeReady);
        } else if (event.channel.label === 'proxshare-data') {
          this.attachDataChannel(event.channel, maybeReady);
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate && remoteSignalId) {
          void adapter.send({
            type: 'ice-candidate',
            targetId: remoteSignalId,
            payload: { candidate: event.candidate.toJSON() },
          });
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') {
          if (!settled) {
            fail(new WebRTCRpcError('Could not establish a direct WebRTC connection.', 502));
          } else {
            void this.handleRemoteDisconnect('WebRTC connection lost');
          }
        }
      };

      adapter.onMessage((msg) => {
        void (async () => {
          if (msg.type === 'join-reject') {
            const status = Number(msg.payload?.status ?? 403);
            const message = String(msg.payload?.message ?? 'Session locked to 2 authenticated peers');
            fail(new WebRTCRpcError(message, status));
            return;
          }
          if (msg.type === 'sdp-offer') {
            if (remoteSignalId && remoteSignalId !== msg.senderId) return;
            remoteSignalId = msg.senderId;
            this.pendingPeerId = msg.senderId;
            this.sessionId = String(msg.payload?.sessionId ?? makeUuid());
            this.remoteIdentity = {
              peerId: String(msg.payload?.peerId ?? msg.senderId),
              deviceName: String(msg.payload?.peerName ?? 'Remote Peer'),
              deviceType: msg.payload?.deviceType === 'laptop' ? 'laptop' : 'desktop',
              deviceFingerprint: String(msg.payload?.deviceFingerprint ?? msg.senderId),
            };
            const sdp = msg.payload?.sdp as RTCSessionDescriptionInit | undefined;
            if (!sdp) return;
            await pc.setRemoteDescription(new RTCSessionDescription(sdp));
            await this.flushIceQueue();
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await adapter.send({
              type: 'sdp-answer',
              targetId: msg.senderId,
              payload: { sdp: pc.localDescription?.toJSON() },
            });
            return;
          }
          if (msg.type === 'ice-candidate') {
            if (remoteSignalId && remoteSignalId !== msg.senderId) return;
            const candidate = msg.payload?.candidate as RTCIceCandidateInit | undefined;
            if (candidate) {
              if (pc.remoteDescription) {
                await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
              } else {
                this.iceQueue.push(candidate);
              }
            }
            return;
          }
          if (msg.type === 'session-close') {
            if (settled) {
              await this.handleRemoteDisconnect('Peer closed the session');
            } else {
              fail(new WebRTCRpcError('Host closed the session', 403));
            }
          }
        })();
      });

      adapter
        .connect()
        .then(() =>
          adapter.send({
            type: 'join-request',
            payload: {
              code: cleanCode,
              peerId: localIdentity.peerId,
              peerName: localIdentity.deviceName,
              deviceType: localIdentity.deviceType,
              deviceFingerprint: localIdentity.deviceFingerprint,
            },
          })
        )
        .catch((err) => {
          fail(err instanceof Error ? err : new Error('Failed to join signaling channel'));
        });
    });
  }

  private async flushIceQueue(): Promise<void> {
    if (!this.pc) return;
    const queued = [...this.iceQueue];
    this.iceQueue = [];
    for (const candidate of queued) {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    }
  }

  private attachRpcChannel(channel: RTCDataChannel, onGuestOpen?: () => void): void {
    this.rpcChannel = channel;
    channel.onopen = () => {
      if (onGuestOpen) {
        onGuestOpen();
        return;
      }
      void this.maybeFinalizeHostConnection();
    };
    channel.onmessage = (event) => {
      if (typeof event.data !== 'string') return;
      void this.handleRpcMessage(event.data);
    };
    channel.onclose = () => {
      if (this.connected) {
        void this.handleRemoteDisconnect('Peer disconnected');
      }
    };
  }

  private attachDataChannel(channel: RTCDataChannel, onGuestOpen?: () => void): void {
    this.dataChannel = channel;
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = BUFFERED_LOW_THRESHOLD;
    channel.onopen = () => {
      if (onGuestOpen) {
        onGuestOpen();
        return;
      }
      void this.maybeFinalizeHostConnection();
    };
    channel.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        this.handleDataFrame(event.data);
      }
    };
    channel.onclose = () => {
      this.failAllReceiveSlots(new Error('Data channel closed'));
      if (this.connected) {
        void this.handleRemoteDisconnect('Peer disconnected');
      }
    };
  }

  private async maybeFinalizeHostConnection(): Promise<void> {
    if (this.role !== 'host' || this.connected || !this.pc) return;
    if (this.rpcChannel?.readyState !== 'open' || this.dataChannel?.readyState !== 'open') {
      return;
    }
    if (this.hostConnectTimer !== null) {
      window.clearTimeout(this.hostConnectTimer);
      this.hostConnectTimer = null;
    }
    const kind = await detectConnectionKind(this.pc);
    this.connectionKind = kind;
    this.connected = true;
    this.activePeerId = this.pendingPeerId;
    this.pendingPeerId = null;
    this.onHostStatusCb?.('connected');
    this.onConnectedCb?.(this.buildConnectionEvent(kind));
  }

  private buildConnectionEvent(kind: 'direct' | 'relay'): WebRTCConnectionEvent {
    const localId = this.localIdentity?.peerId ?? 'local';
    const remote = this.remoteIdentity ?? {
      peerId: 'remote',
      deviceName: 'Remote Peer',
      deviceType: 'desktop' as DeviceType,
      deviceFingerprint: 'remote',
    };
    const transport = kind === 'relay' ? 'webrtc-relay' : 'webrtc';
    const session: SessionState = {
      active: true,
      locked: true,
      session_id: this.sessionId || makeUuid(),
      peer_a: this.role === 'host' ? localId : remote.peerId,
      peer_b: this.role === 'host' ? remote.peerId : localId,
      role: this.role,
      transport,
      connection_kind: kind,
      locked_at: Date.now(),
      remote_peer: {
        peer_id: remote.peerId,
        device_name: remote.deviceName,
        device_type: remote.deviceType,
        device_fingerprint: remote.deviceFingerprint,
        ip: 'webrtc',
        port: 0,
      },
      pairing_pin: this.hostRoomCode || this.roomCode,
    };
    return { session, connectionKind: kind };
  }

  private sendRpcRaw(payload: Record<string, unknown>): void {
    if (!this.rpcChannel || this.rpcChannel.readyState !== 'open') {
      throw new WebRTCRpcError('WebRTC RPC channel is not open', 502);
    }
    this.rpcChannel.send(JSON.stringify(payload));
  }

  async callRpc<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 30000
  ): Promise<T> {
    if (!this.rpcChannel || this.rpcChannel.readyState !== 'open') {
      throw new WebRTCRpcError('WebRTC session is not connected', 403);
    }
    const id = makeUuid();
    return await new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.rpcPending.delete(id);
        reject(new WebRTCRpcError(`RPC timeout for ${method}`, 504));
      }, timeoutMs);
      this.rpcPending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });
      try {
        this.sendRpcRaw({ id, method, params });
      } catch (err) {
        window.clearTimeout(timer);
        this.rpcPending.delete(id);
        reject(err instanceof Error ? err : new Error('Failed to send RPC'));
      }
    });
  }

  private async handleRpcMessage(raw: string): Promise<void> {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof msg.method === 'string' && typeof msg.id === 'string') {
      const id = msg.id;
      const method = msg.method;
      const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<string, unknown>;
      try {
        const data = await this.handleIncomingRpc(method, params);
        this.sendRpcRaw({ id, ok: true, data });
      } catch (err) {
        const status = err instanceof WebRTCRpcError ? err.status : 500;
        const message = err instanceof Error ? err.message : 'Remote RPC error';
        try {
          this.sendRpcRaw({ id, ok: false, status, error: message });
        } catch {
          void 0;
        }
      }
      return;
    }

    if (typeof msg.id === 'string') {
      const pending = this.rpcPending.get(msg.id);
      if (!pending) return;
      this.rpcPending.delete(msg.id);
      window.clearTimeout(pending.timer);
      if (msg.ok) {
        pending.resolve(msg.data);
      } else {
        const status = Number(msg.status ?? 500);
        const errorText = String(msg.error ?? 'Remote peer error');
        pending.reject(new WebRTCRpcError(errorText, status));
      }
    }
  }

  private async handleIncomingRpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (method === 'session-close') {
      window.setTimeout(() => {
        void this.handleRemoteDisconnect('Peer closed the session');
      }, 20);
      return { closed: true };
    }

    if (method === 'push-init') {
      const transferId = String(params.transfer_id ?? '');
      const item = params.item as PreparedTransferItem;
      const targetDir = String(params.target_dir ?? '');
      const fromName = String(params.from_name ?? this.remoteIdentity?.deviceName ?? 'Remote Peer');
      const toName = String(params.to_name ?? this.localIdentity?.deviceName ?? 'This PC');
      return await this.openReceiveSlot(transferId, item, targetDir, 'push', fromName, toName);
    }

    if (method === 'transfer-complete') {
      const transferId = String(params.transfer_id ?? '');
      const index = Number(params.index ?? 0);
      const sha256 = String(params.sha256 ?? '');
      const speedMbps = Number(params.speed_mbps ?? 0);
      return await this.finishReceiveSlot(`${transferId}:${index}`, sha256, speedMbps);
    }

    if (method === 'transfer-abort') {
      const transferId = String(params.transfer_id ?? '');
      const index = Number(params.index ?? 0);
      await this.abortReceiveSlot(`${transferId}:${index}`);
      return { aborted: true };
    }

    if (method === 'pull-request') {
      const resp = await fetch('/api/local/transfer/prepare-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paths: params.paths,
          mode: params.mode ?? 'individual',
          archive_name: params.archive_name ?? '',
          auto_extract: Boolean(params.auto_extract),
        }),
      });
      if (!resp.ok) {
        const err = await fetchJsonError(resp, 'Failed to prepare remote transfer');
        throw new WebRTCRpcError(err.message, err.status);
      }
      return await resp.json();
    }

    if (method === 'pull-item-start') {
      const transferId = String(params.transfer_id ?? '');
      const item = params.item as PreparedTransferItem;
      void this.streamPreparedItem(transferId, item).catch(() => {});
      return { started: true };
    }

    if (method === 'transfer-finalize') {
      const transferId = String(params.transfer_id ?? '');
      await fetch(`/api/local/transfer/finalize/${encodeURIComponent(transferId)}`, {
        method: 'POST',
      }).catch(() => {});
      return { finalized: true };
    }

    if (method === 'transfer-ack') {
      return { ok: true };
    }

    const resp = await fetch('/api/local/rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: method, payload: params }),
    });
    if (!resp.ok) {
      const err = await fetchJsonError(resp, `Local RPC failed for ${method}`);
      throw new WebRTCRpcError(err.message, err.status);
    }
    const body = (await resp.json()) as { data: unknown };
    return body.data;
  }

  private async openReceiveSlot(
    transferId: string,
    item: PreparedTransferItem,
    targetDir: string,
    direction: 'push' | 'pull',
    fromName: string,
    toName: string
  ): Promise<{ receive_id: string; activity_id: string }> {
    const resp = await fetch('/api/local/transfer/receive/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target_dir: targetDir,
        filename: item.filename,
        auto_extract: item.auto_extract,
        expected_sha256: item.sha256,
        mode: item.mode,
        direction,
        from_name: fromName,
        to_name: toName,
        original_size: item.original_size,
        compressed_size: item.compressed_size,
        ratio_saved: item.ratio_saved,
        archive_name: item.archive_name,
        file_count: item.file_count,
        compression_mode: item.compression_mode,
        source_path: item.origin_path,
        record_activity: true,
      }),
    });
    if (!resp.ok) {
      const err = await fetchJsonError(resp, 'Failed to initialize receiving file');
      throw new WebRTCRpcError(err.message, err.status);
    }
    const started = (await resp.json()) as { receive_id: string; activity_id: string };
    let resolveEof: (() => void) | null = null;
    let rejectEof: ((err: Error) => void) | null = null;
    const waitEof = new Promise<void>((res, rej) => {
      resolveEof = res;
      rejectEof = rej;
    });
    const key = `${transferId}:${item.index}`;
    this.receiveSlots.set(key, {
      receiveId: started.receive_id,
      activityId: started.activity_id,
      item,
      received: 0,
      startedAt: performance.now(),
      queue: Promise.resolve(),
      error: null,
      eofReached: false,
      resolveEof,
      rejectEof,
      waitEof,
    });
    return started;
  }

  private handleDataFrame(buffer: ArrayBuffer): void {
    let header: DataFrameHeader;
    let payload: Uint8Array;
    try {
      const parsed = decodeDataFrame(buffer);
      header = parsed.header;
      payload = parsed.payload;
    } catch {
      return;
    }
    const key = `${header.tid}:${header.idx}`;
    const slot = this.receiveSlots.get(key);
    if (!slot || slot.error) return;

    slot.queue = slot.queue
      .then(async () => {
        if (slot.error) return;
        if (payload.byteLength > 0) {
          const copy = payload.slice().buffer;
          const resp = await fetch(`/api/local/transfer/receive/chunk/${encodeURIComponent(slot.receiveId)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: copy,
          });
          if (!resp.ok) {
            const err = await fetchJsonError(resp, 'Failed to write incoming chunk');
            throw new WebRTCRpcError(err.message, err.status);
          }
          slot.received += payload.byteLength;
        }
        if (header.eof) {
          slot.eofReached = true;
          slot.resolveEof?.();
        }
      })
      .catch((err) => {
        const error = err instanceof Error ? err : new Error('Incoming chunk write failed');
        slot.error = error;
        slot.rejectEof?.(error);
      });
  }

  private async finishReceiveSlot(key: string, sha256: string, speedMbps: number): Promise<Record<string, unknown>> {
    const slot = this.receiveSlots.get(key);
    if (!slot) {
      throw new WebRTCRpcError('Receive slot not found', 404);
    }
    try {
      if (!slot.eofReached) {
        await slot.waitEof;
      }
      await slot.queue;
      if (slot.error) {
        throw slot.error;
      }
      const resp = await fetch(`/api/local/transfer/receive/finish/${encodeURIComponent(slot.receiveId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sha256: sha256 || slot.item.sha256,
          auto_extract: slot.item.auto_extract,
          mode: slot.item.mode,
          speed_mbps: speedMbps,
        }),
      });
      if (!resp.ok) {
        const err = await fetchJsonError(resp, 'Failed to finalize received file');
        throw new WebRTCRpcError(err.message, err.status);
      }
      return (await resp.json()) as Record<string, unknown>;
    } finally {
      this.receiveSlots.delete(key);
    }
  }

  private async abortReceiveSlot(key: string): Promise<void> {
    const slot = this.receiveSlots.get(key);
    if (!slot) return;
    this.receiveSlots.delete(key);
    slot.rejectEof?.(new Error('Transfer aborted'));
    await fetch(`/api/local/transfer/receive/abort/${encodeURIComponent(slot.receiveId)}`, {
      method: 'POST',
    }).catch(() => {});
  }

  private failAllReceiveSlots(err: Error): void {
    for (const [key, slot] of Array.from(this.receiveSlots.entries())) {
      this.receiveSlots.delete(key);
      slot.error = err;
      slot.rejectEof?.(err);
      void fetch(`/api/local/transfer/receive/abort/${encodeURIComponent(slot.receiveId)}`, {
        method: 'POST',
      }).catch(() => {});
    }
  }

  private async streamPreparedItem(
    transferId: string,
    item: PreparedTransferItem,
    onProgress?: (progress: number, speedMBps: number) => void
  ): Promise<{ speedMBps: number }> {
    const channel = this.dataChannel;
    if (!channel || channel.readyState !== 'open') {
      throw new WebRTCRpcError('WebRTC data channel is not open', 502);
    }
    const total = item.size;
    let offset = 0;
    const startedAt = performance.now();
    let lastSpeed = 0;

    if (total === 0) {
      await waitForBufferedAmountLow(channel);
      channel.send(encodeDataFrame({ tid: transferId, idx: item.index, off: 0, len: 0, eof: true }, new Uint8Array(0)));
      onProgress?.(100, 0);
      return { speedMBps: 0 };
    }

    while (offset < total) {
      const length = Math.min(DATA_CHUNK_BYTES, total - offset);
      const url = `/api/local/transfer/chunk/${encodeURIComponent(transferId)}/${item.index}?offset=${offset}&length=${length}`;
      const resp = await fetch(url);
      if (!resp.ok) {
        const err = await fetchJsonError(resp, 'Failed to read transfer chunk');
        throw new WebRTCRpcError(err.message, err.status);
      }
      const chunkBuf = await resp.arrayBuffer();
      const payload = new Uint8Array(chunkBuf);
      const eof = offset + payload.byteLength >= total || resp.headers.get('X-Item-EOF') === 'true';

      await waitForBufferedAmountLow(channel);
      channel.send(
        encodeDataFrame(
          {
            tid: transferId,
            idx: item.index,
            off: offset,
            len: payload.byteLength,
            eof,
          },
          payload
        )
      );

      offset += payload.byteLength;
      const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.001);
      lastSpeed = Math.round(((offset / elapsedSec) / (1024 * 1024)) * 100) / 100;
      const pct = Math.min(99, Math.floor((offset / total) * 100));
      onProgress?.(pct, lastSpeed);
      if (eof || payload.byteLength === 0) break;
    }

    return { speedMBps: lastSpeed };
  }

  async pushFiles(
    paths: string[],
    targetDir: string,
    options: { mode?: 'individual' | 'zip'; archiveName?: string; autoExtract?: boolean } = {}
  ): Promise<TransferRecord[]> {
    if (!this.isConnected) {
      throw new WebRTCRpcError('WebRTC session is not connected', 403);
    }
    const mode = options.mode ?? 'individual';
    const fromName = this.localIdentity?.deviceName ?? 'This PC';
    const toName = this.remoteIdentity?.deviceName ?? 'Remote Peer';
    const preActivityId = makeUuid();
    if (mode === 'zip') {
      await postActivity({
        id: preActivityId,
        name: options.archiveName || 'Bundle.zip',
        path: paths[0] ?? '',
        direction: 'push',
        from_name: fromName,
        to_name: toName,
        status: 'transferring',
        stage: 'compressing',
        progress: 0,
        mode: 'zip',
        file_count: paths.length,
        archive_name: options.archiveName || '',
        auto_extracted: Boolean(options.autoExtract),
        target_dir: targetDir,
      });
    }

    const prepResp = await fetch('/api/local/transfer/prepare-send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        paths,
        mode,
        archive_name: options.archiveName ?? '',
        auto_extract: Boolean(options.autoExtract),
      }),
    });
    if (!prepResp.ok) {
      const err = await fetchJsonError(prepResp, 'Failed to prepare outgoing files');
      if (mode === 'zip') {
        await postActivity({
          id: preActivityId,
          name: options.archiveName || 'Bundle.zip',
          path: paths[0] ?? '',
          direction: 'push',
          from_name: fromName,
          to_name: toName,
          status: 'failed',
          stage: 'failed',
          progress: 0,
          mode: 'zip',
          target_dir: targetDir,
        });
      }
      throw new WebRTCRpcError(err.message, err.status);
    }
    const manifest = (await prepResp.json()) as PreparedTransferManifest;
    const records: TransferRecord[] = [];

    try {
      for (const item of manifest.items) {
        const activityId = mode === 'zip' ? preActivityId : makeUuid();
        let lastActivityPush = 0;
        await postActivity({
          id: activityId,
          name: item.name,
          path: item.origin_path,
          direction: 'push',
          from_name: fromName,
          to_name: toName,
          status: 'transferring',
          stage: 'transferring',
          progress: 0,
          mode: item.mode,
          original_size: item.original_size,
          compressed_size: item.compressed_size,
          ratio_saved: item.ratio_saved,
          archive_name: item.archive_name,
          auto_extracted: item.auto_extract,
          file_count: item.file_count,
          compression_mode: item.compression_mode,
          target_dir: targetDir,
        });

        await this.callRpc('push-init', {
          transfer_id: manifest.transfer_id,
          item,
          target_dir: targetDir,
          from_name: fromName,
          to_name: toName,
        });

        try {
          const { speedMBps } = await this.streamPreparedItem(manifest.transfer_id, item, (pct, speed) => {
            const now = performance.now();
            if (now - lastActivityPush >= 220) {
              lastActivityPush = now;
              void postActivity({
                id: activityId,
                name: item.name,
                path: item.origin_path,
                direction: 'push',
                from_name: fromName,
                to_name: toName,
                status: 'transferring',
                stage: 'transferring',
                progress: pct,
                speed_mbps: speed,
                mode: item.mode,
                original_size: item.original_size,
                compressed_size: item.compressed_size,
                ratio_saved: item.ratio_saved,
                archive_name: item.archive_name,
                auto_extracted: item.auto_extract,
                file_count: item.file_count,
                compression_mode: item.compression_mode,
                target_dir: targetDir,
              });
            }
          });

          if (item.auto_extract) {
            await postActivity({
              id: activityId,
              name: item.name,
              path: item.origin_path,
              direction: 'push',
              from_name: fromName,
              to_name: toName,
              status: 'transferring',
              stage: 'extracting',
              progress: 99,
              speed_mbps: speedMBps,
              mode: item.mode,
              original_size: item.original_size,
              compressed_size: item.compressed_size,
              ratio_saved: item.ratio_saved,
              archive_name: item.archive_name,
              auto_extracted: item.auto_extract,
              file_count: item.file_count,
              compression_mode: item.compression_mode,
              target_dir: targetDir,
            });
          }

          const finishMeta = await this.callRpc<Record<string, unknown>>('transfer-complete', {
            transfer_id: manifest.transfer_id,
            index: item.index,
            sha256: item.sha256,
            speed_mbps: speedMBps,
          }, 120000);

          const finalSha = String(finishMeta.extracted_sha256 || finishMeta.sha256 || item.sha256);
          const completed = await postActivity({
            id: activityId,
            name: item.name,
            path: item.origin_path,
            direction: 'push',
            from_name: fromName,
            to_name: toName,
            status: 'completed',
            stage: 'completed',
            progress: 100,
            speed_mbps: speedMBps,
            mode: item.mode,
            original_size: item.original_size,
            compressed_size: item.compressed_size,
            ratio_saved: item.ratio_saved,
            archive_name: item.archive_name,
            auto_extracted: item.auto_extract,
            file_count: item.file_count,
            compression_mode: item.compression_mode,
            target_dir: targetDir,
            sha256: finalSha,
          });
          if (completed) records.push(completed);
        } catch (err) {
          await this.callRpc('transfer-abort', {
            transfer_id: manifest.transfer_id,
            index: item.index,
          }).catch(() => {});
          await postActivity({
            id: activityId,
            name: item.name,
            path: item.origin_path,
            direction: 'push',
            from_name: fromName,
            to_name: toName,
            status: 'failed',
            stage: 'failed',
            progress: 0,
            mode: item.mode,
            original_size: item.original_size,
            compressed_size: item.compressed_size,
            ratio_saved: item.ratio_saved,
            archive_name: item.archive_name,
            auto_extracted: item.auto_extract,
            file_count: item.file_count,
            compression_mode: item.compression_mode,
            target_dir: targetDir,
          });
          throw err;
        }
      }
      return records;
    } finally {
      await fetch(`/api/local/transfer/finalize/${encodeURIComponent(manifest.transfer_id)}`, {
        method: 'POST',
      }).catch(() => {});
    }
  }

  async pullFiles(
    paths: string[],
    targetDir: string,
    options: { mode?: 'individual' | 'zip'; archiveName?: string; autoExtract?: boolean } = {}
  ): Promise<TransferRecord[]> {
    if (!this.isConnected) {
      throw new WebRTCRpcError('WebRTC session is not connected', 403);
    }
    const mode = options.mode ?? 'individual';
    const fromName = this.remoteIdentity?.deviceName ?? 'Remote Peer';
    const toName = this.localIdentity?.deviceName ?? 'This PC';
    const manifest = await this.callRpc<PreparedTransferManifest>(
      'pull-request',
      {
        paths,
        mode,
        archive_name: options.archiveName ?? '',
        auto_extract: Boolean(options.autoExtract),
      },
      120000
    );

    const records: TransferRecord[] = [];
    try {
      for (const item of manifest.items) {
        const key = `${manifest.transfer_id}:${item.index}`;
        const slotMeta = await this.openReceiveSlot(
          manifest.transfer_id,
          item,
          targetDir,
          'pull',
          fromName,
          toName
        );
        try {
          await this.callRpc('pull-item-start', {
            transfer_id: manifest.transfer_id,
            item,
          });
          const finishMeta = await this.finishReceiveSlot(key, item.sha256, 0);
          const finalSha = String(finishMeta.extracted_sha256 || finishMeta.sha256 || item.sha256);
          const completed = await postActivity({
            id: slotMeta.activity_id,
            name: item.name,
            path: item.origin_path,
            direction: 'pull',
            from_name: fromName,
            to_name: toName,
            status: 'completed',
            stage: 'completed',
            progress: 100,
            mode: item.mode,
            original_size: item.original_size,
            compressed_size: item.compressed_size,
            ratio_saved: item.ratio_saved,
            archive_name: item.archive_name,
            auto_extracted: Boolean(finishMeta.auto_extracted),
            file_count: item.file_count,
            compression_mode: item.compression_mode,
            target_dir: targetDir,
            sha256: finalSha,
          });
          if (completed) records.push(completed);
        } catch (err) {
          await this.abortReceiveSlot(key);
          throw err;
        }
      }
      return records;
    } finally {
      await this.callRpc('transfer-finalize', {
        transfer_id: manifest.transfer_id,
      }).catch(() => {});
    }
  }

  private teardownPeerConnection(): void {
    if (this.hostConnectTimer !== null) {
      window.clearTimeout(this.hostConnectTimer);
      this.hostConnectTimer = null;
    }
    this.failAllReceiveSlots(new Error('WebRTC session ended'));
    for (const [, pending] of Array.from(this.rpcPending.entries())) {
      window.clearTimeout(pending.timer);
      pending.reject(new WebRTCRpcError('WebRTC session closed', 403));
    }
    this.rpcPending.clear();
    if (this.rpcChannel) {
      const ch = this.rpcChannel;
      this.rpcChannel = null;
      ch.onopen = null;
      ch.onmessage = null;
      ch.onclose = null;
      try {
        ch.close();
      } catch {
        void 0;
      }
    }
    if (this.dataChannel) {
      const ch = this.dataChannel;
      this.dataChannel = null;
      ch.onopen = null;
      ch.onmessage = null;
      ch.onclose = null;
      try {
        ch.close();
      } catch {
        void 0;
      }
    }
    if (this.pc) {
      const peer = this.pc;
      this.pc = null;
      peer.onicecandidate = null;
      peer.ondatachannel = null;
      peer.oniceconnectionstatechange = null;
      try {
        peer.close();
      } catch {
        void 0;
      }
    }
    this.iceQueue = [];
  }

  private async handleRemoteDisconnect(reason: string): Promise<void> {
    if (!this.connected && !this.pendingPeerId && !this.pc) {
      return;
    }
    this.connected = false;
    this.activePeerId = null;
    this.pendingPeerId = null;
    this.remoteIdentity = null;
    this.teardownPeerConnection();
    if (this.activeAdapter && this.activeAdapter !== this.hostAdapter) {
      const old = this.activeAdapter;
      this.activeAdapter = null;
      await old.close();
    } else if (this.hostAdapter) {
      const oldHost = this.hostAdapter;
      this.hostAdapter = null;
      this.hostRoomCode = '';
      this.activeAdapter = null;
      await oldHost.close();
    }
    this.role = null;
    this.roomCode = '';
    this.sessionId = '';
    this.onHostStatusCb?.('idle');
    this.onDisconnectedCb?.(reason);
  }

  async disconnect(): Promise<void> {
    const targetId = this.activePeerId || this.pendingPeerId;
    if (this.rpcChannel?.readyState === 'open') {
      try {
        this.sendRpcRaw({ id: makeUuid(), method: 'session-close', params: {} });
      } catch {
        void 0;
      }
    }
    const signalAdapter = this.activeAdapter || this.hostAdapter;
    if (signalAdapter) {
      await signalAdapter
        .send({
          type: 'session-close',
          targetId: targetId ?? undefined,
          payload: {},
        })
        .catch(() => {});
    }
    this.connected = false;
    this.activePeerId = null;
    this.pendingPeerId = null;
    this.remoteIdentity = null;
    this.teardownPeerConnection();
    if (this.activeAdapter && this.activeAdapter !== this.hostAdapter) {
      const old = this.activeAdapter;
      this.activeAdapter = null;
      await old.close();
    }
    if (this.hostAdapter) {
      const oldHost = this.hostAdapter;
      this.hostAdapter = null;
      this.hostRoomCode = '';
      this.activeAdapter = null;
      await oldHost.close();
    }
    this.role = null;
    this.roomCode = '';
    this.sessionId = '';
    this.onHostStatusCb?.('idle');
  }
}

export const webrtcTransport = new WebRTCTransport();

if (typeof window !== 'undefined' && DEV_AUTH_BYPASS) {
  (window as unknown as Record<string, unknown>).__PROXSHARE_WEBRTC__ = webrtcTransport;
}
