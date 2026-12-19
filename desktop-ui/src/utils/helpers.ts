const IMAGE_EXTENSIONS = new Set(['.bmp', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico']);
const SVG_EXTENSIONS = new Set(['.svg']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mkv', '.mov', '.webm', '.avi']);
const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac']);
const ARCHIVE_EXTENSIONS = new Set(['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2']);
const DOC_EXTENSIONS = new Set(['.doc', '.docx', '.rtf', '.txt', '.md', '.odt']);
const SHEET_EXTENSIONS = new Set(['.xls', '.xlsx', '.csv', '.ods']);
const CODE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.py', '.json', '.html', '.css', '.sql', '.rs', '.go', '.java', '.c', '.cpp', '.h', '.yaml', '.yml', '.toml', '.xml', '.sh', '.ps1',
]);

export type FileCategory =
  | 'image'
  | 'svg'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'archive'
  | 'document'
  | 'spreadsheet'
  | 'code'
  | 'other';

export const getFileExtension = (filename: string): string => {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0 || dot === filename.length - 1) return '';
  return filename.slice(dot).toLowerCase();
};

export const getFileExtensionTag = (filename: string): string => {
  const ext = getFileExtension(filename).replace('.', '').toUpperCase();
  if (!ext) return 'FILE';
  return ext.length > 4 ? ext.slice(0, 4) : ext;
};

export const getFileCategory = (filename: string): FileCategory => {
  const ext = getFileExtension(filename);
  if (SVG_EXTENSIONS.has(ext)) return 'svg';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  if (ext === '.pdf') return 'pdf';
  if (ARCHIVE_EXTENSIONS.has(ext)) return 'archive';
  if (SHEET_EXTENSIONS.has(ext)) return 'spreadsheet';
  if (DOC_EXTENSIONS.has(ext)) return 'document';
  if (CODE_EXTENSIONS.has(ext)) return 'code';
  return 'other';
};

export const isImageFile = (filename: string): boolean => {
  const cat = getFileCategory(filename);
  return cat === 'image' || cat === 'svg';
};

export const isVideoFile = (filename: string): boolean => getFileCategory(filename) === 'video';

export const isPreviewableMedia = (filename: string): boolean =>
  isImageFile(filename) || isVideoFile(filename);

export const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const value = Math.round((bytes / Math.pow(k, i)) * 10) / 10;
  return `${value} ${sizes[i]}`;
};

export const formatDate = (timestamp: number | string): string => {
  const date = typeof timestamp === 'string' ? new Date(timestamp) : new Date(timestamp);
  const now = new Date();
  const diff = now.getTime() - date.getTime();

  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  if (diff < 604800000) return `${Math.floor(diff / 86400000)}d ago`;

  return date.toLocaleDateString();
};

export interface BreadcrumbSegment {
  label: string;
  path: string;
}

export const splitBreadcrumbSegments = (fullPath: string): BreadcrumbSegment[] => {
  if (!fullPath) return [];
  const isWin = /^[A-Za-z]:/.test(fullPath);
  if (isWin) {
    const normalized = fullPath.replace(/\//g, '\\').replace(/\\+$/, '');
    const match = normalized.match(/^([A-Za-z]:)(?:\\(.*))?$/);
    if (!match) return [{ label: fullPath, path: fullPath }];
    const drive = `${match[1]}\\`;
    const rest = match[2] ? match[2].split('\\').filter(Boolean) : [];
    const segments: BreadcrumbSegment[] = [{ label: match[1], path: drive }];
    let acc = drive;
    for (const part of rest) {
      acc = acc.endsWith('\\') ? `${acc}${part}` : `${acc}\\${part}`;
      segments.push({ label: part, path: acc });
    }
    return segments;
  }
  const parts = fullPath.split('/').filter(Boolean);
  const segments: BreadcrumbSegment[] = [{ label: '/', path: '/' }];
  let acc = '';
  for (const part of parts) {
    acc = `${acc}/${part}`;
    segments.push({ label: part, path: acc });
  }
  return segments;
};

export const getParentPath = (fullPath: string): string | null => {
  const segments = splitBreadcrumbSegments(fullPath);
  if (segments.length <= 1) return null;
  return segments[segments.length - 2].path;
};
