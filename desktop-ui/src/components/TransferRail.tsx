import { ArrowLeft, ArrowRight, RotateCcw } from 'lucide-react';
import { RememberedTransferPref } from '../types';

interface TransferRailProps {
  pushCount: number;
  pullCount: number;
  disabled: boolean;
  transferring: boolean;
  rememberedPref: RememberedTransferPref | null;
  onResetPref: () => void;
  onPush: () => void;
  onPull: () => void;
}

export default function TransferRail({
  pushCount,
  pullCount,
  disabled,
  transferring,
  rememberedPref,
  onResetPref,
  onPush,
  onPull,
}: TransferRailProps) {
  const pushEnabled = !disabled && !transferring && pushCount > 0;
  const pullEnabled = !disabled && !transferring && pullCount > 0;

  return (
    <div
      data-testid="transfer-rail"
      className="w-[88px] shrink-0 flex flex-col items-center justify-center gap-2.5 px-2 py-3 bg-white/55 backdrop-blur-md border border-slate-900/10 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <button
        type="button"
        data-testid="push-button"
        onClick={onPush}
        disabled={!pushEnabled}
        title="Push selected items to connected peer"
        className={`w-full flex flex-col items-center justify-center gap-1 py-2 px-1.5 rounded-md text-xs font-medium transition-[transform,background-color,border-color,color,box-shadow] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer disabled:cursor-not-allowed disabled:active:scale-100 ${
          pushEnabled
            ? 'push-btn-enabled bg-[#1D4ED8] hover:bg-blue-800 text-white shadow-sm'
            : 'bg-slate-900/[0.04] text-slate-600 border border-slate-900/10'
        }`}
      >
        <div className="flex items-center gap-1">
          <span>Push</span>
          <ArrowRight
            className="w-3.5 h-3.5 icon-motion push-arrow"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </div>
        {pushCount > 0 && (
          <span
            key={pushCount}
            className={`badge-pop px-1.5 py-[1px] rounded-full text-[10px] font-semibold tabular-nums ${
              pushEnabled
                ? 'bg-white/20 text-white'
                : 'bg-slate-900/10 text-slate-700'
            }`}
          >
            {pushCount}
          </span>
        )}
      </button>

      <button
        type="button"
        data-testid="pull-button"
        onClick={onPull}
        disabled={!pullEnabled}
        title="Pull selected items to this PC"
        className={`w-full flex flex-col items-center justify-center gap-1 py-2 px-1.5 rounded-md text-xs font-medium transition-[transform,background-color,border-color,color,box-shadow] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer disabled:cursor-not-allowed disabled:active:scale-100 ${
          pullEnabled
            ? 'pull-btn-enabled bg-slate-900 hover:bg-slate-800 text-white shadow-sm'
            : 'bg-slate-900/[0.04] text-slate-600 border border-slate-900/10'
        }`}
      >
        <div className="flex items-center gap-1">
          <ArrowLeft
            className="w-3.5 h-3.5 icon-motion pull-arrow"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span>Pull</span>
        </div>
        {pullCount > 0 && (
          <span
            key={pullCount}
            className={`badge-pop px-1.5 py-[1px] rounded-full text-[10px] font-semibold tabular-nums ${
              pullEnabled
                ? 'bg-white/20 text-white'
                : 'bg-slate-900/10 text-slate-700'
            }`}
          >
            {pullCount}
          </span>
        )}
      </button>

      {rememberedPref && (
        <button
          type="button"
          data-testid="reset-transfer-pref"
          onClick={onResetPref}
          title="Reset remembered transfer mode for this session"
          className="mt-1 px-2 py-1 rounded-md bg-slate-900/[0.05] hover:bg-slate-900/[0.09] border border-slate-900/10 text-[10px] font-medium text-slate-700 flex items-center gap-1 transition-[transform,background-color] duration-150 active:scale-[0.97] cursor-pointer"
        >
          <span>{rememberedPref.mode === 'zip' ? 'ZIP' : 'Single'}</span>
          <RotateCcw className="w-2.5 h-2.5" strokeWidth={2} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
