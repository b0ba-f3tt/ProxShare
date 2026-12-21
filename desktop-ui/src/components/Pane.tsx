import { useState, useEffect, useRef, useCallback, FormEvent, DragEvent } from 'react';
import {
  ArrowUp,
  File,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileText,
  Film,
  Folder as FolderIcon,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Home,
  LayoutGrid,
  LayoutList,
  Laptop,
  Monitor,
  Music,
  Pencil,
  Play,
  Search,
  Trash2,
} from 'lucide-react';
import api from '../api/client';
import { DeviceType, FsItem, FsRoot, PaneSide } from '../types';
import {
  FileCategory,
  formatDate,
  formatFileSize,
  getFileCategory,
  getFileExtensionTag,
  getParentPath,
  isPreviewableMedia,
  splitBreadcrumbSegments,
} from '../utils/helpers';

export interface DragTransferPayload {
  source: PaneSide;
  items: FsItem[];
}

interface PaneProps {
  side: PaneSide;
  title: string;
  deviceType?: DeviceType;
  transportMode?: 'lan' | 'webrtc';
  initialPath?: string;
  isActive: boolean;
  refreshTrigger: number;
  selectAllSignal: number;
  deleteSignal: number;
  upSignal: number;
  dragPayload: DragTransferPayload | null;
  selectedItems: FsItem[];
  onActivate: () => void;
  onSelectionChange: (items: FsItem[]) => void;
  onCurrentPathChange: (path: string) => void;
  onDragStartFiles: (payload: DragTransferPayload) => void;
  onDragEndFiles: () => void;
  onDropFiles: (payload: DragTransferPayload) => void;
  onPreviewItem: (side: PaneSide, item: FsItem) => void;
  onError: (message: string) => void;
}

const CATEGORY_STYLE: Record<
  Exclude<FileCategory, 'image' | 'svg' | 'video'>,
  { bg: string; icon: string; badge: string; ring: string; Icon: typeof File }
> = {
  pdf: {
    bg: 'bg-red-50/90',
    icon: 'text-red-700',
    badge: 'bg-red-100/90 text-red-800',
    ring: 'ring-red-200/80',
    Icon: FileText,
  },
  audio: {
    bg: 'bg-amber-50/90',
    icon: 'text-amber-800',
    badge: 'bg-amber-100/90 text-amber-900',
    ring: 'ring-amber-200/80',
    Icon: Music,
  },
  archive: {
    bg: 'bg-slate-100/95',
    icon: 'text-slate-700',
    badge: 'bg-slate-200/90 text-slate-800',
    ring: 'ring-slate-300/80',
    Icon: FileArchive,
  },
  document: {
    bg: 'bg-blue-50/90',
    icon: 'text-blue-700',
    badge: 'bg-blue-100/90 text-blue-800',
    ring: 'ring-blue-200/80',
    Icon: FileText,
  },
  spreadsheet: {
    bg: 'bg-emerald-50/90',
    icon: 'text-emerald-700',
    badge: 'bg-emerald-100/90 text-emerald-800',
    ring: 'ring-emerald-200/80',
    Icon: FileSpreadsheet,
  },
  code: {
    bg: 'bg-sky-50/90',
    icon: 'text-sky-800',
    badge: 'bg-sky-100/90 text-sky-900',
    ring: 'ring-sky-200/80',
    Icon: FileCode,
  },
  other: {
    bg: 'bg-slate-900/[0.04]',
    icon: 'text-slate-600',
    badge: 'bg-slate-900/[0.08] text-slate-700',
    ring: 'ring-slate-900/10',
    Icon: File,
  },
};

function useThumbnailSrc(
  side: PaneSide,
  path: string,
  transportMode: 'lan' | 'webrtc',
  category: FileCategory,
  size: 'sm' | 'lg'
): { src: string; failed: boolean } {
  const shouldFetch =
    side === 'remote' &&
    transportMode === 'webrtc' &&
    (category === 'image' || category === 'svg' || category === 'video');
  const maxSize = size === 'lg' ? 320 : 96;
  const mode = category === 'svg' ? 'contain' : 'cover';
  const aspect = size === 'lg' ? 'wide' : 'square';

  const [state, setState] = useState<{ src: string; failed: boolean }>(() => ({
    src: shouldFetch ? '' : api.getThumbnailUrl(side, path, { maxSize, mode, aspect }),
    failed: false,
  }));

  useEffect(() => {
    if (!shouldFetch) {
      setState({
        src: api.getThumbnailUrl(side, path, { maxSize, mode, aspect }),
        failed: false,
      });
      return;
    }
    let cancelled = false;
    let objectUrl = '';
    setState({ src: '', failed: false });
    api
      .fetchRemoteThumbnailBlobUrl(path, { maxSize, mode, aspect })
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setState({ src: url, failed: false });
      })
      .catch(() => {
        if (!cancelled) {
          setState({ src: '', failed: true });
        }
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [shouldFetch, side, path, maxSize, mode, aspect]);

  return state;
}

function ItemMedia({
  side,
  item,
  size,
  transportMode = 'lan',
  onPreview,
}: {
  side: PaneSide;
  item: FsItem;
  size: 'sm' | 'lg';
  transportMode?: 'lan' | 'webrtc';
  onPreview?: () => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const category = item.type === 'folder' ? 'other' : getFileCategory(item.name);
  const remoteThumb = useThumbnailSrc(side, item.path, transportMode, category, size);

  if (item.type === 'folder') {
    if (size === 'lg') {
      return (
        <div className="w-full aspect-[16/10] rounded-md bg-blue-600/[0.07] ring-1 ring-inset ring-blue-600/15 flex items-center justify-center text-blue-700">
          <FolderIcon className="w-9 h-9" strokeWidth={1.6} aria-hidden="true" />
        </div>
      );
    }
    return (
      <div className="w-8 h-8 rounded-md bg-blue-600/10 ring-1 ring-inset ring-blue-600/15 text-blue-700 flex items-center justify-center shrink-0">
        <FolderIcon className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
      </div>
    );
  }

  const tag = getFileExtensionTag(item.name);
  const failedNow = imgFailed || remoteThumb.failed;

  if (category === 'image' || category === 'svg') {
    const thumbUrl = remoteThumb.src;

    const mediaNode = failedNow ? (
      <div
        className={`flex flex-col items-center justify-center gap-1 bg-slate-900/[0.05] ring-1 ring-inset ring-slate-900/10 rounded-md text-slate-600 ${
          size === 'lg' ? 'w-full aspect-[16/10]' : 'w-8 h-8 shrink-0'
        }`}
      >
        <File className={size === 'lg' ? 'w-6 h-6' : 'w-4 h-4'} strokeWidth={1.75} aria-hidden="true" />
        {size === 'lg' && (
          <span className="text-[10px] font-semibold tracking-wide px-1.5 py-[1px] rounded bg-slate-900/[0.08]">
            {tag}
          </span>
        )}
      </div>
    ) : (
      <div
        className={`relative overflow-hidden rounded-md ring-1 ring-inset ring-slate-900/10 ${
          category === 'svg' ? 'bg-white' : 'bg-slate-100/90'
        } ${size === 'lg' ? 'w-full aspect-[16/10]' : 'w-8 h-8 shrink-0'}`}
      >
        {thumbUrl && (
          <img
            src={thumbUrl}
            alt={item.name}
            width={size === 'lg' ? 240 : 32}
            height={size === 'lg' ? 150 : 32}
            loading="lazy"
            onLoad={() => setLoaded(true)}
            onError={() => setImgFailed(true)}
            className={`w-full h-full ${category === 'svg' ? 'object-contain p-1.5' : 'object-cover'} ${
              loaded ? 'media-fade-in opacity-100' : 'opacity-0'
            }`}
          />
        )}
      </div>
    );

    if (onPreview && !failedNow) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPreview();
          }}
          title={`Preview ${item.name}`}
          aria-label={`Preview ${item.name}`}
          className={`${size === 'lg' ? 'w-full block' : 'shrink-0 block'} rounded-md cursor-zoom-in focus-visible:outline-2 focus-visible:outline-blue-600 transition-transform duration-150 active:scale-[0.98]`}
        >
          {mediaNode}
        </button>
      );
    }
    return mediaNode;
  }

  if (category === 'video') {
    const thumbUrl = remoteThumb.src;

    const videoNode = (
      <div
        className={`relative overflow-hidden rounded-md bg-slate-900 ring-1 ring-inset ring-slate-900/20 flex items-center justify-center ${
          size === 'lg' ? 'w-full aspect-[16/10]' : 'w-8 h-8 shrink-0'
        }`}
      >
        {!failedNow && thumbUrl ? (
          <img
            src={thumbUrl}
            alt={item.name}
            width={size === 'lg' ? 240 : 32}
            height={size === 'lg' ? 150 : 32}
            loading="lazy"
            onLoad={() => setLoaded(true)}
            onError={() => setImgFailed(true)}
            className={`w-full h-full object-cover ${loaded ? 'media-fade-in opacity-100' : 'opacity-0'}`}
          />
        ) : (
          <Film
            className={size === 'lg' ? 'w-7 h-7 text-slate-400' : 'w-3.5 h-3.5 text-slate-400'}
            strokeWidth={1.6}
            aria-hidden="true"
          />
        )}
        <span
          className={`absolute flex items-center justify-center rounded-full bg-slate-950/65 text-white backdrop-blur-sm ring-1 ring-white/25 ${
            size === 'lg' ? 'w-8 h-8' : 'w-4 h-4 bottom-0.5 right-0.5'
          }`}
        >
          <Play
            className={size === 'lg' ? 'w-3.5 h-3.5 fill-white ml-0.5' : 'w-2 h-2 fill-white ml-[1px]'}
            strokeWidth={2}
            aria-hidden="true"
          />
        </span>
        {size === 'lg' && (
          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-[1px] rounded text-[9.5px] font-semibold tracking-wide bg-slate-950/70 text-white/95 backdrop-blur-sm">
            {tag}
          </span>
        )}
      </div>
    );

    if (onPreview) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPreview();
          }}
          title={`Preview ${item.name}`}
          aria-label={`Preview ${item.name}`}
          className={`${size === 'lg' ? 'w-full block' : 'shrink-0 block'} rounded-md cursor-zoom-in focus-visible:outline-2 focus-visible:outline-blue-600 transition-transform duration-150 active:scale-[0.98]`}
        >
          {videoNode}
        </button>
      );
    }
    return videoNode;
  }

  const style = CATEGORY_STYLE[category];
  const CatIcon = style.Icon;
  if (size === 'lg') {
    return (
      <div
        className={`w-full aspect-[16/10] rounded-md ${style.bg} ring-1 ring-inset ${style.ring} flex flex-col items-center justify-center gap-1.5`}
      >
        <CatIcon className={`w-7 h-7 ${style.icon}`} strokeWidth={1.65} aria-hidden="true" />
        <span className={`px-1.5 py-[1px] rounded text-[10px] font-semibold tracking-wide ${style.badge}`}>
          {tag}
        </span>
      </div>
    );
  }
  return (
    <div
      className={`w-8 h-8 rounded-md ${style.bg} ring-1 ring-inset ${style.ring} ${style.icon} flex items-center justify-center shrink-0`}
    >
      <CatIcon className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
    </div>
  );
}

export default function Pane({
  side,
  title,
  deviceType = 'desktop',
  transportMode = 'lan',
  initialPath = '',
  isActive,
  refreshTrigger,
  selectAllSignal,
  deleteSignal,
  upSignal,
  dragPayload,
  selectedItems,
  onActivate,
  onSelectionChange,
  onCurrentPathChange,
  onDragStartFiles,
  onDragEndFiles,
  onDropFiles,
  onPreviewItem,
  onError,
}: PaneProps) {
  const [roots, setRoots] = useState<FsRoot[]>([]);
  const [currentPath, setCurrentPath] = useState('');
  const [contents, setContents] = useState<FsItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [showRename, setShowRename] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const currentPathRef = useRef('');
  const selectedItemsRef = useRef<FsItem[]>(selectedItems);
  const filteredContentsRef = useRef<FsItem[]>([]);
  const onSelectionChangeRef = useRef(onSelectionChange);
  const onCurrentPathChangeRef = useRef(onCurrentPathChange);
  const onErrorRef = useRef(onError);
  const requestSeqRef = useRef(0);
  const lastSelectSignalRef = useRef(selectAllSignal);
  const lastDeleteSignalRef = useRef(deleteSignal);
  const lastUpSignalRef = useRef(upSignal);
  const newFolderInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const initializedRef = useRef(false);

  selectedItemsRef.current = selectedItems;
  onSelectionChangeRef.current = onSelectionChange;
  onCurrentPathChangeRef.current = onCurrentPathChange;
  onErrorRef.current = onError;

  const selectedPaths = new Set(selectedItems.map((item) => item.path));
  const PaneIcon =
    side === 'local'
      ? deviceType === 'laptop'
        ? Laptop
        : HardDrive
      : deviceType === 'laptop'
        ? Laptop
        : Monitor;

  useEffect(() => {
    if (showNewFolder) {
      const id = window.requestAnimationFrame(() => newFolderInputRef.current?.focus());
      return () => window.cancelAnimationFrame(id);
    }
  }, [showNewFolder]);

  useEffect(() => {
    if (showRename) {
      const id = window.requestAnimationFrame(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      });
      return () => window.cancelAnimationFrame(id);
    }
  }, [showRename]);

  const syncAfterReload = useCallback((items: FsItem[]) => {
    const valid = new Set(items.map((item) => item.path));
    const pruned = selectedItemsRef.current.filter((item) => valid.has(item.path));
    if (pruned.length !== selectedItemsRef.current.length) {
      onSelectionChangeRef.current(pruned);
    }
  }, []);

  const navigateTo = useCallback(
    async (targetPath: string, clearSelection = true) => {
      const seq = ++requestSeqRef.current;
      setLoading(true);
      try {
        const listing = await api.listDir(side, targetPath);
        if (seq !== requestSeqRef.current) return;
        currentPathRef.current = listing.path;
        setCurrentPath(listing.path);
        setContents(listing.items);
        if (clearSelection) {
          onSelectionChangeRef.current([]);
        } else {
          syncAfterReload(listing.items);
        }
        onCurrentPathChangeRef.current(listing.path);
        onErrorRef.current('');
      } catch (err) {
        if (seq === requestSeqRef.current) {
          onErrorRef.current(err instanceof Error ? err.message : 'Failed to open directory');
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [side, syncAfterReload]
  );

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      try {
        const availableRoots = await api.getRoots(side);
        if (cancelled) return;
        setRoots(availableRoots);
        const preferred =
          initialPath ||
          availableRoots.find((r) => r.kind === 'receive')?.path ||
          availableRoots.find((r) => r.kind === 'home')?.path ||
          availableRoots[0]?.path ||
          '';
        if (!initializedRef.current) {
          initializedRef.current = true;
          await navigateTo(preferred, true);
        } else if (currentPathRef.current) {
          await navigateTo(currentPathRef.current, false);
        } else {
          await navigateTo(preferred, true);
        }
      } catch (err) {
        if (!cancelled) {
          onErrorRef.current(err instanceof Error ? err.message : 'Failed to load locations');
          setLoading(false);
        }
      }
    };

    bootstrap();
    return () => {
      cancelled = true;
    };
  }, [side, initialPath, refreshTrigger, navigateTo]);

  const handleCreateFolder = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed || !currentPath) return;
    setBusy(true);
    try {
      await api.createFolder(side, currentPath, trimmed);
      setNewFolderName('');
      setShowNewFolder(false);
      await navigateTo(currentPath, false);
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : 'Failed to create folder');
    } finally {
      setBusy(false);
    }
  };

  const handleRenameSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (selectedItems.length !== 1) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await api.renameItem(side, selectedItems[0].path, trimmed);
      setShowRename(false);
      setRenameDraft('');
      await navigateTo(currentPath, true);
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : 'Failed to rename item');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteItems = useCallback(
    async (itemsToDelete: FsItem[]) => {
      if (itemsToDelete.length === 0) return;
      setBusy(true);
      try {
        for (const item of itemsToDelete) {
          await api.deleteItem(side, item.path);
        }
        onSelectionChangeRef.current([]);
        await navigateTo(currentPathRef.current, true);
      } catch (err) {
        onErrorRef.current(err instanceof Error ? err.message : 'Failed to delete item');
      } finally {
        setBusy(false);
      }
    },
    [side, navigateTo]
  );

  useEffect(() => {
    if (selectAllSignal !== lastSelectSignalRef.current) {
      lastSelectSignalRef.current = selectAllSignal;
      if (filteredContentsRef.current.length > 0) {
        onSelectionChangeRef.current(filteredContentsRef.current);
      }
    }
  }, [selectAllSignal]);

  useEffect(() => {
    if (deleteSignal !== lastDeleteSignalRef.current) {
      lastDeleteSignalRef.current = deleteSignal;
      if (selectedItemsRef.current.length > 0) {
        handleDeleteItems(selectedItemsRef.current);
      }
    }
  }, [deleteSignal, handleDeleteItems]);

  useEffect(() => {
    if (upSignal !== lastUpSignalRef.current) {
      lastUpSignalRef.current = upSignal;
      const parent = getParentPath(currentPathRef.current);
      if (parent) {
        navigateTo(parent, true);
      }
    }
  }, [upSignal, navigateTo]);

  const toggleSelection = (item: FsItem) => {
    if (selectedPaths.has(item.path)) {
      onSelectionChange(selectedItems.filter((i) => i.path !== item.path));
    } else {
      onSelectionChange([...selectedItems, item]);
    }
  };

  const filteredContents = contents.filter((item) =>
    item.name.toLowerCase().includes(searchQuery.toLowerCase())
  );
  filteredContentsRef.current = filteredContents;

  const allFilteredSelected =
    filteredContents.length > 0 &&
    filteredContents.every((item) => selectedPaths.has(item.path));

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      const ids = new Set(filteredContents.map((i) => i.path));
      onSelectionChange(selectedItems.filter((item) => !ids.has(item.path)));
    } else {
      const merged = new Map(selectedItems.map((item) => [item.path, item]));
      for (const item of filteredContents) {
        merged.set(item.path, item);
      }
      onSelectionChange(Array.from(merged.values()));
    }
  };

  const canAcceptDrop =
    dragPayload !== null &&
    dragPayload.source !== side &&
    dragPayload.items.length > 0;

  const handleItemDragStart = (e: DragEvent, item: FsItem) => {
    const draggingSelected = selectedItems.some((i) => i.path === item.path);
    const itemsToDrag = draggingSelected ? selectedItems : [item];
    if (!draggingSelected) {
      onSelectionChange([item]);
    }
    const payload: DragTransferPayload = {
      source: side,
      items: itemsToDrag,
    };
    e.dataTransfer.setData('application/x-proxshare-transfer', JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'copy';
    onDragStartFiles(payload);
  };

  const handlePaneDragOver = (e: DragEvent) => {
    if (!canAcceptDrop) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragOver) setIsDragOver(true);
  };

  const handlePaneDragLeave = (e: DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDragOver(false);
    }
  };

  const handlePaneDrop = (e: DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (!canAcceptDrop) return;
    const raw = e.dataTransfer.getData('application/x-proxshare-transfer');
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as DragTransferPayload;
        if (parsed && parsed.source !== side && parsed.items?.length > 0) {
          onDropFiles(parsed);
          return;
        }
      } catch {
        onDropFiles(dragPayload);
        return;
      }
    }
    onDropFiles(dragPayload);
  };

  const breadcrumbs = splitBreadcrumbSegments(currentPath);
  const parentPath = getParentPath(currentPath);
  const upEnabled = Boolean(parentPath) && !loading && !busy;
  const newFolderEnabled = Boolean(currentPath) && !busy;
  const deleteEnabled = selectedItems.length > 0 && !busy;
  const renameEnabled = selectedItems.length === 1 && !busy;

  return (
    <section
      data-testid={`pane-${side}`}
      onPointerDownCapture={onActivate}
      onDragOver={handlePaneDragOver}
      onDragLeave={handlePaneDragLeave}
      onDrop={handlePaneDrop}
      className={`flex flex-col h-full min-h-0 bg-white/[0.72] backdrop-blur-md rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden transition-[border-color,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] border ${
        isDragOver
          ? side === 'remote'
            ? 'border-blue-600/50 ring-2 ring-inset ring-blue-600/25 bg-blue-50/40'
            : 'border-slate-900/30 ring-2 ring-inset ring-slate-900/15 bg-slate-100/50'
          : isActive
            ? 'border-slate-900/15'
            : 'border-slate-900/10'
      }`}
    >
      <div className="px-3 py-2 border-b border-slate-900/10 shrink-0 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <PaneIcon className="w-4 h-4 text-slate-600 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="text-[13px] font-semibold text-slate-900 truncate">
              {title}
            </span>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-900/[0.06] text-slate-700 tabular-nums shrink-0">
              {contents.length}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="w-36 relative">
              <Search
                className="w-3.5 h-3.5 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <input
                type="text"
                aria-label={`Filter ${title}`}
                placeholder="Filter…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-7 bg-white/85 border border-slate-900/[0.12] rounded-md pl-7 pr-2 text-xs text-slate-900 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </div>

            <div
              role="group"
              aria-label="View mode"
              className="relative inline-grid grid-cols-2 items-center bg-slate-900/[0.06] border border-slate-900/10 rounded-lg p-0.5 shrink-0"
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-6 rounded-md bg-white shadow-sm ring-1 ring-slate-900/5 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  viewMode === 'grid' ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
              <button
                type="button"
                title="List view"
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode('list')}
                className={`relative z-10 h-6 w-6 rounded-md flex items-center justify-center transition-[color,transform] duration-150 active:scale-[0.97] cursor-pointer ${
                  viewMode === 'list' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button
                type="button"
                title="Grid view"
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
                onClick={() => setViewMode('grid')}
                className={`relative z-10 h-6 w-6 rounded-md flex items-center justify-center transition-[color,transform] duration-150 active:scale-[0.97] cursor-pointer ${
                  viewMode === 'grid' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {roots.length > 0 && (
          <div className="flex items-center gap-1 overflow-x-auto">
            {roots.map((root) => {
              const activeRoot = currentPath.toLowerCase() === root.path.toLowerCase();
              const RootIcon = root.kind === 'home' ? Home : root.kind === 'drive' ? HardDrive : FolderIcon;
              return (
                <button
                  key={root.path}
                  type="button"
                  title={root.path}
                  onClick={() => navigateTo(root.path, true)}
                  className={`h-6 px-2 rounded text-[11px] font-medium border flex items-center gap-1 shrink-0 transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.97] cursor-pointer ${
                    activeRoot
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white/75 text-slate-700 border-slate-900/10 hover:bg-slate-900/[0.05]'
                  }`}
                >
                  <RootIcon className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>{root.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {currentPath && (
          <div
            data-testid={`path-strip-${side}`}
            className="px-2.5 py-1 rounded-md bg-slate-900/[0.04] border border-slate-900/[0.08] font-mono text-[11px] text-slate-600 flex items-center overflow-x-auto whitespace-nowrap"
            title={currentPath}
          >
            {breadcrumbs.map((seg, idx) => (
              <span key={seg.path} className="inline-flex items-center">
                {idx > 0 && <span className="text-slate-400 mx-0.5">\</span>}
                <button
                  type="button"
                  onClick={() => navigateTo(seg.path, true)}
                  className={`rounded px-0.5 transition-colors duration-150 cursor-pointer ${
                    idx === breadcrumbs.length - 1
                      ? 'font-medium text-slate-900'
                      : 'text-slate-600 hover:text-slate-900 hover:underline underline-offset-2'
                  }`}
                >
                  {seg.label}
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1.5 flex-nowrap overflow-x-auto">
          <button
            type="button"
            onClick={() => parentPath && navigateTo(parentPath, true)}
            disabled={!upEnabled}
            className={`h-7 px-2 text-xs font-medium border border-slate-900/[0.12] bg-white/85 rounded-md text-slate-800 hover:bg-slate-900/[0.05] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 shrink-0 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 disabled:active:scale-100 cursor-pointer ${
              upEnabled ? 'up-btn-enabled' : ''
            }`}
          >
            <ArrowUp className="w-3.5 h-3.5 icon-motion up-icon" strokeWidth={1.75} aria-hidden="true" />
            <span>Up</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowRename(false);
              setShowNewFolder((prev) => !prev);
            }}
            disabled={!newFolderEnabled}
            aria-expanded={showNewFolder}
            className={`h-7 px-2 text-xs font-medium border rounded-md flex items-center gap-1 shrink-0 transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100 cursor-pointer ${
              showNewFolder
                ? 'border-blue-600/25 bg-blue-600/10 text-blue-700'
                : 'border-slate-900/[0.12] bg-white/85 text-slate-800 hover:bg-slate-900/[0.05]'
            } ${newFolderEnabled ? 'folder-btn-enabled' : ''}`}
          >
            <FolderPlus className="w-3.5 h-3.5 icon-motion folder-icon" strokeWidth={1.75} aria-hidden="true" />
            <span>New Folder</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (!renameEnabled) return;
              setShowNewFolder(false);
              setRenameDraft(selectedItems[0].name);
              setShowRename((prev) => !prev);
            }}
            disabled={!renameEnabled}
            className="h-7 px-2 text-xs font-medium border border-slate-900/[0.12] bg-white/85 rounded-md text-slate-800 hover:bg-slate-900/[0.05] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 shrink-0 transition-[transform,background-color] duration-150 active:scale-[0.97] cursor-pointer"
          >
            <Pencil className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
            <span>Rename</span>
          </button>

          <button
            type="button"
            onClick={() => handleDeleteItems(selectedItems)}
            disabled={!deleteEnabled}
            className={`h-7 px-2 text-xs font-medium border rounded-md flex items-center gap-1 shrink-0 transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100 ${
              deleteEnabled
                ? 'delete-btn-enabled border-red-200 bg-red-50/90 text-red-700 hover:bg-red-100/90'
                : 'border-slate-900/[0.12] bg-white/85 text-slate-600'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5 icon-motion delete-icon" strokeWidth={1.75} aria-hidden="true" />
            <span>
              Delete{selectedItems.length > 0 ? ` (${selectedItems.length})` : ''}
            </span>
          </button>

          {filteredContents.length > 0 && (
            <button
              type="button"
              onClick={toggleSelectAll}
              className="h-7 px-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-900/[0.05] rounded-md ml-auto shrink-0 transition-[transform,background-color,color] duration-150 active:scale-[0.97] cursor-pointer"
            >
              {allFilteredSelected ? 'Deselect All' : 'Select All'}
            </button>
          )}
        </div>

        <div className="new-folder-shell" data-open={showNewFolder} aria-hidden={!showNewFolder}>
          <div className="overflow-hidden min-h-0">
            <form onSubmit={handleCreateFolder} className="flex items-center gap-1.5 pt-1">
              <input
                ref={newFolderInputRef}
                type="text"
                aria-label="New folder name"
                placeholder="Folder name…"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                className="flex-1 h-7 bg-white border border-slate-900/15 rounded-md px-2.5 text-xs text-slate-900 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
              <button
                type="submit"
                disabled={!newFolderName.trim() || busy}
                className="h-7 px-3 text-xs font-medium bg-[#1D4ED8] text-white rounded-md hover:bg-blue-800 disabled:opacity-40 cursor-pointer transition-[transform,background-color] duration-150 active:scale-[0.97]"
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowNewFolder(false);
                  setNewFolderName('');
                }}
                className="h-7 px-2.5 text-xs border border-slate-900/[0.12] bg-white/85 rounded-md text-slate-700 hover:bg-slate-900/[0.05] cursor-pointer"
              >
                Cancel
              </button>
            </form>
          </div>
        </div>

        <div className="new-folder-shell" data-open={showRename} aria-hidden={!showRename}>
          <div className="overflow-hidden min-h-0">
            <form onSubmit={handleRenameSubmit} className="flex items-center gap-1.5 pt-1">
              <input
                ref={renameInputRef}
                type="text"
                aria-label="Rename item"
                placeholder="New name…"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                className="flex-1 h-7 bg-white border border-slate-900/15 rounded-md px-2.5 text-xs text-slate-900 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
              <button
                type="submit"
                disabled={!renameDraft.trim() || busy}
                className="h-7 px-3 text-xs font-medium bg-[#1D4ED8] text-white rounded-md hover:bg-blue-800 disabled:opacity-40 cursor-pointer transition-[transform,background-color] duration-150 active:scale-[0.97]"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowRename(false);
                  setRenameDraft('');
                }}
                className="h-7 px-2.5 text-xs border border-slate-900/[0.12] bg-white/85 rounded-md text-slate-700 hover:bg-slate-900/[0.05] cursor-pointer"
              >
                Cancel
              </button>
            </form>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {loading && contents.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-600">
            Loading contents…
          </div>
        ) : filteredContents.length === 0 ? (
          <div className="h-full flex items-center justify-center p-6 text-center">
            <div className="flex flex-col items-center">
              <div className="w-10 h-10 rounded-full bg-slate-900/[0.04] border border-slate-900/10 flex items-center justify-center text-slate-500 mb-2.5">
                <FolderOpen className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              </div>
              <p className="text-xs font-medium text-slate-800">
                {searchQuery ? 'No matching items' : 'This folder is empty'}
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5">
                {searchQuery
                  ? 'Clear the filter to see all files.'
                  : 'Create a folder or drag files here.'}
              </p>
            </div>
          </div>
        ) : viewMode === 'list' ? (
          <div key="list" className="view-switch-enter divide-y divide-slate-900/[0.06]">
            {filteredContents.map((item) => {
              const isSelected = selectedPaths.has(item.path);
              return (
                <div
                  key={item.path}
                  data-testid={`item-${item.name}`}
                  draggable
                  onDragStart={(e) => handleItemDragStart(e, item)}
                  onDragEnd={onDragEndFiles}
                  onClick={() => toggleSelection(item)}
                  onDoubleClick={() => {
                    if (item.type === 'folder') navigateTo(item.path, true);
                  }}
                  className={`group h-11 px-3 flex items-center gap-2.5 select-none cursor-pointer transition-colors duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                    isSelected
                      ? 'bg-blue-600/[0.08] ring-1 ring-inset ring-blue-600/25'
                      : 'hover:bg-slate-900/[0.04]'
                  }`}
                >
                  <input
                    type="checkbox"
                    aria-label={`Select ${item.name}`}
                    checked={isSelected}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleSelection(item)}
                    className="checkbox-control w-3.5 h-3.5 accent-[#1D4ED8] rounded border-slate-300 shrink-0 cursor-pointer"
                  />

                  <ItemMedia
                    side={side}
                    item={item}
                    size="sm"
                    transportMode={transportMode}
                    onPreview={
                      item.type === 'file' && isPreviewableMedia(item.name)
                        ? () => onPreviewItem(side, item)
                        : undefined
                    }
                  />

                  <span className="text-[13px] font-medium text-slate-900 truncate flex-1 min-w-0">
                    {item.name}
                  </span>

                  <span className="w-16 text-right text-xs text-slate-600 tabular-nums shrink-0">
                    {item.type === 'folder' ? 'Folder' : formatFileSize(item.size || 0)}
                  </span>

                  <span className="w-20 text-right text-xs text-slate-600 tabular-nums shrink-0">
                    {formatDate(item.modifiedAt || Date.now())}
                  </span>

                  <button
                    type="button"
                    title={`Delete ${item.name}`}
                    aria-label={`Delete ${item.name}`}
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteItems([item]);
                    }}
                    className="w-7 h-7 rounded flex items-center justify-center text-slate-500 hover:text-red-700 hover:bg-red-50 opacity-0 translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 focus-visible:opacity-100 focus-visible:translate-x-0 transition-[opacity,transform,background-color,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] disabled:opacity-30 shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div key="grid" className="view-switch-enter p-3 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {filteredContents.map((item) => {
              const isSelected = selectedPaths.has(item.path);
              return (
                <div
                  key={item.path}
                  data-testid={`item-${item.name}`}
                  draggable
                  onDragStart={(e) => handleItemDragStart(e, item)}
                  onDragEnd={onDragEndFiles}
                  onClick={() => toggleSelection(item)}
                  onDoubleClick={() => {
                    if (item.type === 'folder') navigateTo(item.path, true);
                  }}
                  className={`group rounded-lg border p-1.5 flex flex-col gap-1.5 select-none cursor-pointer transition-[background-color,border-color,box-shadow] duration-150 ${
                    isSelected
                      ? 'bg-blue-600/[0.08] border-blue-600/35 ring-1 ring-inset ring-blue-600/20'
                      : 'bg-white/80 border-slate-900/10 hover:bg-white hover:shadow-[0_2px_8px_rgba(15,23,42,0.06)]'
                  }`}
                >
                  <div className="relative">
                    <ItemMedia
                      side={side}
                      item={item}
                      size="lg"
                      transportMode={transportMode}
                      onPreview={
                        item.type === 'file' && isPreviewableMedia(item.name)
                          ? () => onPreviewItem(side, item)
                          : undefined
                      }
                    />
                    <div
                      className={`absolute top-1.5 left-1.5 p-0.5 rounded bg-white/85 backdrop-blur-sm shadow-sm transition-opacity duration-150 ${
                        isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                      }`}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select ${item.name}`}
                        checked={isSelected}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleSelection(item)}
                        className="checkbox-control w-3.5 h-3.5 accent-[#1D4ED8] rounded border-slate-300 cursor-pointer block"
                      />
                    </div>
                    <button
                      type="button"
                      title={`Delete ${item.name}`}
                      aria-label={`Delete ${item.name}`}
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteItems([item]);
                      }}
                      className="absolute top-1.5 right-1.5 w-6 h-6 rounded bg-white/90 backdrop-blur-sm shadow-sm flex items-center justify-center text-slate-600 hover:text-red-700 hover:bg-red-50 opacity-0 translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 focus-visible:opacity-100 focus-visible:translate-x-0 transition-[opacity,transform,background-color,color] duration-150 active:scale-[0.97] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </div>

                  <div className="min-w-0 px-0.5 pb-0.5">
                    <div className="text-xs font-medium text-slate-900 truncate">
                      {item.name}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-600 tabular-nums mt-0.5">
                      <span>
                        {item.type === 'folder' ? 'Folder' : formatFileSize(item.size || 0)}
                      </span>
                      <span>{formatDate(item.modifiedAt || Date.now())}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
