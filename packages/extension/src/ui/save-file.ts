import type { ExportResult } from '../messaging/index.ts';

/** Offer text created on this page as a download. */
export function saveFile({ text, filename }: ExportResult, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
