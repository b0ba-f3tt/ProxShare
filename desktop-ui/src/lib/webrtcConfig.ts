export const DATA_CHUNK_BYTES = 64 * 1024;
export const BUFFERED_LOW_THRESHOLD = 256 * 1024;
export const BUFFERED_HIGH_WATER = 1024 * 1024;
export const ICE_CONNECT_TIMEOUT_MS = 25000;

export const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: ['stun:stun.cloudflare.com:3478'] },
];

export function getIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [...DEFAULT_STUN_SERVERS];
  const rawTurnUrls = (import.meta.env.VITE_TURN_URLS ?? '').trim();
  if (!rawTurnUrls) {
    return servers;
  }
  const urls = rawTurnUrls
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (urls.length === 0) {
    return servers;
  }
  const turnServer: RTCIceServer = { urls };
  const username = (import.meta.env.VITE_TURN_USERNAME ?? '').trim();
  const credential = (import.meta.env.VITE_TURN_CREDENTIAL ?? '').trim();
  if (username) {
    turnServer.username = username;
  }
  if (credential) {
    turnServer.credential = credential;
  }
  servers.push(turnServer);
  return servers;
}

export function getRtcConfiguration(): RTCConfiguration {
  return {
    iceServers: getIceServers(),
  };
}
