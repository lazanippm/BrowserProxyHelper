import { currentLanguage } from './i18n.ts';

/** Format bytes in human-readable units using powers of 1024. */
export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 100 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

export function formatDate(epochMs: number | undefined): string {
  if (!epochMs) return '—';
  return new Date(epochMs).toLocaleDateString(currentLanguage());
}

export function formatTime(epochMs: number | undefined): string {
  if (!epochMs) return '—';
  return new Date(epochMs).toLocaleString(currentLanguage(), {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export type DelayLevel = 'good' | 'fair' | 'bad' | 'none';

export function delayLevel(delay: number | null | undefined): DelayLevel {
  if (delay === undefined) return 'none';
  if (delay === null) return 'bad';
  if (delay < 300) return 'good';
  if (delay < 800) return 'fair';
  return 'bad';
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
