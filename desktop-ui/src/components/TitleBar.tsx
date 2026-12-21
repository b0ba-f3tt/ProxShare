import { useState, useEffect, useRef, MouseEvent } from 'react';
import {
  Activity,
  ChevronDown,
  Copy,
  Home,
  Lock,
  LogOut,
  Minus,
  RefreshCw,
  Square,
  User,
  X,
} from 'lucide-react';
import AppLogo from './AppLogo';
import { APP_NAME } from '../config/constants';
import { AuthUser, SessionState } from '../types';

interface TitleBarProps {
  view: 'login' | 'home' | 'workspace';
  deviceName?: string;
  user: AuthUser | null;
  session: SessionState | null;
  isDesktopShell: boolean;
  activityOpen?: boolean;
  transferCount?: number;
  onRefresh?: () => void;
  onToggleActivity?: () => void;
  onDisconnectHome?: () => void;
  onSignOut?: () => void;
}

export default function TitleBar({
  view,
  deviceName,
  user,
  session,
  isDesktopShell,
  activityOpen = false,
  transferCount = 0,
  onRefresh,
  onToggleActivity,
  onDisconnectHome,
  onSignOut,
}: TitleBarProps) {
  const [isMaximized, setIsMaximized] = useState(false);
  const [refreshSpinning, setRefreshSpinning] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const spinTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [menuOpen]);

  useEffect(() => {
    return () => {
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current);
      }
    };
  }, []);

  const stopDrag = (e: MouseEvent) => {
    e.stopPropagation();
  };

  const handleRefresh = () => {
    if (!onRefresh) return;
    setRefreshSpinning(false);
    window.requestAnimationFrame(() => setRefreshSpinning(true));
    if (spinTimerRef.current !== null) {
      window.clearTimeout(spinTimerRef.current);
    }
    spinTimerRef.current = window.setTimeout(() => setRefreshSpinning(false), 460);
    onRefresh();
  };

  const handleMinimize = () => {
    window.pywebview?.api?.minimize();
  };

  const handleToggleMaximize = async () => {
    if (!window.pywebview?.api) return;
    const maximized = await window.pywebview.api.toggle_maximize();
    setIsMaximized(maximized);
  };

  const handleClose = () => {
    window.pywebview?.api?.close();
  };

  const remotePeer = session?.remote_peer;
  const lockLabel =
    session?.transport === 'webrtc-relay'
      ? '2-Peer Locked · Relayed'
      : session?.transport === 'webrtc'
        ? '2-Peer Locked · Global P2P'
        : '2-Peer Locked · LAN';

  return (
    <header
      data-testid="top-bar"
      className="h-11 bg-white/65 backdrop-blur-xl border-b border-slate-900/10 flex items-center pl-3 pr-1.5 gap-2 select-none shrink-0 relative z-30"
    >
      <div
        onDoubleClick={isDesktopShell ? handleToggleMaximize : undefined}
        className="pywebview-drag-region flex items-center gap-2 pr-2 h-full shrink-0"
      >
        <AppLogo size="sm" />
        <h1 className="text-[13px] font-semibold tracking-tight text-slate-900">
          {APP_NAME}
        </h1>
        {view !== 'login' && deviceName && (
          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-900/[0.06] text-slate-700 border border-slate-900/10 hidden sm:inline">
            {deviceName}
          </span>
        )}
      </div>

      <div
        onDoubleClick={isDesktopShell ? handleToggleMaximize : undefined}
        className="pywebview-drag-region flex-1 h-full min-w-[12px]"
      />

      {view === 'workspace' && session?.locked && remotePeer && (
        <div
          onMouseDown={stopDrag}
          className="no-drag flex items-center gap-2 shrink-0"
        >
          <div
            data-testid="session-lock-badge"
            className="h-7 px-2.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-800 text-xs font-medium flex items-center gap-1.5"
          >
            <Lock className="w-3 h-3 text-emerald-700" strokeWidth={2} aria-hidden="true" />
            <span>{lockLabel}</span>
            <span className="w-px h-3 bg-emerald-700/20" />
            <span className="font-mono text-[11px] text-emerald-900 max-w-[140px] truncate">
              {remotePeer.device_name}
            </span>
          </div>

          {onDisconnectHome && (
            <button
              type="button"
              data-testid="disconnect-home-button"
              onClick={onDisconnectHome}
              className="h-7 px-2.5 rounded-md text-xs font-medium border border-slate-900/[0.12] bg-white/85 text-slate-700 hover:text-slate-900 hover:bg-slate-900/[0.05] flex items-center gap-1.5 transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer"
            >
              <Home className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Disconnect</span>
            </button>
          )}
        </div>
      )}

      <div
        onDoubleClick={isDesktopShell ? handleToggleMaximize : undefined}
        className="pywebview-drag-region flex-1 h-full min-w-[12px]"
      />

      <div
        onMouseDown={stopDrag}
        className="no-drag flex items-center gap-1 shrink-0"
      >
        {view === 'workspace' && onToggleActivity && (
          <button
            type="button"
            data-testid="activity-toggle"
            aria-pressed={activityOpen}
            onClick={onToggleActivity}
            className={`activity-btn h-7 px-2.5 rounded-md text-xs font-medium border flex items-center gap-1.5 transition-[transform,background-color,border-color,color,box-shadow] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer ${
              activityOpen
                ? 'bg-blue-600/10 border-blue-600/25 text-blue-700 shadow-[inset_0_1px_1px_rgba(29,78,216,0.08)]'
                : 'bg-white/80 border-slate-900/10 text-slate-700 hover:bg-slate-900/[0.05]'
            }`}
          >
            <Activity
              className="w-3.5 h-3.5 icon-motion activity-icon"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span>Activity</span>
            {transferCount > 0 && (
              <span
                key={transferCount}
                className={`badge-pop px-1.5 py-[1px] rounded-full text-[10px] font-semibold tabular-nums ${
                  activityOpen
                    ? 'bg-blue-600/15 text-blue-800'
                    : 'bg-slate-900/10 text-slate-800'
                }`}
              >
                {transferCount}
              </span>
            )}
          </button>
        )}

        {view !== 'login' && onRefresh && (
          <button
            type="button"
            onClick={handleRefresh}
            className="refresh-btn h-7 w-7 rounded-md flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-900/[0.06] transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer"
            title="Refresh"
            aria-label="Refresh"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 icon-motion refresh-icon ${refreshSpinning ? 'refresh-spinning' : ''}`}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </button>
        )}

        {user && onSignOut && (
          <div className="relative ml-0.5" ref={menuRef}>
            <button
              type="button"
              data-testid="account-menu-button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((prev) => !prev)}
              className="h-7 px-2 rounded-md border border-slate-900/10 bg-white/80 hover:bg-slate-900/[0.05] text-xs text-slate-800 flex items-center gap-1.5 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer"
            >
              {user.avatarUrl ? (
                <img
                  src={user.avatarUrl}
                  alt=""
                  width={18}
                  height={18}
                  className="w-[18px] h-[18px] rounded-full object-cover"
                />
              ) : (
                <span className="w-[18px] h-[18px] rounded-full bg-slate-900/[0.08] flex items-center justify-center text-slate-700">
                  <User className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                </span>
              )}
              <span className="max-w-[96px] truncate font-medium hidden sm:inline">
                {user.displayName}
              </span>
              <ChevronDown
                className={`w-3 h-3 text-slate-500 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  menuOpen ? 'rotate-180' : ''
                }`}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="dropdown-reveal absolute right-0 top-[calc(100%+4px)] w-52 rounded-lg bg-white/95 backdrop-blur-xl border border-slate-900/[0.12] shadow-[0_10px_28px_rgba(15,23,42,0.12),0_1px_3px_rgba(15,23,42,0.06)] p-1 z-50"
              >
                <div className="px-2.5 py-2 border-b border-slate-900/[0.08] mb-1">
                  <p className="text-xs font-semibold text-slate-900 truncate">
                    {user.displayName}
                  </p>
                  <p className="text-[11px] text-slate-600 truncate">{user.email}</p>
                </div>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="sign-out-button"
                  onClick={() => {
                    setMenuOpen(false);
                    onSignOut();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-md text-xs text-red-700 hover:bg-red-50 flex items-center gap-2 transition-colors duration-150 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        )}

        {isDesktopShell && (
          <div className="flex items-center ml-1 pl-1.5 border-l border-slate-900/10 gap-0.5">
            <button
              type="button"
              onClick={handleMinimize}
              aria-label="Minimize window"
              title="Minimize"
              className="win-min-btn h-7 w-8 rounded-md flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-900/[0.07] transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5 icon-motion win-min-icon" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleToggleMaximize}
              aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
              title={isMaximized ? 'Restore' : 'Maximize'}
              className="win-max-btn h-7 w-8 rounded-md flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-900/[0.07] transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer"
            >
              {isMaximized ? (
                <Copy className="w-3 h-3 icon-motion win-max-icon" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Square className="w-3 h-3 icon-motion win-max-icon" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close window"
              title="Close"
              className="win-close-btn h-7 w-8 rounded-md flex items-center justify-center text-slate-600 hover:bg-red-600 hover:text-white transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5 icon-motion win-close-icon" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
