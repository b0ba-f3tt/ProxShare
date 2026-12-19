import {
  AppStatus,
  FsListing,
  FsRoot,
  NearbyPeer,
  PaneSide,
  RelayStatus,
  SessionState,
  SystemCapabilities,
  TransferRecord,
  TrustedDevice,
} from '../types';

const API_BASE = '';

async function parseError(response: Response, fallback: string): Promise<string> {
  try {
    const data = await response.json();
    if (data && typeof data.detail === 'string') {
      return data.detail;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

class ProxShareAPI {
  async getStatus(): Promise<AppStatus> {
    const response = await fetch(`${API_BASE}/api/status`);
    if (!response.ok) throw new Error(await parseError(response, 'Failed to get app status'));
    return response.json();
  }

  async getCapabilities(): Promise<SystemCapabilities> {
    const response = await fetch(`${API_BASE}/api/system/capabilities`);
    if (!response.ok) throw new Error(await parseError(response, 'Failed to detect hardware capabilities'));
    return response.json();
  }

  async getNearbyPeers(): Promise<NearbyPeer[]> {
    const response = await fetch(`${API_BASE}/api/peers/nearby`);
    if (!response.ok) throw new Error(await parseError(response, 'Failed to fetch nearby peers'));
    return response.json();
  }

  async getRelayStatus(): Promise<RelayStatus> {
    const response = await fetch(`${API_BASE}/relay/status`);
    if (!response.ok) throw new Error(await parseError(response, 'Failed to get relay status'));
    return response.json();
  }

  async getRelayPeers(): Promise<{ id: string; name: string; status: string; address: string }[]> {
    const response = await fetch(`${API_BASE}/relay/peers`);
    if (!response.ok) throw new Error(await parseError(response, 'Failed to get relay peers'));
    return response.json();
  }

  async getSession(): Promise<SessionState> {
    const response = await fetch(`${API_BASE}/api/session`);
    if (!response.ok) throw new Error(await parseError(response, 'Failed to fetch session state'));
    return response.json();
  }

  async regeneratePin(): Promise<{ pairing_pin: string }> {
    const response = await fetch(`${API_BASE}/api/session/pin/regenerate`, { method: 'POST' });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to regenerate pairing code'));
    return response.json();
  }

  async pairSession(params: {
    ip?: string;
    port?: number;
    pin: string;
    transport?: 'direct' | 'relay';
    peer_id?: string;
  }): Promise<SessionState> {
    const response = await fetch(`${API_BASE}/api/session/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to pair with peer'));
    return response.json();
  }

  async disconnectSession(): Promise<SessionState> {
    const response = await fetch(`${API_BASE}/api/session/disconnect`, { method: 'POST' });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to disconnect session'));
    return response.json();
  }

  async getReceiveDir(): Promise<{ path: string }> {
    const response = await fetch(`${API_BASE}/api/settings/receive-dir`);
    if (!response.ok) throw new Error(await parseError(response, 'Failed to get receive folder'));
    return response.json();
  }

  async setReceiveDir(path: string): Promise<{ path: string }> {
    const response = await fetch(`${API_BASE}/api/settings/receive-dir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to update receive folder'));
    return response.json();
  }

  async getTrustedDevices(): Promise<TrustedDevice[]> {
    const response = await fetch(`${API_BASE}/api/settings/trusted`);
    if (!response.ok) throw new Error(await parseError(response, 'Failed to fetch trusted devices'));
    return response.json();
  }

  async addTrustedDevice(device: {
    device_fingerprint: string;
    device_name: string;
    device_type: 'laptop' | 'desktop';
    last_ip: string;
    last_port: number;
  }): Promise<TrustedDevice[]> {
    const response = await fetch(`${API_BASE}/api/settings/trusted`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(device),
    });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to save trusted device'));
    return response.json();
  }

  async removeTrustedDevice(fingerprint: string): Promise<TrustedDevice[]> {
    const response = await fetch(`${API_BASE}/api/settings/trusted/${encodeURIComponent(fingerprint)}`, {
      method: 'DELETE',
    });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to remove trusted device'));
    return response.json();
  }

  async getRoots(side: PaneSide): Promise<FsRoot[]> {
    const response = await fetch(`${API_BASE}/api/fs/roots?side=${encodeURIComponent(side)}`);
    if (!response.ok) throw new Error(await parseError(response, 'Failed to load locations'));
    return response.json();
  }

  async listDir(side: PaneSide, path: string): Promise<FsListing> {
    const params = new URLSearchParams({ side, path });
    const response = await fetch(`${API_BASE}/api/fs/list?${params.toString()}`);
    if (!response.ok) throw new Error(await parseError(response, 'Failed to list directory'));
    return response.json();
  }

  async createFolder(side: PaneSide, parentPath: string, name: string): Promise<void> {
    const response = await fetch(`${API_BASE}/api/fs/mkdir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ side, parent_path: parentPath, name }),
    });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to create folder'));
  }

  async renameItem(side: PaneSide, oldPath: string, newName: string): Promise<void> {
    const response = await fetch(`${API_BASE}/api/fs/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ side, old_path: oldPath, new_name: newName }),
    });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to rename item'));
  }

  async deleteItem(side: PaneSide, path: string): Promise<void> {
    const params = new URLSearchParams({ side, path });
    const response = await fetch(`${API_BASE}/api/fs/item?${params.toString()}`, { method: 'DELETE' });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to delete item'));
  }

  async pushFiles(
    paths: string[],
    targetDir: string,
    options: { mode?: 'individual' | 'zip'; archiveName?: string; autoExtract?: boolean } = {}
  ): Promise<TransferRecord[]> {
    const response = await fetch(`${API_BASE}/api/transfers/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        paths,
        target_dir: targetDir,
        mode: options.mode ?? 'individual',
        archive_name: options.archiveName ?? '',
        auto_extract: Boolean(options.autoExtract),
      }),
    });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to push files'));
    return response.json();
  }

  async pullFiles(
    paths: string[],
    targetDir: string,
    options: { mode?: 'individual' | 'zip'; archiveName?: string; autoExtract?: boolean } = {}
  ): Promise<TransferRecord[]> {
    const response = await fetch(`${API_BASE}/api/transfers/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        paths,
        target_dir: targetDir,
        mode: options.mode ?? 'individual',
        archive_name: options.archiveName ?? '',
        auto_extract: Boolean(options.autoExtract),
      }),
    });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to pull files'));
    return response.json();
  }

  async getTransfers(): Promise<TransferRecord[]> {
    const response = await fetch(`${API_BASE}/api/transfers`);
    if (!response.ok) throw new Error(await parseError(response, 'Failed to load transfers'));
    return response.json();
  }

  async cancelTransfer(transferId: string): Promise<void> {
    const response = await fetch(`${API_BASE}/api/transfers/${encodeURIComponent(transferId)}/cancel`, {
      method: 'POST',
    });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to cancel transfer'));
  }

  async clearTransfers(): Promise<void> {
    const response = await fetch(`${API_BASE}/api/transfers/clear`, { method: 'POST' });
    if (!response.ok) throw new Error(await parseError(response, 'Failed to clear transfers'));
  }

  getThumbnailUrl(
    side: PaneSide,
    path: string,
    options: { maxSize?: number; mode?: 'cover' | 'contain'; aspect?: 'square' | 'wide' } = {}
  ): string {
    const params = new URLSearchParams({
      side,
      path,
      max_size: String(options.maxSize ?? 240),
      mode: options.mode ?? 'cover',
      aspect: options.aspect ?? 'square',
    });
    return `${API_BASE}/api/thumbnail?${params.toString()}`;
  }

  getPreviewUrl(side: PaneSide, path: string): string {
    const params = new URLSearchParams({ side, path });
    return `${API_BASE}/api/preview?${params.toString()}`;
  }
}

export default new ProxShareAPI();
