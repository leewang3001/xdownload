import { join } from 'node:path';

/** Remove characters that are invalid in Windows file names and normalise whitespace. */
export function sanitizeFileComponent(input: string | undefined | null, fallback = 'x'): string {
  let s = String(input ?? '');
  try {
    s = s.normalize('NFKC');
  } catch {
    /* keep original */
  }
  s = s
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  // Windows disallows trailing dots and spaces.
  s = s.replace(/[. ]+$/g, '');
  if (s === '' || s === '.' || s === '..') s = fallback;
  if (s.length > 60) {
    s = s.slice(0, 60).replace(/[. ]+$/g, '');
  }
  return s || fallback;
}

/** Windows reserved device names cannot be used as a file name (even with an extension). */
export function isReservedWindowsName(name: string): boolean {
  const base = name.split('.')[0]?.trim().toUpperCase() ?? '';
  return /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(base);
}

export interface MediaNameParts {
  screenName?: string;
  tweetId: string;
  mediaIndex: number;
}

/**
 * Default naming rule: {screen_name}_{tweet_id}_{media_index}
 * (the extension is appended separately).
 */
export function buildMediaBaseName(parts: MediaNameParts): string {
  const screen = sanitizeFileComponent(parts.screenName || 'x', 'x');
  const id = sanitizeFileComponent(parts.tweetId, '0');
  const index = Number.isFinite(parts.mediaIndex) ? Math.max(1, Math.floor(parts.mediaIndex)) : 1;
  const base = `${screen}_${id}_${index}`;
  return isReservedWindowsName(base) ? `_${base}` : base;
}

export function cleanExtension(ext: string, fallback = 'bin'): string {
  const cleaned = String(ext ?? '')
    .trim()
    .replace(/^\.+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return cleaned || fallback;
}

export function buildMediaFileName(parts: MediaNameParts & { ext: string }): string {
  return `${buildMediaBaseName(parts)}.${cleanExtension(parts.ext)}`;
}

/**
 * Allocates unique file paths. Never overwrites: the first free name is base.ext,
 * then base-2.ext, base-3.ext ... (case-insensitive, Windows semantics).
 * Names handed out but not yet written to disk are tracked in `reserved`.
 */
export class FileNameAllocator {
  private readonly reserved = new Set<string>();

  constructor(private readonly exists: (absolutePath: string) => boolean) {}

  allocate(directory: string, baseName: string, ext: string): string {
    const base = sanitizeFileComponent(baseName, 'download');
    const extension = cleanExtension(ext);
    for (let n = 1; n < 100000; n += 1) {
      const fileName = n === 1 ? `${base}.${extension}` : `${base}-${n}.${extension}`;
      const fullPath = join(directory, fileName);
      const key = fullPath.toLowerCase();
      if (this.reserved.has(key)) continue;
      if (this.exists(fullPath)) continue;
      this.reserved.add(key);
      return fullPath;
    }
    throw new Error(`无法为 ${base}.${extension} 分配唯一文件名`);
  }

  /** Release a previously allocated (but failed/aborted) path. */
  release(fullPath: string): void {
    this.reserved.delete(fullPath.toLowerCase());
  }

  isReserved(fullPath: string): boolean {
    return this.reserved.has(fullPath.toLowerCase());
  }
}
