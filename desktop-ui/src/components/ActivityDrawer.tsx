import { useState, useEffect, useCallback } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileArchive,
  X,
  XCircle,
} from 'lucide-react';
import api from '../api/client';
import { TransferRecord } from '../types';
import { formatDate, formatFileSize } from '../utils/helpers';

interface ActivityDrawerProps {
  isOpen: boolean;
  refreshTrigger: number;
  transferring: boolean;
  onClose: () => void;
  onCleared: () => void;
}

function stageLabel(transfer: TransferRecord): string {
  switch (transfer.stage) {
    case 'compressing':
      return 'Compressing…';
    case 'extracting':
      return 'Extracting…';
    case 'completed':
      return 'Completed';
    case 'failed':
      return 'Failed';
    default:
      return transfer.status === 'completed'
        ? 'Completed'
        : transfer.status === 'failed'
          ? 'Failed'
          : 'Transferring…';
  }
}

export default function ActivityDrawer({
  isOpen,
  refreshTrigger,
  transferring,
  onClose,
  onCleared,
}: ActivityDrawerProps) {
  const [transfers, setTransfers] = useState<TransferRecord[]>([]);

  const loadTransfers = useCallback(async () => {
    try {
      const data = await api.getTransfers();
      setTransfers(data);
    } catch (err) {
      console.error('Failed to load transfers:', err);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      loadTransfers();
    }
  }, [isOpen, refreshTrigger, transferring, loadTransfers]);

  useEffect(() => {
    if (!isOpen) return;
    const hasActive = transferring || transfers.some((t) => t.status === 'transferring');
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      loadTransfers();
    }, 350);
    return () => window.clearInterval(timer);
  }, [isOpen, transferring, transfers, loadTransfers]);

  const handleCancelTransfer = async (transferId: string) => {
    try {
      await api.cancelTransfer(transferId);
      loadTransfers();
    } catch (err) {
      console.error('Failed to cancel transfer:', err);
    }
  };

  const handleClearTransfers = async () => {
    try {
      await api.clearTransfers();
      setTransfers([]);
      onCleared();
    } catch (err) {
      console.error('Failed to clear transfers:', err);
    }
  };

  const activeTransfers = transfers.filter((t) => t.status === 'transferring');
  const historyTransfers = transfers.filter((t) => t.status !== 'transferring');

  return (
    <div
      className="drawer-shell shrink-0"
      data-open={isOpen}
      aria-hidden={!isOpen}
    >
      <div className="overflow-hidden min-h-0">
        <div
          data-testid="activity-drawer"
          className="drawer-panel bg-white/85 backdrop-blur-xl border-t border-slate-900/10 h-52 flex flex-col"
        >
          <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-900/10 shrink-0">
            <div className="flex items-center gap-2">
              <Activity className="w-3.5 h-3.5 text-slate-600" strokeWidth={1.75} aria-hidden="true" />
              <h2 className="font-semibold text-xs text-slate-900">Activity</h2>
              {transfers.length > 0 && (
                <span
                  key={transfers.length}
                  className="badge-pop text-[11px] text-slate-600 tabular-nums"
                >
                  {transfers.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {transfers.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearTransfers}
                  className="h-6 px-2 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-900/[0.05] rounded transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close activity drawer"
                className="h-6 w-6 flex items-center justify-center hover:bg-slate-900/[0.06] rounded text-slate-600 hover:text-slate-900 transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>

          {activeTransfers.length === 0 && historyTransfers.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-slate-600 text-xs">
              <p>No recent transfers</p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto px-3.5 py-2 space-y-2.5">
              {activeTransfers.length > 0 && (
                <div className="space-y-1.5">
                  {activeTransfers.map((transfer) => (
                    <div
                      key={transfer.id}
                      className="transfer-item-enter bg-white/90 rounded-md p-2.5 border border-slate-900/10"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-medium text-slate-900 text-xs truncate">
                            {transfer.file.name}
                          </span>
                          <span className="px-1.5 py-[1px] rounded-full text-[10px] font-medium bg-blue-600/10 text-blue-800 shrink-0">
                            {stageLabel(transfer)}
                          </span>
                          {(transfer.mode === 'zip' || transfer.mode === 'auto_zip') && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full text-[10px] font-medium bg-slate-900/[0.07] text-slate-700 shrink-0">
                              <FileArchive className="w-2.5 h-2.5" strokeWidth={1.75} aria-hidden="true" />
                              <span>{transfer.mode === 'zip' ? 'ZIP Bundle' : 'Auto-ZIP'}</span>
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                          {typeof transfer.speedMBps === 'number' && transfer.speedMBps > 0 && (
                            <span className="text-[11px] text-slate-600">
                              {transfer.speedMBps.toFixed(1)} MB/s
                            </span>
                          )}
                          <span className="text-[11px] font-medium text-slate-700">
                            {transfer.progress}%
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCancelTransfer(transfer.id)}
                            className="text-xs text-red-700 hover:text-red-800 font-medium cursor-pointer transition-transform duration-100 active:scale-[0.97]"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                      <div className="w-full bg-slate-200 rounded-full h-1.5 overflow-hidden">
                        <div
                          className="bg-[#1D4ED8] h-1.5 rounded-full transition-[width] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]"
                          style={{ width: `${transfer.progress}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {historyTransfers.length > 0 && (
                <div className="divide-y divide-slate-900/[0.06]">
                  {historyTransfers.map((transfer) => {
                    const isZipMode = transfer.mode === 'zip' || transfer.mode === 'auto_zip';
                    const savedPct = typeof transfer.ratioSaved === 'number' ? transfer.ratioSaved : 0;
                    return (
                      <div
                        key={transfer.id}
                        className="transfer-item-enter flex items-center justify-between py-2 gap-3"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0 ${
                              transfer.direction === 'push'
                                ? 'bg-blue-600/10 text-blue-700'
                                : 'bg-slate-900/[0.07] text-slate-800'
                            }`}
                          >
                            {transfer.direction === 'push' ? (
                              <>
                                <span>Push</span>
                                <ArrowRight className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                              </>
                            ) : (
                              <>
                                <ArrowLeft className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                                <span>Pull</span>
                              </>
                            )}
                          </span>

                          <span className="font-medium text-slate-900 text-xs truncate">
                            {transfer.file.name}
                          </span>

                          {isZipMode && (
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-medium px-1.5 py-[1px] rounded-full bg-slate-900/[0.06] text-slate-700 shrink-0">
                              <FileArchive className="w-2.5 h-2.5" strokeWidth={1.75} aria-hidden="true" />
                              <span>{transfer.mode === 'zip' ? 'ZIP Bundle' : 'Auto-ZIP'}</span>
                            </span>
                          )}

                          {isZipMode && savedPct > 0 && (
                            <span className="text-[10.5px] font-medium px-1.5 py-[1px] rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200/70 tabular-nums shrink-0">
                              Saved {savedPct >= 99.5 ? '>99' : savedPct.toFixed(0)}%
                            </span>
                          )}

                          <span className="text-[11px] text-slate-600 truncate hidden md:inline">
                            {transfer.from} to {transfer.to}
                          </span>
                        </div>

                        <div className="flex items-center gap-3 text-[11px] text-slate-600 tabular-nums shrink-0">
                          {typeof transfer.speedMBps === 'number' && transfer.speedMBps > 0 && (
                            <span className="hidden sm:inline">{transfer.speedMBps.toFixed(1)} MB/s</span>
                          )}
                          <span>{formatFileSize(transfer.originalSize || transfer.file.size || 0)}</span>
                          <span>{formatDate(transfer.file.modifiedAt || Date.now())}</span>
                          <span
                            className={`inline-flex items-center gap-1 font-medium px-2 py-0.5 rounded-full ${
                              transfer.status === 'completed'
                                ? 'bg-emerald-500/10 text-emerald-700'
                                : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {transfer.status === 'completed' ? (
                              <>
                                <CheckCircle2 className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                                <span>Completed</span>
                              </>
                            ) : (
                              <>
                                <XCircle className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                                <span>Failed</span>
                              </>
                            )}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
