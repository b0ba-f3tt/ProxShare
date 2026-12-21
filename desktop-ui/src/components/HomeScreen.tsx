import { FormEvent, useRef, useState } from 'react';
import {
  Bluetooth,
  Cable,
  Check,
  Copy,
  FolderOpen,
  Globe,
  Laptop,
  Link2,
  Lock,
  Monitor,
  Radar,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wifi,
} from 'lucide-react';
import { APP_NAME } from '../config/constants';
import {
  NearbyPeer,
  SessionState,
  SystemCapabilities,
  TrustedDevice,
} from '../types';

export type PairingTab = 'local' | 'global';

export type GlobalHostStatus = 'idle' | 'ready' | 'negotiating' | 'connected';

interface HomeScreenProps {
  capabilities: SystemCapabilities | null;
  nearbyPeers: NearbyPeer[];
  session: SessionState | null;
  trustedDevices: TrustedDevice[];
  receiveDir: string;
  pairingBusy: boolean;
  pairingError: string;
  globalCode: string;
  globalStatus: GlobalHostStatus;
  globalBusy: boolean;
  globalError: string;
  onPair: (params: { ip: string; port: number; pin: string }) => Promise<void>;
  onConnectGlobal: (code: string) => Promise<void>;
  onRegenerateGlobalCode: () => Promise<void>;
  onRegeneratePin: () => Promise<void>;
  onUpdateReceiveDir: (path: string) => Promise<void>;
  onRemoveTrusted: (fingerprint: string) => Promise<void>;
  onRefreshPeers: () => void;
  onClearError: () => void;
  onClearGlobalError: () => void;
  onGlobalTabChange?: (active: boolean) => void;
}

export default function HomeScreen({
  capabilities,
  nearbyPeers,
  session,
  trustedDevices,
  receiveDir,
  pairingBusy,
  pairingError,
  globalCode,
  globalStatus,
  globalBusy,
  globalError,
  onPair,
  onConnectGlobal,
  onRegenerateGlobalCode,
  onRegeneratePin,
  onUpdateReceiveDir,
  onRemoveTrusted,
  onRefreshPeers,
  onClearError,
  onClearGlobalError,
  onGlobalTabChange,
}: HomeScreenProps) {
  const [pairingTab, setPairingTab] = useState<PairingTab>('local');
  const [targetIp, setTargetIp] = useState('');
  const [targetPort, setTargetPort] = useState('8765');
  const [pinInput, setPinInput] = useState('');
  const [globalCodeInput, setGlobalCodeInput] = useState('');
  const [copiedPin, setCopiedPin] = useState(false);
  const [copiedGlobal, setCopiedGlobal] = useState(false);
  const [editingDir, setEditingDir] = useState(false);
  const [dirDraft, setDirDraft] = useState(receiveDir);
  const [pinSpinning, setPinSpinning] = useState(false);
  const [globalSpinning, setGlobalSpinning] = useState(false);
  const pinInputRef = useRef<HTMLInputElement>(null);

  const isLaptop = capabilities?.device_type === 'laptop';
  const myPin = session?.pairing_pin ?? '------';
  const formattedPin =
    myPin.length === 6 ? `${myPin.slice(0, 3)} ${myPin.slice(3)}` : myPin;
  const formattedGlobalCode =
    globalCode.length === 6
      ? `${globalCode.slice(0, 3)} ${globalCode.slice(3)}`
      : globalCode || '------';

  const switchTab = (next: PairingTab) => {
    setPairingTab(next);
    if (next === 'local') {
      onClearGlobalError();
    } else {
      onClearError();
    }
    onGlobalTabChange?.(next === 'global');
  };

  const handleCopyPin = async () => {
    if (!session?.pairing_pin) return;
    try {
      await navigator.clipboard.writeText(session.pairing_pin);
      setCopiedPin(true);
      window.setTimeout(() => setCopiedPin(false), 1600);
    } catch {
      return;
    }
  };

  const handleCopyGlobal = async () => {
    if (!globalCode) return;
    try {
      await navigator.clipboard.writeText(globalCode);
      setCopiedGlobal(true);
      window.setTimeout(() => setCopiedGlobal(false), 1600);
    } catch {
      return;
    }
  };

  const handleRegenerate = async () => {
    setPinSpinning(false);
    window.requestAnimationFrame(() => setPinSpinning(true));
    window.setTimeout(() => setPinSpinning(false), 460);
    await onRegeneratePin();
  };

  const handleRegenerateGlobal = async () => {
    setGlobalSpinning(false);
    window.requestAnimationFrame(() => setGlobalSpinning(true));
    window.setTimeout(() => setGlobalSpinning(false), 460);
    await onRegenerateGlobalCode();
  };

  const handleSelectNearby = (peer: NearbyPeer) => {
    switchTab('local');
    onClearError();
    setTargetIp(peer.ip);
    setTargetPort(String(peer.port));
    pinInputRef.current?.focus();
  };

  const handleSubmitPair = async (e: FormEvent) => {
    e.preventDefault();
    const cleanedIp = targetIp.trim();
    if (!cleanedIp) return;
    const parsedPort = Number.parseInt(targetPort, 10) || 8765;
    await onPair({ ip: cleanedIp, port: parsedPort, pin: pinInput.replace(/\s+/g, '') });
  };

  const handleSubmitGlobal = async (e: FormEvent) => {
    e.preventDefault();
    const clean = globalCodeInput.replace(/\s+/g, '');
    if (clean.length !== 6) return;
    await onConnectGlobal(clean);
  };

  const handleBrowseReceiveDir = async () => {
    if (window.pywebview?.api?.pick_folder) {
      const picked = await window.pywebview.api.pick_folder(receiveDir);
      if (picked) {
        await onUpdateReceiveDir(picked);
      }
      return;
    }
    setDirDraft(receiveDir);
    setEditingDir(true);
  };

  const handleSaveDirDraft = async (e: FormEvent) => {
    e.preventDefault();
    if (!dirDraft.trim()) return;
    await onUpdateReceiveDir(dirDraft.trim());
    setEditingDir(false);
  };

  const DeviceIcon = isLaptop ? Laptop : Monitor;

  const globalStatusMeta =
    globalStatus === 'connected'
      ? { dot: 'bg-emerald-500', label: 'Connected', text: 'text-emerald-800' }
      : globalStatus === 'negotiating'
        ? { dot: 'bg-amber-500 animate-pulse', label: 'Negotiating P2P…', text: 'text-amber-800' }
        : globalStatus === 'ready'
          ? { dot: 'bg-emerald-500', label: 'Ready for remote peer', text: 'text-emerald-800' }
          : { dot: 'bg-slate-400', label: 'Connecting signaling…', text: 'text-slate-600' };

  return (
    <main
      data-testid="home-screen"
      className="flex-1 overflow-y-auto p-4"
    >
      <div className="max-w-[1060px] mx-auto space-y-3">
        <section
          data-testid="device-header-card"
          className="bg-white/[0.74] backdrop-blur-md border border-slate-900/10 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-slate-900/[0.05] border border-slate-900/10 flex items-center justify-center text-slate-800 shrink-0">
              <DeviceIcon className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[15px] font-semibold tracking-tight text-slate-900 truncate">
                  {capabilities?.device_name || 'This PC'}
                </h2>
                <span
                  data-testid="device-mode-badge"
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-blue-600/10 text-blue-800 border border-blue-600/20"
                >
                  {isLaptop ? 'Laptop Mode' : 'Desktop Mode'}
                </span>
              </div>
              <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-600 font-mono tabular-nums">
                <span>{capabilities?.primary_ip || '127.0.0.1'}</span>
                <span className="text-slate-400">|</span>
                <span>{capabilities?.platform || 'Windows'}</span>
              </div>
            </div>
          </div>

          <div
            data-testid="transport-pills"
            className="flex items-center gap-1.5 flex-wrap"
          >
            {isLaptop ? (
              <>
                <span className={`h-7 px-2.5 rounded-full text-xs font-medium border flex items-center gap-1.5 ${
                  capabilities?.wifi
                    ? 'bg-emerald-50 border-emerald-200/80 text-emerald-800'
                    : 'bg-slate-900/[0.03] border-slate-900/10 text-slate-600'
                }`}>
                  <Wifi className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Wi-Fi</span>
                </span>
                <span className={`h-7 px-2.5 rounded-full text-xs font-medium border flex items-center gap-1.5 ${
                  capabilities?.hotspot_capable
                    ? 'bg-emerald-50 border-emerald-200/80 text-emerald-800'
                    : 'bg-slate-900/[0.03] border-slate-900/10 text-slate-600'
                }`}>
                  <Radar className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Hotspot</span>
                </span>
                <span className={`h-7 px-2.5 rounded-full text-xs font-medium border flex items-center gap-1.5 ${
                  capabilities?.bluetooth
                    ? 'bg-emerald-50 border-emerald-200/80 text-emerald-800'
                    : 'bg-slate-900/[0.03] border-slate-900/10 text-slate-600'
                }`}>
                  <Bluetooth className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Bluetooth</span>
                </span>
              </>
            ) : (
              <>
                <span className={`h-7 px-2.5 rounded-full text-xs font-medium border flex items-center gap-1.5 ${
                  capabilities?.ethernet_lan
                    ? 'bg-emerald-50 border-emerald-200/80 text-emerald-800'
                    : 'bg-slate-900/[0.03] border-slate-900/10 text-slate-600'
                }`}>
                  <Cable className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Ethernet / LAN</span>
                </span>
                <span className="h-7 px-2.5 rounded-full text-xs font-medium border bg-emerald-50 border-emerald-200/80 text-emerald-800 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Direct IP</span>
                </span>
              </>
            )}
            <span className="h-7 px-2.5 rounded-full text-xs font-medium border bg-blue-50/90 border-blue-200/80 text-blue-800 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Global P2P</span>
            </span>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <section
            data-testid="nearby-peers-panel"
            className="lg:col-span-7 bg-white/[0.74] backdrop-blur-md border border-slate-900/10 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col min-h-[308px]"
          >
            <div className="px-4 py-3 border-b border-slate-900/10 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radar className="w-4 h-4 text-slate-700" strokeWidth={1.75} aria-hidden="true" />
                <h3 className="text-[13px] font-semibold text-slate-900">Nearby Computers</h3>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-900/[0.06] text-slate-700 tabular-nums">
                  {nearbyPeers.length}
                </span>
              </div>
              <button
                type="button"
                onClick={onRefreshPeers}
                className="h-7 px-2.5 rounded-md border border-slate-900/[0.12] bg-white/85 hover:bg-slate-900/[0.05] text-xs font-medium text-slate-700 flex items-center gap-1.5 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                <span>Scan</span>
              </button>
            </div>

            {nearbyPeers.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
                <div className="w-11 h-11 rounded-full bg-slate-900/[0.04] border border-slate-900/10 flex items-center justify-center text-slate-600 mb-3">
                  <Radar className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                </div>
                <p className="text-sm font-medium text-slate-900">No nearby peers found yet</p>
                <p className="text-xs text-slate-600 mt-1 max-w-[300px]">
                  Open {APP_NAME} on another PC on the same {isLaptop ? 'Wi-Fi or hotspot' : 'LAN'}, or switch to Global P2P to connect anywhere with a 6-digit code.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-900/[0.06] p-1.5">
                {nearbyPeers.map((peer) => {
                  const PeerIcon = peer.device_type === 'laptop' ? Laptop : Monitor;
                  return (
                    <div
                      key={peer.peer_id}
                      data-testid={`nearby-peer-${peer.peer_id}`}
                      className="px-3 py-2.5 rounded-lg flex items-center justify-between gap-3 hover:bg-slate-900/[0.03] transition-colors duration-150"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-slate-900/[0.05] border border-slate-900/10 flex items-center justify-center text-slate-700 shrink-0">
                          <PeerIcon className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-medium text-slate-900 truncate">
                              {peer.device_name}
                            </span>
                            <span className="text-[10.5px] font-medium px-1.5 py-[1px] rounded bg-slate-900/[0.06] text-slate-700 capitalize">
                              {peer.device_type}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-600 tabular-nums mt-0.5">
                            {peer.ip}:{peer.port}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {peer.busy && (
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200/80">
                            In session
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleSelectNearby(peer)}
                          className="h-7 px-3 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer"
                        >
                          Connect
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section
            data-testid="direct-connect-card"
            className="lg:col-span-5 bg-white/[0.74] backdrop-blur-md border border-slate-900/10 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4 flex flex-col justify-between gap-3.5"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-slate-700" strokeWidth={1.75} aria-hidden="true" />
                  <h3 className="text-[13px] font-semibold text-slate-900">Direct Connect &amp; Pairing</h3>
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Connection mode"
                data-testid="pairing-mode-tabs"
                className="relative grid grid-cols-2 p-0.5 rounded-lg bg-slate-900/[0.06] border border-slate-900/[0.08]"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-md bg-white shadow-[0_1px_2px_rgba(15,23,42,0.10)] border border-slate-900/[0.06] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
                  style={{
                    transform: pairingTab === 'global' ? 'translateX(100%)' : 'translateX(0%)',
                  }}
                />
                <button
                  type="button"
                  role="tab"
                  data-testid="tab-local-network"
                  aria-selected={pairingTab === 'local'}
                  onClick={() => switchTab('local')}
                  className={`relative z-10 h-7 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer ${
                    pairingTab === 'local' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Wifi className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Local Network</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="tab-global-p2p"
                  aria-selected={pairingTab === 'global'}
                  onClick={() => switchTab('global')}
                  className={`relative z-10 h-7 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer ${
                    pairingTab === 'global' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Global P2P</span>
                </button>
              </div>

              {pairingTab === 'local' ? (
                <div key="local" className="view-switch-enter space-y-3">
                  <div className="rounded-lg bg-slate-900/[0.04] border border-slate-900/10 p-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-medium text-slate-600">Your Pairing Code</div>
                      <div
                        data-testid="host-pairing-pin"
                        className="text-xl font-mono font-semibold tracking-[0.14em] text-slate-900 tabular-nums mt-0.5"
                      >
                        {formattedPin}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleCopyPin}
                        title="Copy pairing code"
                        aria-label="Copy pairing code"
                        className="h-7 w-7 rounded-md bg-white/85 hover:bg-white border border-slate-900/[0.12] flex items-center justify-center text-slate-700 transition-[transform,background-color] duration-150 active:scale-[0.97] cursor-pointer"
                      >
                        {copiedPin ? (
                          <Check className="w-3.5 h-3.5 text-emerald-700" strokeWidth={2} aria-hidden="true" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleRegenerate}
                        title="Generate new pairing code"
                        aria-label="Regenerate pairing code"
                        className="refresh-btn h-7 w-7 rounded-md bg-white/85 hover:bg-white border border-slate-900/[0.12] flex items-center justify-center text-slate-700 transition-[transform,background-color] duration-150 active:scale-[0.97] cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 icon-motion refresh-icon ${pinSpinning ? 'refresh-spinning' : ''}`}
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                  </div>

                  {pairingError && (
                    <div
                      data-testid="pairing-error"
                      className="rounded-md bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700"
                    >
                      {pairingError}
                    </div>
                  )}

                  <form onSubmit={handleSubmitPair} className="space-y-2.5">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="col-span-2 space-y-1">
                        <label htmlFor="pair-ip" className="block text-[11px] font-medium text-slate-700">
                          Peer IP address
                        </label>
                        <input
                          id="pair-ip"
                          data-testid="pair-ip-input"
                          type="text"
                          value={targetIp}
                          onChange={(e) => setTargetIp(e.target.value)}
                          placeholder="192.168.1.24"
                          className="w-full h-8 rounded-md bg-white/90 border border-slate-900/[0.12] px-2.5 font-mono text-xs text-slate-900 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="pair-port" className="block text-[11px] font-medium text-slate-700">
                          Port
                        </label>
                        <input
                          id="pair-port"
                          data-testid="pair-port-input"
                          type="text"
                          inputMode="numeric"
                          value={targetPort}
                          onChange={(e) => setTargetPort(e.target.value)}
                          className="w-full h-8 rounded-md bg-white/90 border border-slate-900/[0.12] px-2.5 font-mono text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="pair-pin" className="block text-[11px] font-medium text-slate-700">
                        6-digit pairing code
                      </label>
                      <input
                        ref={pinInputRef}
                        id="pair-pin"
                        data-testid="pair-pin-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={7}
                        value={pinInput}
                        onChange={(e) => setPinInput(e.target.value)}
                        placeholder="Enter peer code"
                        className="w-full h-8 rounded-md bg-white/90 border border-slate-900/[0.12] px-2.5 font-mono text-xs tracking-[0.14em] placeholder:font-sans placeholder:tracking-normal text-slate-900 placeholder-slate-500 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                      />
                    </div>

                    <button
                      type="submit"
                      data-testid="pair-connect-button"
                      disabled={pairingBusy || !targetIp.trim()}
                      className={`w-full h-8 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer disabled:cursor-not-allowed disabled:active:scale-100 ${
                        pairingBusy || !targetIp.trim()
                          ? 'bg-slate-900/[0.06] text-slate-600 border border-slate-900/10'
                          : 'bg-[#1D4ED8] hover:bg-blue-800 text-white shadow-sm'
                      }`}
                    >
                      <Lock className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span>{pairingBusy ? 'Connecting…' : 'Connect & Lock Session'}</span>
                    </button>
                  </form>
                </div>
              ) : (
                <div key="global" className="view-switch-enter space-y-3">
                  <div className="rounded-lg bg-slate-900/[0.04] border border-slate-900/10 p-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-medium text-slate-600">Your Global Code</div>
                      <div
                        data-testid="global-host-code"
                        className="text-xl font-mono font-semibold tracking-[0.14em] text-slate-900 tabular-nums mt-0.5"
                      >
                        {formattedGlobalCode}
                      </div>
                      <div
                        data-testid="global-host-status"
                        className={`mt-1 flex items-center gap-1.5 text-[11px] font-medium ${globalStatusMeta.text}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${globalStatusMeta.dot}`} aria-hidden="true" />
                        <span>{globalStatusMeta.label}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleCopyGlobal}
                        title="Copy global code"
                        aria-label="Copy global code"
                        className="h-7 w-7 rounded-md bg-white/85 hover:bg-white border border-slate-900/[0.12] flex items-center justify-center text-slate-700 transition-[transform,background-color] duration-150 active:scale-[0.97] cursor-pointer"
                      >
                        {copiedGlobal ? (
                          <Check className="w-3.5 h-3.5 text-emerald-700" strokeWidth={2} aria-hidden="true" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        data-testid="regenerate-global-code"
                        onClick={handleRegenerateGlobal}
                        title="Generate new global code"
                        aria-label="Regenerate global code"
                        className="refresh-btn h-7 w-7 rounded-md bg-white/85 hover:bg-white border border-slate-900/[0.12] flex items-center justify-center text-slate-700 transition-[transform,background-color] duration-150 active:scale-[0.97] cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 icon-motion refresh-icon ${globalSpinning ? 'refresh-spinning' : ''}`}
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                  </div>

                  {globalError && (
                    <div
                      data-testid="global-pairing-error"
                      className="rounded-md bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700"
                    >
                      {globalError}
                    </div>
                  )}

                  <form onSubmit={handleSubmitGlobal} className="space-y-2.5">
                    <div className="space-y-1">
                      <label htmlFor="global-peer-code" className="block text-[11px] font-medium text-slate-700">
                        Enter peer&apos;s 6-digit code
                      </label>
                      <input
                        id="global-peer-code"
                        data-testid="global-code-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={7}
                        value={globalCodeInput}
                        onChange={(e) => setGlobalCodeInput(e.target.value)}
                        placeholder="e.g. 482 910"
                        className="w-full h-9 rounded-md bg-white/90 border border-slate-900/[0.12] px-3 font-mono text-sm tracking-[0.18em] placeholder:font-sans placeholder:text-xs placeholder:tracking-normal text-slate-900 placeholder-slate-500 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                      />
                    </div>

                    <button
                      type="submit"
                      data-testid="global-connect-button"
                      disabled={globalBusy || globalCodeInput.replace(/\s+/g, '').length !== 6}
                      className={`w-full h-8 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer disabled:cursor-not-allowed disabled:active:scale-100 ${
                        globalBusy || globalCodeInput.replace(/\s+/g, '').length !== 6
                          ? 'bg-slate-900/[0.06] text-slate-600 border border-slate-900/10'
                          : 'bg-[#1D4ED8] hover:bg-blue-800 text-white shadow-sm'
                      }`}
                    >
                      <Globe className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span>{globalBusy ? 'Connecting P2P…' : 'Connect via Global P2P'}</span>
                    </button>
                  </form>

                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    No IP address or port required. Peers negotiate a direct encrypted WebRTC channel over the internet.
                  </p>
                </div>
              )}
            </div>

            <p className="text-[11px] text-slate-600 leading-relaxed">
              Sessions lock strictly to 2 authenticated peers. Hidden files and dotfiles are blocked server-side.
            </p>
          </section>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <section className="lg:col-span-7 bg-white/[0.74] backdrop-blur-md border border-slate-900/10 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4 space-y-2.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700" strokeWidth={1.75} aria-hidden="true" />
              <h3 className="text-[13px] font-semibold text-slate-900">Trusted Devices</h3>
            </div>

            {trustedDevices.length === 0 ? (
              <p className="text-xs text-slate-600 py-1">
                Devices you pair with are remembered for fast reconnect.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {trustedDevices.map((device) => {
                  const Icon = device.device_type === 'laptop' ? Laptop : Monitor;
                  return (
                    <div
                      key={device.device_fingerprint}
                      className="flex items-center gap-2 pl-2.5 pr-1.5 py-1.5 rounded-lg bg-slate-900/[0.04] border border-slate-900/10"
                    >
                      <Icon className="w-3.5 h-3.5 text-slate-700" strokeWidth={1.75} aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 truncate max-w-[140px]">
                          {device.device_name}
                        </div>
                        {device.last_ip && device.last_ip !== 'webrtc' && (
                          <div className="text-[10.5px] font-mono text-slate-600 tabular-nums">
                            {device.last_ip}
                          </div>
                        )}
                      </div>
                      {device.last_ip && device.last_ip !== 'webrtc' && (
                        <button
                          type="button"
                          onClick={() => onPair({ ip: device.last_ip, port: device.last_port || 8765, pin: '' })}
                          className="h-6 px-2 rounded bg-white border border-slate-900/[0.12] text-[11px] font-medium text-slate-800 hover:bg-slate-900/[0.05] transition-transform duration-100 active:scale-[0.97] cursor-pointer"
                        >
                          Reconnect
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove ${device.device_name}`}
                        onClick={() => onRemoveTrusted(device.device_fingerprint)}
                        className="h-6 w-6 rounded flex items-center justify-center text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors duration-150 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="lg:col-span-5 bg-white/[0.74] backdrop-blur-md border border-slate-900/10 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-slate-700" strokeWidth={1.75} aria-hidden="true" />
                <h3 className="text-[13px] font-semibold text-slate-900">Default Receive Folder</h3>
              </div>
              <button
                type="button"
                data-testid="browse-receive-dir"
                onClick={handleBrowseReceiveDir}
                className="h-7 px-2.5 rounded-md border border-slate-900/[0.12] bg-white/85 hover:bg-slate-900/[0.05] text-xs font-medium text-slate-800 transition-[transform,background-color] duration-150 active:scale-[0.97] cursor-pointer"
              >
                Choose…
              </button>
            </div>

            {editingDir ? (
              <form onSubmit={handleSaveDirDraft} className="flex items-center gap-1.5">
                <input
                  type="text"
                  aria-label="Default receive folder path"
                  value={dirDraft}
                  onChange={(e) => setDirDraft(e.target.value)}
                  autoFocus
                  className="flex-1 h-7 rounded-md bg-white border border-slate-900/15 px-2.5 font-mono text-[11px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                />
                <button
                  type="submit"
                  className="h-7 px-2.5 rounded-md bg-[#1D4ED8] text-white text-xs font-medium active:scale-[0.97] cursor-pointer"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingDir(false)}
                  className="h-7 px-2 rounded-md border border-slate-900/[0.12] bg-white text-xs text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <div
                data-testid="receive-dir-display"
                title={receiveDir}
                className="px-2.5 py-1.5 rounded-md bg-slate-900/[0.04] border border-slate-900/[0.08] font-mono text-[11px] text-slate-700 truncate"
              >
                {receiveDir || 'Not set'}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
