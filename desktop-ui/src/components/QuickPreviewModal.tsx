import { useEffect, useState } from 'react';
import { Film, X } from 'lucide-react';
import api from '../api/client';
import { FsItem, PaneSide } from '../types';
import { formatFileSize, getFileExtensionTag, isVideoFile } from '../utils/helpers';

interface QuickPreviewModalProps {
  side: PaneSide;
  item: FsItem;
  transportMode?: 'lan' | 'webrtc';
  onClose: () => void;
}

export default function QuickPreviewModal({
  side,
  item,
  transportMode = 'lan',
  onClose,
}: QuickPreviewModalProps) {
  const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const useRemoteWebRtc = side === 'remote' && transportMode === 'webrtc';
  const [src, setSrc] = useState<string>(() =>
    useRemoteWebRtc ? '' : api.getPreviewUrl(side, item.path)
  );

  const isVideo = isVideoFile(item.name);
  const tag = getFileExtensionTag(item.name);

  useEffect(() => {
    if (!useRemoteWebRtc) {
      setSrc(api.getPreviewUrl(side, item.path));
      setFailed(false);
      return;
    }
    let cancelled = false;
    let objectUrl = '';
    setFailed(false);
    setSrc('');
    api
      .fetchRemotePreviewBlobUrl(item.path)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [side, item.path, useRemoteWebRtc]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [onClose]);

  return (
    <div
      data-testid="quick-preview-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${item.name}`}
      onClick={onClose}
      className="lightbox-backdrop fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-md flex items-center justify-center p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="lightbox-panel w-full max-w-4xl max-h-[85vh] bg-white/95 backdrop-blur-xl border border-white/50 rounded-xl shadow-[0_24px_64px_rgba(15,23,42,0.34)] flex flex-col overflow-hidden"
      >
        <div className="px-4 py-2.5 border-b border-slate-900/10 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-1.5 py-[1px] rounded text-[10px] font-semibold tracking-wide bg-slate-900/[0.07] text-slate-700 shrink-0">
              {tag}
            </span>
            <h3 className="text-[13px] font-semibold text-slate-900 truncate">
              {item.name}
            </h3>
            <span className="text-xs text-slate-600 tabular-nums shrink-0">
              {formatFileSize(item.size || 0)}
            </span>
            {dimensions && dimensions.w > 0 && dimensions.h > 0 && (
              <span className="text-xs text-slate-500 tabular-nums shrink-0">
                {dimensions.w} × {dimensions.h}
              </span>
            )}
          </div>

          <button
            type="button"
            data-testid="close-preview-button"
            onClick={onClose}
            aria-label="Close preview"
            className="win-close-btn h-7 w-7 rounded-md flex items-center justify-center text-slate-600 hover:bg-slate-900/[0.08] hover:text-slate-900 transition-[transform,background-color,color] duration-150 active:scale-[0.97] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4 icon-motion win-close-icon" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 min-h-[260px] flex items-center justify-center p-4 bg-slate-900/[0.04] overflow-auto">
          {failed ? (
            <div className="flex flex-col items-center justify-center text-slate-600 gap-2 py-12">
              <Film className="w-8 h-8 text-slate-500" strokeWidth={1.5} aria-hidden="true" />
              <p className="text-xs font-medium">Preview unavailable for this file.</p>
            </div>
          ) : !src ? (
            <div className="text-xs text-slate-600 py-12">Loading preview…</div>
          ) : isVideo ? (
            <video
              src={src}
              controls
              autoPlay
              onLoadedMetadata={(e) => {
                const video = e.currentTarget;
                setDimensions({ w: video.videoWidth, h: video.videoHeight });
              }}
              onError={() => setFailed(true)}
              className="max-w-full max-h-[68vh] rounded-lg shadow-sm bg-slate-950"
            />
          ) : (
            <img
              src={src}
              alt={item.name}
              onLoad={(e) => {
                const img = e.currentTarget;
                setDimensions({ w: img.naturalWidth, h: img.naturalHeight });
              }}
              onError={() => setFailed(true)}
              className="max-w-full max-h-[68vh] rounded-lg object-contain shadow-sm ring-1 ring-slate-900/10 bg-white"
            />
          )}
        </div>
      </div>
    </div>
  );
}
