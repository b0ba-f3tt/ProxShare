import type { RealtimeChannel } from '@supabase/supabase-js';
import { DEV_AUTH_BYPASS } from '../config/constants';
import { supabase } from './supabase';

export type SignalMessageType =
  | 'join-request'
  | 'join-reject'
  | 'sdp-offer'
  | 'sdp-answer'
  | 'ice-candidate'
  | 'session-close';

export interface SignalEnvelope {
  type: SignalMessageType;
  roomCode: string;
  senderId: string;
  targetId?: string;
  payload?: Record<string, unknown>;
}

export type SignalHandler = (message: SignalEnvelope) => void;

export interface SignalingAdapter {
  readonly roomCode: string;
  readonly mode: 'supabase' | 'local-ws';
  connect(): Promise<void>;
  send(message: Omit<SignalEnvelope, 'roomCode' | 'senderId'>): Promise<void>;
  onMessage(handler: SignalHandler): () => void;
  close(): Promise<void>;
}

const LOCAL_SIGNALING_OVERRIDE_KEY = 'proxshare.signaling_url';

let runtimeLocalSignaling = false;
let runtimeLocalSignalingUrl = '';

export function configureLocalSignaling(enabled: boolean, url = ''): void {
  runtimeLocalSignaling = enabled;
  runtimeLocalSignalingUrl = url.trim();
}

function resolveLocalSignalingBase(): string {
  if (runtimeLocalSignalingUrl) return runtimeLocalSignalingUrl;
  const envUrl = (import.meta.env.VITE_LOCAL_SIGNALING_URL ?? '').trim();
  if (envUrl) return envUrl;
  if (typeof window !== 'undefined') {
    const queryUrl = new URLSearchParams(window.location.search).get('signalingUrl')?.trim();
    if (queryUrl && (DEV_AUTH_BYPASS || runtimeLocalSignaling)) return queryUrl;
    if (DEV_AUTH_BYPASS || runtimeLocalSignaling) {
      try {
        const stored = window.localStorage.getItem(LOCAL_SIGNALING_OVERRIDE_KEY)?.trim();
        if (stored) return stored;
      } catch {
        void 0;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${window.location.host}`;
    }
  }
  return '';
}

function shouldUseLocalSignaling(): boolean {
  if (runtimeLocalSignaling || runtimeLocalSignalingUrl) return true;
  const envUrl = (import.meta.env.VITE_LOCAL_SIGNALING_URL ?? '').trim();
  if (envUrl) return true;
  if (DEV_AUTH_BYPASS) {
    if (typeof window !== 'undefined') {
      const queryUrl = new URLSearchParams(window.location.search).get('signalingUrl')?.trim();
      if (queryUrl) return true;
      try {
        if (window.localStorage.getItem(LOCAL_SIGNALING_OVERRIDE_KEY)?.trim()) return true;
      } catch {
        void 0;
      }
    }
    return true;
  }
  return !supabase;
}

class SupabaseSignalingAdapter implements SignalingAdapter {
  readonly roomCode: string;
  readonly mode = 'supabase' as const;
  private readonly senderId: string;
  private channel: RealtimeChannel | null = null;
  private handlers = new Set<SignalHandler>();

  constructor(roomCode: string, senderId: string) {
    this.roomCode = roomCode;
    this.senderId = senderId;
  }

  async connect(): Promise<void> {
    if (!supabase) {
      throw new Error('Supabase Realtime is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
    }
    const channelName = `proxshare-room-${this.roomCode}`;
    const channel = supabase.channel(channelName, {
      config: {
        broadcast: { self: false },
      },
    });
    this.channel = channel;

    channel.on('broadcast', { event: 'signal' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return;
      const msg = payload as SignalEnvelope;
      if (msg.senderId === this.senderId) return;
      if (msg.targetId && msg.targetId !== this.senderId) return;
      this.handlers.forEach((handler) => handler(msg));
    });

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new Error('Timed out connecting to signaling channel'));
      }, 15000);
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          window.clearTimeout(timer);
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          window.clearTimeout(timer);
          reject(new Error('Unable to connect to Supabase Realtime signaling'));
        }
      });
    });
  }

  async send(message: Omit<SignalEnvelope, 'roomCode' | 'senderId'>): Promise<void> {
    if (!this.channel) return;
    const envelope: SignalEnvelope = {
      ...message,
      roomCode: this.roomCode,
      senderId: this.senderId,
    };
    await this.channel.send({
      type: 'broadcast',
      event: 'signal',
      payload: envelope,
    });
  }

  onMessage(handler: SignalHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  async close(): Promise<void> {
    this.handlers.clear();
    if (this.channel && supabase) {
      const active = this.channel;
      this.channel = null;
      await supabase.removeChannel(active).catch(() => {});
    }
  }
}

class LocalWsSignalingAdapter implements SignalingAdapter {
  readonly roomCode: string;
  readonly mode = 'local-ws' as const;
  private readonly senderId: string;
  private readonly baseUrl: string;
  private ws: WebSocket | null = null;
  private handlers = new Set<SignalHandler>();
  private queue: string[] = [];
  private closed = false;

  constructor(roomCode: string, senderId: string, baseUrl: string) {
    this.roomCode = roomCode;
    this.senderId = senderId;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async connect(): Promise<void> {
    const url = `${this.baseUrl}/api/dev/signaling/${encodeURIComponent(this.roomCode)}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onmessage = (event) => {
      if (this.closed || typeof event.data !== 'string') return;
      try {
        const msg = JSON.parse(event.data) as SignalEnvelope;
        if (msg.senderId === this.senderId) return;
        if (msg.targetId && msg.targetId !== this.senderId) return;
        this.handlers.forEach((handler) => handler(msg));
      } catch {
        return;
      }
    };

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new Error('Timed out connecting to local signaling relay'));
      }, 10000);
      ws.onopen = () => {
        window.clearTimeout(timer);
        while (this.queue.length > 0 && ws.readyState === WebSocket.OPEN) {
          const next = this.queue.shift();
          if (next) ws.send(next);
        }
        resolve();
      };
      ws.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Could not connect to local signaling relay'));
      };
    });
  }

  async send(message: Omit<SignalEnvelope, 'roomCode' | 'senderId'>): Promise<void> {
    if (this.closed) return;
    const envelope: SignalEnvelope = {
      ...message,
      roomCode: this.roomCode,
      senderId: this.senderId,
    };
    const encoded = JSON.stringify(envelope);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(encoded);
    } else {
      this.queue.push(encoded);
    }
  }

  onMessage(handler: SignalHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  async close(): Promise<void> {
    this.closed = true;
    this.handlers.clear();
    this.queue = [];
    if (this.ws) {
      const current = this.ws;
      this.ws = null;
      try {
        current.close();
      } catch {
        void 0;
      }
    }
  }
}

export function createSignalingAdapter(roomCode: string, senderId: string): SignalingAdapter {
  if (shouldUseLocalSignaling()) {
    const base = resolveLocalSignalingBase();
    if (!base) {
      throw new Error('Local signaling URL is unavailable.');
    }
    return new LocalWsSignalingAdapter(roomCode, senderId, base);
  }
  return new SupabaseSignalingAdapter(roomCode, senderId);
}
