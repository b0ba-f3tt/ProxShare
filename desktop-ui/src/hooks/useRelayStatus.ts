import { useState, useEffect, useCallback } from 'react';
import api from '../api/client';
import { RelayStatus } from '../types';

export function useRelayStatus(refreshInterval = 3000) {
  const [status, setStatus] = useState<RelayStatus>({
    connected: false,
    latency: 0,
    lastHeartbeat: Date.now(),
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await api.getRelayStatus();
      setStatus(data);
      setError(null);
    } catch (err) {
      setError(err as Error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, refreshInterval);
    return () => clearInterval(interval);
  }, [refresh, refreshInterval]);

  return { status, loading, error, refresh };
}
