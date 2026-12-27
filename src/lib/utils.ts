import type { FirestoreTimestampLike, MediaKind, PaymentProvider, TaskPriority, TaskStatus, PaymentStatus } from '../types';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

export function detectMediaKind(file: File): MediaKind {
  const type = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();

  if (type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/.test(name)) {
    return 'image';
  }
  if (type.startsWith('video/') || /\.(mp4|webm|mov|m4v|avi|mkv)$/.test(name)) {
    return 'video';
  }
  if (type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac)$/.test(name)) {
    return 'audio';
  }
  if (
    type.includes('zip') ||
    type.includes('compressed') ||
    type.includes('archive') ||
    /\.(zip|rar|7z|tar|gz|tgz)$/.test(name)
  ) {
    return 'zip';
  }
  return 'file';
}

export function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  return cleaned || 'attachment';
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${idx === 0 ? val : val.toFixed(1)} ${units[idx]}`;
}

export function formatCurrency(amount: number, currency: 'USD' | 'ETB'): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  if (currency === 'ETB') {
    return `ETB ${safeAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeAmount);
}

export function toMillis(ts?: FirestoreTimestampLike | null): number {
  if (!ts) return 0;
  if (typeof ts.toDate === 'function') return ts.toDate().getTime();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  return 0;
}

export function formatRelativeTime(ts?: FirestoreTimestampLike | null): string {
  const ms = toMillis(ts);
  if (!ms) return 'Just now';
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatTimeShort(ts?: FirestoreTimestampLike | null): string {
  const ms = toMillis(ts);
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function isPresenceActive(status: 'online' | 'offline', lastSeen?: FirestoreTimestampLike | null): boolean {
  if (status !== 'online') return false;
  const ms = toMillis(lastSeen);
  if (!ms) return true;
  // Consider stale after 3 minutes without heartbeat/update
  return Date.now() - ms < 3 * 60 * 1000;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'W';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  in_review: 'In Review',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const TASK_STATUS_COLOR: Record<TaskStatus, string> = {
  open: 'text-slate-600',
  in_progress: 'text-teal-700',
  in_review: 'text-amber-700',
  completed: 'text-emerald-700',
  cancelled: 'text-rose-700',
};

export const TASK_PRIORITY_LABEL: Record<TaskPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

export const TASK_PRIORITY_COLOR: Record<TaskPriority, string> = {
  low: 'text-slate-500',
  medium: 'text-slate-700',
  high: 'text-amber-700',
  urgent: 'text-rose-700',
};

export const PAYMENT_PROVIDER_LABEL: Record<PaymentProvider, string> = {
  paypal: 'PayPal',
  binance: 'Binance Pay',
  telebirr: 'Telebirr',
  cbe: 'Commercial Bank of Ethiopia',
};

export const PAYMENT_PROVIDER_SHORT: Record<PaymentProvider, string> = {
  paypal: 'PayPal',
  binance: 'Binance',
  telebirr: 'Telebirr',
  cbe: 'CBE',
};

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  pending: 'Pending',
  processing: 'Processing',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export const PAYMENT_STATUS_COLOR: Record<PaymentStatus, string> = {
  pending: 'text-amber-700',
  processing: 'text-teal-700',
  completed: 'text-emerald-700',
  failed: 'text-rose-700',
  cancelled: 'text-slate-500',
};

export function generateInvoiceNumber(): string {
  const year = new Date().getFullYear();
  const suffix = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `WL-${year}-${suffix}`;
}
