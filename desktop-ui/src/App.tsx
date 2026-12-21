import { useState, useEffect, useCallback } from 'react';
import TitleBar from './components/TitleBar';
import LoginScreen from './components/LoginScreen';
import HomeScreen, { GlobalHostStatus } from './components/HomeScreen';
import Pane, { DragTransferPayload } from './components/Pane';
import TransferRail from './components/TransferRail';
import ActivityDrawer from './components/ActivityDrawer';
import QuickPreviewModal from './components/QuickPreviewModal';
import TransferOptionsModal from './components/TransferOptionsModal';
import api from './api/client';
import { DEV_AUTH_BYPASS } from './config/constants';
import { isPreviewableMedia } from './utils/helpers';
import { configureLocalSignaling } from './lib/signaling';
import { generateGlobalCode, webrtcTransport } from './lib/webrtcTransport';
import {
  cacheProfile,
  fetchTrustedDevicesCloud,
  getCachedProfile,
  mapSupabaseUser,
  signOutAccount,
  supabase,
  upsertTrustedDeviceCloud,
} from './lib/supabase';
import {
  AuthUser,
  FsItem,
  NearbyPeer,
  PaneSide,
  RememberedTransferPref,
  SessionState,
  SystemCapabilities,
  TrustedDevice,
} from './types';

function App() {
  const [user, setUser] = useState<AuthUser | null>(() => {
    if (DEV_AUTH_BYPASS) {
      return {
        id: 'dev-local-user',
        email: 'dev@proxshare.local',
        displayName: 'Local Dev',
        provider: 'dev',
      };
    }
    return getCachedProfile();
  });
  const [authReady, setAuthReady] = useState(() => DEV_AUTH_BYPASS || !supabase);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [nearbyPeers, setNearbyPeers] = useState<NearbyPeer[]>([]);
  const [session, setSession] = useState<SessionState | null>(null);
  const [trustedDevices, setTrustedDevices] = useState<TrustedDevice[]>([]);
  const [receiveDir, setReceiveDir] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingError, setPairingError] = useState('');
  const [globalCode, setGlobalCode] = useState(() => generateGlobalCode());
  const [globalStatus, setGlobalStatus] = useState<GlobalHostStatus>('idle');
  const [globalBusy, setGlobalBusy] = useState(false);
  const [globalError, setGlobalError] = useState('');
  const [globalTabActive, setGlobalTabActive] = useState(false);

  const [activePane, setActivePane] = useState<PaneSide>('local');
  const [localSelected, setLocalSelected] = useState<FsItem[]>([]);
  const [remoteSelected, setRemoteSelected] = useState<FsItem[]>([]);
  const [localPath, setLocalPath] = useState('');
  const [remotePath, setRemotePath] = useState('');
  const [localRefresh, setLocalRefresh] = useState(0);
  const [remoteRefresh, setRemoteRefresh] = useState(0);
  const [transferRefresh, setTransferRefresh] = useState(0);
  const [localSelectAllSignal, setLocalSelectAllSignal] = useState(0);
  const [remoteSelectAllSignal, setRemoteSelectAllSignal] = useState(0);
  const [localDeleteSignal, setLocalDeleteSignal] = useState(0);
  const [remoteDeleteSignal, setRemoteDeleteSignal] = useState(0);
  const [localUpSignal, setLocalUpSignal] = useState(0);
  const [remoteUpSignal, setRemoteUpSignal] = useState(0);
  const [dragPayload, setDragPayload] = useState<DragTransferPayload | null>(null);
  const [transferCount, setTransferCount] = useState(0);
  const [activityDrawerOpen, setActivityDrawerOpen] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');
  const [previewTarget, setPreviewTarget] = useState<{ side: PaneSide; item: FsItem } | null>(null);
  const [zipThresholdBytes, setZipThresholdBytes] = useState(25 * 1024 * 1024);
  const [rememberedPref, setRememberedPref] = useState<RememberedTransferPref | null>(null);
  const [pendingTransfer, setPendingTransfer] = useState<{
    direction: 'push' | 'pull';
    items: FsItem[];
    targetDir: string;
  } | null>(null);
  const [isDesktopShell, setIsDesktopShell] = useState(() =>
    Boolean(window.pywebview?.api)
  );

  useEffect(() => {
    const syncShell = () => {
      if (window.pywebview?.api) setIsDesktopShell(true);
    };
    syncShell();
    window.addEventListener('pywebviewready', syncShell);
    return () => window.removeEventListener('pywebviewready', syncShell);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const authErr =
      params.get('error_description') ||
      hashParams.get('error_description') ||
      params.get('error') ||
      hashParams.get('error');
    if (authErr) {
      setErrorBanner(authErr);
      window.history.replaceState({}, '', '/');
    }

    if (DEV_AUTH_BYPASS || !supabase) return;
    let active = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      if (data.session?.user) {
        const mapped = mapSupabaseUser(data.session.user);
        cacheProfile(mapped);
        setUser(mapped);
        if (window.location.pathname === '/auth/callback' || params.has('code')) {
          window.history.replaceState({}, '', '/');
        }
      }
      setAuthReady(true);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      if (nextSession?.user) {
        const mapped = mapSupabaseUser(nextSession.user);
        cacheProfile(mapped);
        setUser(mapped);
        if (
          window.location.pathname === '/auth/callback' ||
          window.location.search.includes('code=') ||
          window.location.hash.includes('access_token=')
        ) {
          window.history.replaceState({}, '', '/');
        }
      } else if (event === 'SIGNED_OUT') {
        setUser(null);
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const refreshSystemState = useCallback(async () => {
    try {
      const [caps, sess, dir, transfers] = await Promise.all([
        api.getCapabilities(),
        api.getSession(),
        api.getReceiveDir(),
        api.getTransfers(),
      ]);
      setCapabilities(caps);
      if (typeof caps.zip_threshold_bytes === 'number' && caps.zip_threshold_bytes > 0) {
        setZipThresholdBytes(caps.zip_threshold_bytes);
      }
      if (caps.local_signaling) {
        configureLocalSignaling(true);
        (window as unknown as Record<string, unknown>).__PROXSHARE_WEBRTC__ = webrtcTransport;
      }
      if (api.getTransportMode() !== 'webrtc') {
        setSession(sess);
      }
      setReceiveDir(dir.path);
      setTransferCount(transfers.length);
      if (sess.trusted_devices) {
        setTrustedDevices(sess.trusted_devices);
      }
    } catch {
      return;
    }
  }, []);

  const refreshNearby = useCallback(async () => {
    try {
      const peers = await api.getNearbyPeers();
      setNearbyPeers(peers);
    } catch {
      return;
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    refreshSystemState();
    refreshNearby();
  }, [user, refreshSystemState, refreshNearby]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    fetchTrustedDevicesCloud(user.id).then(async (cloudDevices) => {
      if (cancelled || cloudDevices.length === 0) return;
      for (const device of cloudDevices) {
        await api
          .addTrustedDevice({
            device_fingerprint: device.device_fingerprint,
            device_name: device.device_name,
            device_type: device.device_type,
            last_ip: device.last_ip,
            last_port: device.last_port || 8765,
          })
          .catch(() => {});
      }
      if (!cancelled) {
        setTrustedDevices(cloudDevices);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    webrtcTransport.setCallbacks({
      onConnected: ({ session: webrtcSession }) => {
        api.setTransportMode('webrtc');
        setSession(webrtcSession);
        setLocalSelected([]);
        setRemoteSelected([]);
        setErrorBanner('');
        setGlobalError('');
        setGlobalStatus('connected');
      },
      onDisconnected: () => {
        api.setTransportMode('lan');
        setSession((prev) => (prev ? { ...prev, active: false, locked: false, remote_peer: null, transport: null } : null));
        setLocalSelected([]);
        setRemoteSelected([]);
        setActivityDrawerOpen(false);
        setGlobalCode(generateGlobalCode());
        setGlobalStatus('idle');
      },
      onHostStatus: (status) => {
        setGlobalStatus(status);
      },
    });
    return () => {
      webrtcTransport.setCallbacks({});
    };
  }, []);

  useEffect(() => {
    if (!user || !capabilities || !globalTabActive || session?.locked) return;
    let cancelled = false;
    webrtcTransport
      .startHosting(globalCode, {
        peerId: capabilities.device_fingerprint || capabilities.device_name,
        deviceName: capabilities.device_name,
        deviceType: capabilities.device_type,
        deviceFingerprint: capabilities.device_fingerprint,
      })
      .catch((err) => {
        if (!cancelled) {
          setGlobalError(err instanceof Error ? err.message : 'Unable to start global signaling');
          setGlobalStatus('idle');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user, capabilities, globalTabActive, globalCode, session?.locked]);

  useEffect(() => {
    if (!user || session?.locked) return;
    const intervalMs = capabilities?.device_type === 'desktop' ? 5000 : 2500;
    const timer = window.setInterval(() => {
      refreshNearby();
      if (api.getTransportMode() !== 'webrtc') {
        api
          .getSession()
          .then((next) => setSession(next))
          .catch(() => {});
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [user, session?.locked, capabilities?.device_type, refreshNearby]);

  const handleRefreshWorkspace = useCallback(() => {
    refreshSystemState();
    refreshNearby();
    setLocalRefresh((n) => n + 1);
    setRemoteRefresh((n) => n + 1);
    setTransferRefresh((n) => n + 1);
  }, [refreshSystemState, refreshNearby]);

  useEffect(() => {
    if (!user || !session?.locked) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextEditable =
        target &&
        ((target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'checkbox') ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')) {
        e.preventDefault();
        handleRefreshWorkspace();
        return;
      }

      if (pendingTransfer) return;

      if (isTextEditable) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        if (activePane === 'local') setLocalSelectAllSignal((n) => n + 1);
        else setRemoteSelectAllSignal((n) => n + 1);
        return;
      }

      if (e.key === 'Delete') {
        e.preventDefault();
        if (activePane === 'local') setLocalDeleteSignal((n) => n + 1);
        else setRemoteDeleteSignal((n) => n + 1);
        return;
      }

      if (e.key === 'Backspace') {
        e.preventDefault();
        if (activePane === 'local') setLocalUpSignal((n) => n + 1);
        else setRemoteUpSignal((n) => n + 1);
        return;
      }

      if (e.key === ' ' && !previewTarget) {
        const list = activePane === 'local' ? localSelected : remoteSelected;
        if (list.length === 1 && list[0].type === 'file' && isPreviewableMedia(list[0].name)) {
          e.preventDefault();
          setPreviewTarget({ side: activePane, item: list[0] });
        }
        return;
      }

      if (e.key === 'Escape') {
        if (previewTarget) {
          setPreviewTarget(null);
          return;
        }
        setLocalSelected([]);
        setRemoteSelected([]);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [user, session?.locked, activePane, localSelected, remoteSelected, previewTarget, pendingTransfer, handleRefreshWorkspace]);

  const handlePair = async (params: { ip: string; port: number; pin: string }) => {
    setPairingBusy(true);
    setPairingError('');
    try {
      const next = await api.pairSession({
        ip: params.ip,
        port: params.port,
        pin: params.pin,
        transport: 'direct',
      });
      setSession(next);
      setLocalSelected([]);
      setRemoteSelected([]);
      setErrorBanner('');
      if (next.remote_peer && user) {
        const trusted: TrustedDevice = {
          device_fingerprint: next.remote_peer.device_fingerprint || next.remote_peer.peer_id,
          device_name: next.remote_peer.device_name,
          device_type: next.remote_peer.device_type,
          last_ip: next.remote_peer.ip,
          last_port: next.remote_peer.port,
          last_seen: Date.now(),
        };
        await upsertTrustedDeviceCloud(user.id, trusted).catch(() => {});
        const updated = await api.getTrustedDevices().catch(() => []);
        setTrustedDevices(updated);
      }
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : 'Unable to pair with peer');
    } finally {
      setPairingBusy(false);
    }
  };

  const handleRegeneratePin = async () => {
    try {
      const res = await api.regeneratePin();
      setSession((prev) => (prev ? { ...prev, pairing_pin: res.pairing_pin } : prev));
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : 'Failed to regenerate code');
    }
  };

  const handleConnectGlobal = async (code: string) => {
    if (!capabilities) return;
    setGlobalBusy(true);
    setGlobalError('');
    try {
      const { session: next } = await webrtcTransport.connectToRoom(code, {
        peerId: capabilities.device_fingerprint || capabilities.device_name,
        deviceName: capabilities.device_name,
        deviceType: capabilities.device_type,
        deviceFingerprint: capabilities.device_fingerprint,
      });
      api.setTransportMode('webrtc');
      setSession(next);
      setLocalSelected([]);
      setRemoteSelected([]);
      setErrorBanner('');
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Unable to connect via Global P2P');
    } finally {
      setGlobalBusy(false);
    }
  };

  const handleRegenerateGlobalCode = async () => {
    const nextCode = generateGlobalCode();
    setGlobalError('');
    setGlobalCode(nextCode);
    if (capabilities && globalTabActive && !session?.locked) {
      try {
        await webrtcTransport.startHosting(nextCode, {
          peerId: capabilities.device_fingerprint || capabilities.device_name,
          deviceName: capabilities.device_name,
          deviceType: capabilities.device_type,
          deviceFingerprint: capabilities.device_fingerprint,
        });
      } catch (err) {
        setGlobalError(err instanceof Error ? err.message : 'Failed to rotate global code');
      }
    }
  };

  const handleUpdateReceiveDir = async (nextDir: string) => {
    try {
      const res = await api.setReceiveDir(nextDir);
      setReceiveDir(res.path);
      setErrorBanner('');
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : 'Invalid receive folder');
    }
  };

  const handleRemoveTrusted = async (fingerprint: string) => {
    try {
      const updated = await api.removeTrustedDevice(fingerprint);
      setTrustedDevices(updated);
    } catch {
      return;
    }
  };

  const handleDisconnectHome = async () => {
    try {
      const wasWebRtc = api.getTransportMode() === 'webrtc';
      const next = await api.disconnectSession();
      setSession(next);
      setLocalSelected([]);
      setRemoteSelected([]);
      setActivityDrawerOpen(false);
      setErrorBanner('');
      if (wasWebRtc) {
        setGlobalCode(generateGlobalCode());
        setGlobalStatus('idle');
      }
      refreshNearby();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to disconnect session');
    }
  };

  const handleSignOut = async () => {
    if (session?.locked) {
      await api.disconnectSession().catch(() => {});
    } else {
      await webrtcTransport.stopHosting().catch(() => {});
    }
    await signOutAccount();
    setSession(null);
    setLocalSelected([]);
    setRemoteSelected([]);
    setActivityDrawerOpen(false);
    setGlobalStatus('idle');
    setGlobalTabActive(false);
    setUser(null);
  };

  const executeTransfer = async (
    direction: 'push' | 'pull',
    items: FsItem[],
    targetDir: string,
    options: { mode?: 'individual' | 'zip'; archiveName?: string; autoExtract?: boolean } = {}
  ) => {
    if (!session?.locked || items.length === 0) return;
    const paths = items.map((i) => i.path);
    setTransferring(true);
    setErrorBanner('');
    setActivityDrawerOpen(true);
    try {
      if (direction === 'push') {
        await api.pushFiles(paths, targetDir, options);
        setLocalSelected([]);
      } else {
        await api.pullFiles(paths, targetDir, options);
        setRemoteSelected([]);
      }
      setRemoteRefresh((n) => n + 1);
      setLocalRefresh((n) => n + 1);
      setTransferRefresh((n) => n + 1);
      const summary = await api.getTransfers();
      setTransferCount(summary.length);
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : direction === 'push'
            ? 'Failed to push items'
            : 'Failed to pull items'
      );
    } finally {
      setTransferring(false);
    }
  };

  const initiateTransfer = (direction: 'push' | 'pull', items: FsItem[], targetDir: string) => {
    if (!session?.locked || items.length === 0) return;
    if (items.length === 1 && items[0].type === 'file') {
      executeTransfer(direction, items, targetDir, { mode: 'individual', autoExtract: false });
      return;
    }
    if (rememberedPref) {
      executeTransfer(direction, items, targetDir, {
        mode: rememberedPref.mode,
        autoExtract: rememberedPref.autoExtract,
      });
      return;
    }
    setPendingTransfer({ direction, items, targetDir });
  };

  const transportMode: 'lan' | 'webrtc' =
    session?.transport === 'webrtc' || session?.transport === 'webrtc-relay'
      ? 'webrtc'
      : 'lan';

  const currentView: 'login' | 'home' | 'workspace' = !user
    ? 'login'
    : session?.locked
      ? 'workspace'
      : 'home';

  const shellContent = (
    <div
      className={`h-full w-full rounded-xl overflow-hidden bg-slate-50/80 backdrop-blur-2xl border border-slate-900/15 flex flex-col ${
        isDesktopShell
          ? 'shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]'
          : 'shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_18px_48px_rgba(15,23,42,0.10)]'
      }`}
    >
      <TitleBar
        view={currentView}
        deviceName={capabilities?.device_name}
        user={user}
        session={session}
        isDesktopShell={isDesktopShell}
        activityOpen={activityDrawerOpen}
        transferCount={transferCount}
        onRefresh={currentView === 'workspace' ? handleRefreshWorkspace : () => {
          refreshSystemState();
          refreshNearby();
        }}
        onToggleActivity={() => setActivityDrawerOpen((prev) => !prev)}
        onDisconnectHome={handleDisconnectHome}
        onSignOut={handleSignOut}
      />

      {errorBanner && (
        <div
          data-testid="error-banner"
          className="bg-red-50/90 border-b border-red-200 px-3.5 py-2 text-xs text-red-700 flex items-center justify-between shrink-0"
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner('')}
            className="text-red-700 hover:text-red-900 font-medium cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {!authReady ? (
        <main className="flex-1 flex items-center justify-center text-xs text-slate-600">
          Initializing session…
        </main>
      ) : currentView === 'login' ? (
        <LoginScreen
          onAuthenticated={(authed) => {
            setUser(authed);
            setErrorBanner('');
          }}
        />
      ) : currentView === 'home' ? (
        <HomeScreen
          capabilities={capabilities}
          nearbyPeers={nearbyPeers}
          session={session}
          trustedDevices={trustedDevices}
          receiveDir={receiveDir}
          pairingBusy={pairingBusy}
          pairingError={pairingError}
          globalCode={globalCode}
          globalStatus={globalStatus}
          globalBusy={globalBusy}
          globalError={globalError}
          onPair={handlePair}
          onConnectGlobal={handleConnectGlobal}
          onRegenerateGlobalCode={handleRegenerateGlobalCode}
          onRegeneratePin={handleRegeneratePin}
          onUpdateReceiveDir={handleUpdateReceiveDir}
          onRemoveTrusted={handleRemoveTrusted}
          onRefreshPeers={refreshNearby}
          onClearError={() => setPairingError('')}
          onClearGlobalError={() => setGlobalError('')}
          onGlobalTabChange={(active) => setGlobalTabActive(active)}
        />
      ) : (
        <>
          <main className="flex-1 flex min-h-0 overflow-hidden p-3 gap-3">
            <div className="flex-1 min-w-0">
              <Pane
                side="local"
                title={capabilities?.device_name ? `This PC · ${capabilities.device_name}` : 'This PC'}
                deviceType={capabilities?.device_type}
                initialPath={receiveDir}
                isActive={activePane === 'local'}
                refreshTrigger={localRefresh}
                selectAllSignal={localSelectAllSignal}
                deleteSignal={localDeleteSignal}
                upSignal={localUpSignal}
                dragPayload={dragPayload}
                selectedItems={localSelected}
                onActivate={() => setActivePane('local')}
                onSelectionChange={setLocalSelected}
                onCurrentPathChange={setLocalPath}
                onDragStartFiles={setDragPayload}
                onDragEndFiles={() => setDragPayload(null)}
                onDropFiles={(payload) => initiateTransfer('pull', payload.items, localPath || receiveDir)}
                onPreviewItem={(s, it) => setPreviewTarget({ side: s, item: it })}
                onError={setErrorBanner}
              />
            </div>

            <TransferRail
              pushCount={localSelected.length}
              pullCount={remoteSelected.length}
              disabled={!session?.locked}
              transferring={transferring}
              rememberedPref={rememberedPref}
              onResetPref={() => setRememberedPref(null)}
              onPush={() => initiateTransfer('push', localSelected, remotePath)}
              onPull={() => initiateTransfer('pull', remoteSelected, localPath || receiveDir)}
            />

            <div className="flex-1 min-w-0">
              <Pane
                side="remote"
                title={session?.remote_peer?.device_name || 'Connected Peer'}
                deviceType={session?.remote_peer?.device_type}
                transportMode={transportMode}
                isActive={activePane === 'remote'}
                refreshTrigger={remoteRefresh}
                selectAllSignal={remoteSelectAllSignal}
                deleteSignal={remoteDeleteSignal}
                upSignal={remoteUpSignal}
                dragPayload={dragPayload}
                selectedItems={remoteSelected}
                onActivate={() => setActivePane('remote')}
                onSelectionChange={setRemoteSelected}
                onCurrentPathChange={setRemotePath}
                onDragStartFiles={setDragPayload}
                onDragEndFiles={() => setDragPayload(null)}
                onDropFiles={(payload) => initiateTransfer('push', payload.items, remotePath)}
                onPreviewItem={(s, it) => setPreviewTarget({ side: s, item: it })}
                onError={setErrorBanner}
              />
            </div>
          </main>

          <ActivityDrawer
            isOpen={activityDrawerOpen}
            refreshTrigger={transferRefresh}
            transferring={transferring}
            onClose={() => setActivityDrawerOpen(false)}
            onCleared={() => setTransferCount(0)}
          />

          {pendingTransfer && (
            <TransferOptionsModal
              direction={pendingTransfer.direction}
              peerName={session?.remote_peer?.device_name || 'Connected Peer'}
              items={pendingTransfer.items}
              zipThresholdBytes={zipThresholdBytes}
              onCancel={() => setPendingTransfer(null)}
              onConfirm={({ mode, archiveName, autoExtract, remember }) => {
                const job = pendingTransfer;
                setPendingTransfer(null);
                if (remember) {
                  setRememberedPref({ mode, autoExtract });
                }
                executeTransfer(job.direction, job.items, job.targetDir, {
                  mode,
                  archiveName,
                  autoExtract,
                });
              }}
            />
          )}

          {previewTarget && (
            <QuickPreviewModal
              side={previewTarget.side}
              item={previewTarget.item}
              transportMode={transportMode}
              onClose={() => setPreviewTarget(null)}
            />
          )}
        </>
      )}
    </div>
  );

  if (isDesktopShell) {
    return <div className="h-screen w-screen bg-transparent">{shellContent}</div>;
  }

  return (
    <div className="h-screen w-screen p-3 bg-gradient-to-br from-slate-200/80 via-slate-100 to-slate-200/70">
      {shellContent}
    </div>
  );
}

export default App;
