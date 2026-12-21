export type DeviceType = 'laptop' | 'desktop';

export type PaneSide = 'local' | 'remote';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
  provider?: string;
}

export interface SystemCapabilities {
  device_name: string;
  device_type: DeviceType;
  device_fingerprint: string;
  primary_ip: string;
  local_ips: string[];
  ethernet_lan: boolean;
  wifi: boolean;
  hotspot_capable: boolean;
  bluetooth: boolean;
  transports: string[];
  platform: string;
  zip_threshold_bytes?: number;
  local_signaling?: boolean;
}

export interface NearbyPeer {
  peer_id: string;
  device_name: string;
  device_type: DeviceType;
  device_fingerprint: string;
  ip: string;
  port: number;
  busy: boolean;
  pairing_open: boolean;
  last_seen_ms: number;
  source: string;
}

export interface TrustedDevice {
  id?: string;
  device_fingerprint: string;
  device_name: string;
  device_type: DeviceType;
  last_ip: string;
  last_port: number;
  last_seen: string | number;
}

export interface RemoteSessionPeer {
  peer_id: string;
  device_name: string;
  device_type: DeviceType;
  device_fingerprint: string;
  ip: string;
  port: number;
}

export interface SessionState {
  active: boolean;
  locked: boolean;
  session_id: string | null;
  peer_a: string | null;
  peer_b: string | null;
  role: 'host' | 'guest' | null;
  transport: 'direct' | 'relay' | 'webrtc' | 'webrtc-relay' | null;
  connection_kind?: 'direct' | 'relay';
  locked_at: number | null;
  remote_peer: RemoteSessionPeer | null;
  pairing_pin?: string;
  trusted_devices?: TrustedDevice[];
}

export interface FsRoot {
  name: string;
  path: string;
  kind: 'receive' | 'home' | 'folder' | 'drive';
}

export interface FsItem {
  name: string;
  path: string;
  type: 'file' | 'folder';
  size: number;
  modifiedAt: number;
}

export interface FsListing {
  path: string;
  items: FsItem[];
}

export type TransferMode = 'individual' | 'zip' | 'auto_zip';

export type TransferStage = 'compressing' | 'transferring' | 'extracting' | 'completed' | 'failed';

export interface RememberedTransferPref {
  mode: 'individual' | 'zip';
  autoExtract: boolean;
}

export interface TransferRecord {
  id: string;
  file: {
    id: string;
    name: string;
    path: string;
    type: 'file';
    size: number;
    modifiedAt: number;
  };
  from: string;
  to: string;
  direction: 'push' | 'pull';
  status: 'pending' | 'transferring' | 'completed' | 'failed';
  stage?: TransferStage;
  progress: number;
  speedMBps?: number;
  mode?: TransferMode;
  originalSize?: number;
  compressedSize?: number;
  ratioSaved?: number;
  archiveName?: string;
  autoExtracted?: boolean;
  fileCount?: number;
  compressionMode?: string;
  targetDir?: string;
  sha256?: string;
}

export interface RelayStatus {
  connected: boolean;
  latency: number;
  lastHeartbeat: number;
}

export interface AppStatus {
  status: string;
  app_name: string;
  peer_id: string;
  device_name: string;
  device_type: DeviceType;
  device_fingerprint: string;
  primary_ip: string;
  default_receive_dir: string;
  zip_threshold_bytes?: number;
  local_signaling?: boolean;
  local_port: number;
  relay_connected: boolean;
  online_peers: string[];
  session: SessionState;
}

export interface PyWebViewWindowAPI {
  minimize: () => Promise<void>;
  toggle_maximize: () => Promise<boolean>;
  close: () => Promise<void>;
  pick_folder?: (initialDir?: string) => Promise<string>;
  open_external_url?: (url: string) => Promise<boolean>;
  focus_window?: () => Promise<boolean>;
}

declare global {
  interface Window {
    pywebview?: {
      api?: PyWebViewWindowAPI;
    };
  }
}
