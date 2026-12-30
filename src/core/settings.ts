import { join, isAbsolute } from 'node:path';
import type { Settings } from './types';

export const DEFAULT_HOTKEY = 'CommandOrControl+Alt+D';

export const SETTING_LIMITS = {
  clipboardIntervalMs: { min: 50, max: 2000, default: 100 },
  autoDownloadIntervalMs: { min: 1000, max: 300000, default: 5000 },
  parseConcurrency: { min: 1, max: 4, default: 2 },
  downloadConcurrency: { min: 1, max: 5, default: 3 },
} as const;

export interface SettingsPatch {
  downloadDir?: unknown;
  clipboardEnabled?: unknown;
  clipboardIntervalMs?: unknown;
  autoDownloadEnabled?: unknown;
  autoDownloadIntervalMs?: unknown;
  hotkey?: unknown;
  parseConcurrency?: unknown;
  downloadConcurrency?: unknown;
}

export interface SettingsPatchResult {
  settings: Settings;
  errors: string[];
}

/** Default save directory: %USERPROFILE%\Downloads\XDownload */
export function defaultDownloadDir(homedir: string): string {
  return join(homedir, 'Downloads', 'XDownload');
}

export function defaultSettings(homedir: string): Settings {
  return {
    downloadDir: defaultDownloadDir(homedir),
    clipboardEnabled: false,
    clipboardIntervalMs: SETTING_LIMITS.clipboardIntervalMs.default,
    autoDownloadEnabled: false,
    autoDownloadIntervalMs: SETTING_LIMITS.autoDownloadIntervalMs.default,
    hotkey: DEFAULT_HOTKEY,
    parseConcurrency: SETTING_LIMITS.parseConcurrency.default,
    downloadConcurrency: SETTING_LIMITS.downloadConcurrency.default,
  };
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function isAbsoluteDirectory(dir: string): boolean {
  if (!dir) return false;
  if (isAbsolute(dir)) return true;
  // Windows drive / UNC forms even when running on a POSIX host (tests, CI).
  if (/^[A-Za-z]:[\\/]/.test(dir)) return true;
  if (/^\\\\[^\\]+\\[^\\]+/.test(dir)) return true;
  return false;
}

/** Validate a download directory. Returns an error message or null. */
export function validateDownloadDir(input: unknown): { value?: string; error?: string } {
  if (typeof input !== 'string') return { error: '下载目录必须是路径字符串' };
  const value = input.trim();
  if (!value) return { error: '下载目录不能为空' };
  if (/[<>"|?*\u0000-\u001f]/.test(value)) return { error: '下载目录包含 Windows 不允许的字符（< > " | ? *）' };
  if (!isAbsoluteDirectory(value)) return { error: '请输入绝对路径，例如 D:\\Downloads\\XDownload' };
  return { value };
}

const MODIFIER_ALIASES: Record<string, string> = {
  commandorcontrol: 'CommandOrControl',
  cmdorctrl: 'CommandOrControl',
  ctrl: 'Control',
  control: 'Control',
  alt: 'Alt',
  altgr: 'AltGr',
  option: 'Alt',
  shift: 'Shift',
  super: 'Super',
  meta: 'Super',
  cmd: 'Command',
  command: 'Command',
};

const KEY_NAMES = new Set(
  [
    'space', 'tab', 'backspace', 'delete', 'insert', 'return', 'enter', 'esc', 'escape',
    'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown', 'plus', 'printscreen',
    'volumeup', 'volumedown', 'volumemute', 'medianexttrack', 'mediaprevioustrack',
    'mediastop', 'mediaplaypause', 'numdec', 'numadd', 'numsub', 'nummult', 'numdiv',
    'num0', 'num1', 'num2', 'num3', 'num4', 'num5', 'num6', 'num7', 'num8', 'num9',
    ';', '=', ',', '-', '.', '/', '`', '[', '\\', ']', "'",
  ].map((k) => k.toLowerCase()),
);

function isValidKeyToken(token: string): boolean {
  if (/^[a-z0-9]$/i.test(token)) return true;
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(token)) return true;
  if (KEY_NAMES.has(token.toLowerCase())) return true;
  return false;
}

export interface HotkeyValidation {
  ok: boolean;
  /** Normalised accelerator, '' when disabled. */
  value: string;
  error?: string;
}

/** Validate/normalise an Electron accelerator. Empty string or "none" means disabled. */
export function normalizeHotkey(input: unknown): HotkeyValidation {
  if (typeof input !== 'string') return { ok: false, value: '', error: '快捷键必须是字符串' };
  const raw = input.trim();
  if (raw === '' || /^(none|off|disabled|无)$/i.test(raw)) return { ok: true, value: '' };
  const tokens = raw.split('+').map((t) => t.trim());
  if (tokens.some((t) => t.length === 0)) {
    return { ok: false, value: '', error: '快捷键格式无效，示例：Ctrl+Alt+D（单独的 + 键请写作 Plus）' };
  }
  const modifiers: string[] = [];
  let key: string | null = null;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const mod = MODIFIER_ALIASES[token.toLowerCase()];
    const isLast = i === tokens.length - 1;
    if (mod) {
      if (isLast) return { ok: false, value: '', error: '快捷键缺少主键，示例：Ctrl+Alt+D' };
      if (!modifiers.includes(mod)) modifiers.push(mod);
    } else if (isLast) {
      if (!isValidKeyToken(token)) {
        return { ok: false, value: '', error: `无法识别的按键「${token}」，示例：Ctrl+Alt+D、Ctrl+Shift+F9 或 F10` };
      }
      key = token.length === 1 ? token.toUpperCase() : token;
    } else {
      return { ok: false, value: '', error: `无法识别的修饰键「${token}」，可用：Ctrl、Alt、Shift、CommandOrControl、Super` };
    }
  }
  if (!key) return { ok: false, value: '', error: '快捷键缺少主键，示例：Ctrl+Alt+D' };
  if (modifiers.length === 0 && !/^f([1-9]|1[0-9]|2[0-4])$/i.test(key)) {
    return { ok: false, value: '', error: '快捷键至少需要一个修饰键（Ctrl / Alt / Shift），或使用 F1–F24' };
  }
  return { ok: true, value: [...modifiers, key].join('+') };
}

/** Pretty display form: Ctrl+Alt+D. */
export function formatHotkey(accelerator: string): string {
  if (!accelerator) return '未启用';
  return accelerator
    .replace(/CommandOrControl/g, 'Ctrl')
    .replace(/\bCommand\b/g, 'Cmd')
    .replace(/\bSuper\b/g, 'Win')
    .replace(/\+Plus$/i, '+');
}

/** Validate an untrusted persisted settings object and fill defaults for missing/garbage fields. */
export function sanitizeSettings(input: unknown, base: Settings): Settings {
  const result: Settings = { ...base };
  if (!input || typeof input !== 'object') return result;
  const raw = input as Record<string, unknown>;

  const dir = validateDownloadDir(raw.downloadDir);
  if (dir.value) result.downloadDir = dir.value;

  if (typeof raw.clipboardEnabled === 'boolean') result.clipboardEnabled = raw.clipboardEnabled;

  if (typeof raw.clipboardIntervalMs === 'number' && Number.isFinite(raw.clipboardIntervalMs)) {
    result.clipboardIntervalMs = clampInt(
      raw.clipboardIntervalMs,
      SETTING_LIMITS.clipboardIntervalMs.min,
      SETTING_LIMITS.clipboardIntervalMs.max,
    );
  }

  if (typeof raw.autoDownloadEnabled === 'boolean') result.autoDownloadEnabled = raw.autoDownloadEnabled;

  if (typeof raw.autoDownloadIntervalMs === 'number' && Number.isFinite(raw.autoDownloadIntervalMs)) {
    result.autoDownloadIntervalMs = clampInt(
      raw.autoDownloadIntervalMs,
      SETTING_LIMITS.autoDownloadIntervalMs.min,
      SETTING_LIMITS.autoDownloadIntervalMs.max,
    );
  }
  if (typeof raw.hotkey === 'string') {
    const hk = normalizeHotkey(raw.hotkey);
    if (hk.ok) result.hotkey = hk.value;
    else if (raw.hotkey.trim() === '') result.hotkey = '';
  }
  if (typeof raw.parseConcurrency === 'number' && Number.isFinite(raw.parseConcurrency)) {
    result.parseConcurrency = clampInt(
      raw.parseConcurrency,
      SETTING_LIMITS.parseConcurrency.min,
      SETTING_LIMITS.parseConcurrency.max,
    );
  }
  if (typeof raw.downloadConcurrency === 'number' && Number.isFinite(raw.downloadConcurrency)) {
    result.downloadConcurrency = clampInt(
      raw.downloadConcurrency,
      SETTING_LIMITS.downloadConcurrency.min,
      SETTING_LIMITS.downloadConcurrency.max,
    );
  }
  return result;
}

/**
 * Apply a partial update coming from the UI/IPC. Invalid values are reported in `errors`
 * and leave the previous value untouched; numeric values are clamped to the allowed range.
 */
export function applySettingsPatch(current: Settings, patch: SettingsPatch | null | undefined): SettingsPatchResult {
  const settings: Settings = { ...current };
  const errors: string[] = [];
  if (!patch || typeof patch !== 'object') {
    return { settings, errors: ['设置内容无效'] };
  }

  if ('downloadDir' in patch && patch.downloadDir !== undefined) {
    const dir = validateDownloadDir(patch.downloadDir);
    if (dir.error) errors.push(dir.error);
    else if (dir.value) settings.downloadDir = dir.value;
  }
  if ('clipboardEnabled' in patch && patch.clipboardEnabled !== undefined) {
    if (typeof patch.clipboardEnabled === 'boolean') settings.clipboardEnabled = patch.clipboardEnabled;
    else errors.push('剪贴板开关必须是布尔值');
  }
  if ('clipboardIntervalMs' in patch && patch.clipboardIntervalMs !== undefined) {
    if (typeof patch.clipboardIntervalMs === 'number' && Number.isFinite(patch.clipboardIntervalMs)) {
      settings.clipboardIntervalMs = clampInt(
        patch.clipboardIntervalMs,
        SETTING_LIMITS.clipboardIntervalMs.min,
        SETTING_LIMITS.clipboardIntervalMs.max,
      );
    } else {
      errors.push('剪贴板轮询间隔必须是数字');
    }
  }
  if ('autoDownloadEnabled' in patch && patch.autoDownloadEnabled !== undefined) {
    if (typeof patch.autoDownloadEnabled === 'boolean') settings.autoDownloadEnabled = patch.autoDownloadEnabled;
    else errors.push('自动下载开关必须是布尔值');
  }
  if ('autoDownloadIntervalMs' in patch && patch.autoDownloadIntervalMs !== undefined) {
    if (typeof patch.autoDownloadIntervalMs === 'number' && Number.isFinite(patch.autoDownloadIntervalMs)) {
      settings.autoDownloadIntervalMs = clampInt(
        patch.autoDownloadIntervalMs,
        SETTING_LIMITS.autoDownloadIntervalMs.min,
        SETTING_LIMITS.autoDownloadIntervalMs.max,
      );
    } else {
      errors.push('自动下载轮询间隔必须是数字');
    }
  }
  if ('hotkey' in patch && patch.hotkey !== undefined) {
    const hk = normalizeHotkey(patch.hotkey);
    if (hk.ok) settings.hotkey = hk.value;
    else errors.push(hk.error ?? '快捷键格式无效');
  }
  if ('parseConcurrency' in patch && patch.parseConcurrency !== undefined) {
    if (typeof patch.parseConcurrency === 'number' && Number.isFinite(patch.parseConcurrency)) {
      settings.parseConcurrency = clampInt(
        patch.parseConcurrency,
        SETTING_LIMITS.parseConcurrency.min,
        SETTING_LIMITS.parseConcurrency.max,
      );
    } else {
      errors.push('解析并发数必须是数字');
    }
  }
  if ('downloadConcurrency' in patch && patch.downloadConcurrency !== undefined) {
    if (typeof patch.downloadConcurrency === 'number' && Number.isFinite(patch.downloadConcurrency)) {
      settings.downloadConcurrency = clampInt(
        patch.downloadConcurrency,
        SETTING_LIMITS.downloadConcurrency.min,
        SETTING_LIMITS.downloadConcurrency.max,
      );
    } else {
      errors.push('下载并发数必须是数字');
    }
  }
  return { settings, errors };
}
