import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '۰ بایت';
  const k = 1024;
  const sizes = ['بایت', 'کیلوبایت', 'مگابایت', 'گیگابایت'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return 'منتشر نشده';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleDateString('fa-IR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  } catch {
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .replace(/[\s_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || `post-${Date.now()}`
  );
}

const TOKEN_STORAGE_KEY = 'folio_auth_token';

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // ignore storage errors
  }
}

export function clearAuthToken(): void {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, {
    ...init,
    headers,
    credentials: 'include',
  });
}

export function isVideoMedia(urlOrName?: string | null, mimeType?: string | null): boolean {
  if (mimeType && mimeType.toLowerCase().startsWith('video/')) return true;
  if (!urlOrName) return false;
  const clean = urlOrName.split('?')[0].split('#')[0].toLowerCase();
  return /\.(mp4|webm|mov|m4v|ogv|ogg|mkv|avi)$/i.test(clean);
}

export function isAudioMedia(urlOrName?: string | null, mimeType?: string | null): boolean {
  if (mimeType && mimeType.toLowerCase().startsWith('audio/')) return true;
  if (!urlOrName) return false;
  const clean = urlOrName.split('?')[0].split('#')[0].toLowerCase();
  return /\.(mp3|wav|m4a|flac|aac|opus)$/i.test(clean);
}

export function inferMimeTypeFromName(name: string, fallback = 'application/octet-stream'): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    avif: 'image/avif',
    bmp: 'image/bmp',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    m4v: 'video/mp4',
    ogv: 'video/ogg',
    mkv: 'video/x-matroska',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    pdf: 'application/pdf',
  };
  return map[ext] || fallback;
}

export async function uploadMediaFileToMinio(
  file: File,
  options: { postId?: string; usageContext?: string } = {}
): Promise<{
  deduplicated: boolean;
  asset: {
    id: string;
    sha256Hash: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    storageKey: string;
    publicUrl: string;
    uploadedBy: string;
    createdAt: string;
  };
}> {
  const mime = file.type || inferMimeTypeFromName(file.name);
  const res = await apiFetch('/api/files/upload-binary', {
    method: 'POST',
    headers: {
      'Content-Type': mime,
      'x-file-name': encodeURIComponent(file.name),
      'x-mime-type': mime,
      ...(options.postId ? { 'x-post-id': options.postId } : {}),
      ...(options.usageContext ? { 'x-usage-context': options.usageContext } : {}),
    },
    body: file,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Upload failed' }));
    throw new Error(err.error || 'Failed to upload media file to MinIO');
  }
  return res.json();
}
