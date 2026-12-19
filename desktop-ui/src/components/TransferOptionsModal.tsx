import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  FileArchive,
  Files,
  Info,
  X,
} from 'lucide-react';
import { APP_NAME } from '../config/constants';
import { FsItem } from '../types';
import { formatFileSize } from '../utils/helpers';

interface TransferOptionsModalProps {
  direction: 'push' | 'pull';
  peerName: string;
  items: FsItem[];
  zipThresholdBytes: number;
  onCancel: () => void;
  onConfirm: (options: {
    mode: 'zip' | 'individual';
    archiveName: string;
    autoExtract: boolean;
    remember: boolean;
  }) => void;
}

function buildDefaultArchiveName(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${APP_NAME}_${y}-${m}-${d}_${hh}${mm}.zip`;
}

export default function TransferOptionsModal({
  direction,
  peerName,
  items,
  zipThresholdBytes,
  onCancel,
  onConfirm,
}: TransferOptionsModalProps) {
  const [mode, setMode] = useState<'zip' | 'individual'>('zip');
  const [archiveName, setArchiveName] = useState(buildDefaultArchiveName);
  const [autoExtract, setAutoExtract] = useState(false);
  const [remember, setRemember] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  const totalSize = items.reduce((sum, item) => sum + (item.type === 'file' ? item.size || 0 : 0), 0);
  const folderCount = items.filter((i) => i.type === 'folder').length;
  const hasLargeFile = items.some((i) => i.type === 'file' && (i.size || 0) > zipThresholdBytes);

  const requestClose = () => {
    if (closing) return;
    setClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      onCancel();
    }, 140);
  };

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'text';

      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
        return;
      }
      if (e.key === 'Enter' && target?.tagName !== 'BUTTON') {
        e.preventDefault();
        onConfirm({ mode, archiveName, autoExtract, remember });
        return;
      }
      if (typing) return;

      if (e.key === '1' || e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setMode('zip');
      } else if (e.key === '2' || e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        setMode('individual');
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  });

  const handleConfirm = () => {
    onConfirm({ mode, archiveName, autoExtract, remember });
  };

  const isPush = direction === 'push';
  const ctaLabel = isPush
    ? mode === 'zip'
      ? 'Push Bundle'
      : 'Push Files'
    : mode === 'zip'
      ? 'Pull Bundle'
      : 'Pull Files';

  return (
    <div
      data-testid="transfer-options-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Transfer options"
      onClick={requestClose}
      className={`fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-sm flex items-center justify-center p-4 ${
        closing ? 'modal-backdrop-out' : 'modal-backdrop-in'
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-[460px] bg-white/[0.92] backdrop-blur-2xl border border-slate-900/[0.12] rounded-xl shadow-[0_24px_60px_rgba(15,23,42,0.22),inset_0_1px_0_rgba(255,255,255,0.85)] overflow-hidden ${
          closing ? 'modal-card-out' : 'modal-card-in'
        }`}
      >
        <div className="px-5 py-3.5 border-b border-slate-900/10 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                  isPush ? 'bg-blue-600/10 text-blue-800' : 'bg-slate-900/[0.08] text-slate-800'
                }`}
              >
                {isPush ? (
                  <>
                    <span>Push</span>
                    <ArrowRight className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                  </>
                ) : (
                  <>
                    <ArrowLeft className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                    <span>Pull from</span>
                  </>
                )}
                <span className="font-semibold truncate max-w-[160px]">{peerName}</span>
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-1.5 tabular-nums">
              {items.length} {items.length === 1 ? 'item' : 'items'}
              {folderCount > 0 ? ` (${folderCount} ${folderCount === 1 ? 'folder' : 'folders'})` : ''}
              {totalSize > 0 ? ` · ${formatFileSize(totalSize)}${folderCount > 0 ? '+' : ''}` : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={requestClose}
            aria-label="Close transfer options"
            className="win-close-btn h-7 w-7 rounded-md flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-900/[0.06] transition-[transform,background-color,color] duration-150 active:scale-[0.97] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4 icon-motion win-close-icon" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 space-y-2.5" role="radiogroup" aria-label="Transfer mode">
          <div
            role="radio"
            aria-checked={mode === 'zip'}
            tabIndex={0}
            data-testid="option-bundle-zip"
            onClick={() => setMode('zip')}
            onKeyDown={(e) => {
              if (e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                setMode('zip');
              }
            }}
            className={`rounded-lg border p-3.5 cursor-pointer transition-[border-color,background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-blue-600 ${
              mode === 'zip'
                ? 'bg-blue-600/[0.05] border-blue-600/40 ring-1 ring-inset ring-blue-600/20'
                : 'bg-white/75 border-slate-900/10 hover:bg-white'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                  mode === 'zip' ? 'bg-[#1D4ED8] text-white' : 'bg-slate-900/[0.06] text-slate-700'
                }`}
              >
                <FileArchive className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-slate-900">
                    Bundle as Single ZIP
                  </span>
                  <span
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center transition-colors ${
                      mode === 'zip' ? 'border-[#1D4ED8]' : 'border-slate-400'
                    }`}
                  >
                    {mode === 'zip' && <span className="w-2 h-2 rounded-full bg-[#1D4ED8]" />}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-0.5">
                  Compresses and streams all selected items as one archive.
                </p>
              </div>
            </div>

            <div className="expand-shell" data-open={mode === 'zip'} aria-hidden={mode !== 'zip'}>
              <div className="overflow-hidden min-h-0">
                <div
                  className="pt-3 mt-3 border-t border-slate-900/[0.08] space-y-2.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="space-y-1">
                    <label htmlFor="bundle-archive-name" className="block text-[11px] font-medium text-slate-700">
                      Archive name
                    </label>
                    <input
                      id="bundle-archive-name"
                      data-testid="archive-name-input"
                      type="text"
                      disabled={mode !== 'zip'}
                      tabIndex={mode === 'zip' ? 0 : -1}
                      value={archiveName}
                      onChange={(e) => setArchiveName(e.target.value)}
                      className="w-full h-8 rounded-md bg-white border border-slate-900/[0.12] px-2.5 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 bg-slate-900/[0.05] p-0.5 rounded-lg border border-slate-900/[0.08]">
                    <button
                      type="button"
                      data-testid="toggle-keep-zip"
                      disabled={mode !== 'zip'}
                      tabIndex={mode === 'zip' ? 0 : -1}
                      aria-pressed={!autoExtract}
                      onClick={() => setAutoExtract(false)}
                      className={`h-7 rounded-md text-[11.5px] font-medium transition-[background-color,color,box-shadow] duration-150 cursor-pointer ${
                        !autoExtract
                          ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-900/5'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Keep as .zip
                    </button>
                    <button
                      type="button"
                      data-testid="toggle-auto-extract"
                      disabled={mode !== 'zip'}
                      tabIndex={mode === 'zip' ? 0 : -1}
                      aria-pressed={autoExtract}
                      onClick={() => setAutoExtract(true)}
                      className={`h-7 rounded-md text-[11.5px] font-medium transition-[background-color,color,box-shadow] duration-150 cursor-pointer ${
                        autoExtract
                          ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-900/5'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Auto-extract on arrival
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div
            role="radio"
            aria-checked={mode === 'individual'}
            tabIndex={0}
            data-testid="option-individual"
            onClick={() => setMode('individual')}
            onKeyDown={(e) => {
              if (e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                setMode('individual');
              }
            }}
            className={`rounded-lg border p-3.5 cursor-pointer transition-[border-color,background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-blue-600 ${
              mode === 'individual'
                ? 'bg-blue-600/[0.05] border-blue-600/40 ring-1 ring-inset ring-blue-600/20'
                : 'bg-white/75 border-slate-900/10 hover:bg-white'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                  mode === 'individual' ? 'bg-slate-900 text-white' : 'bg-slate-900/[0.06] text-slate-700'
                }`}
              >
                <Files className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-slate-900">
                    Transfer Individually
                  </span>
                  <span
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center transition-colors ${
                      mode === 'individual' ? 'border-[#1D4ED8]' : 'border-slate-400'
                    }`}
                  >
                    {mode === 'individual' && <span className="w-2 h-2 rounded-full bg-[#1D4ED8]" />}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-0.5">
                  Sends each item separately into the destination folder.
                </p>
                {hasLargeFile && (
                  <div className="inline-flex items-center gap-1 mt-2 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200/80 text-[11px] font-medium text-amber-900">
                    <Info className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                    <span>Auto-ZIP enabled above {formatFileSize(zipThresholdBytes)}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-slate-900/10 bg-slate-900/[0.02] flex items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs text-slate-700 select-none cursor-pointer">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="checkbox-control w-3.5 h-3.5 accent-[#1D4ED8] rounded border-slate-300 cursor-pointer"
            />
            <span>Remember for this session</span>
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={requestClose}
              className="h-8 px-3 rounded-md border border-slate-900/[0.12] bg-white/90 hover:bg-slate-900/[0.05] text-xs font-medium text-slate-700 transition-[transform,background-color] duration-150 active:scale-[0.97] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="confirm-transfer-button"
              onClick={handleConfirm}
              className={`h-8 px-3.5 rounded-md text-xs font-medium text-white flex items-center gap-1.5 shadow-sm transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer ${
                isPush
                  ? 'push-btn-enabled bg-[#1D4ED8] hover:bg-blue-800'
                  : 'pull-btn-enabled bg-slate-900 hover:bg-slate-800'
              }`}
            >
              {!isPush && <ArrowLeft className="w-3.5 h-3.5 icon-motion pull-arrow" strokeWidth={1.75} aria-hidden="true" />}
              <span>{ctaLabel}</span>
              {isPush && <ArrowRight className="w-3.5 h-3.5 icon-motion push-arrow" strokeWidth={1.75} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
