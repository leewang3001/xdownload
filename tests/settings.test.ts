import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { listCookieNames, redactSecrets } from '../src/core/redact';
import {
  DEFAULT_HOTKEY,
  SETTING_LIMITS,
  applySettingsPatch,
  defaultDownloadDir,
  defaultSettings,
  formatHotkey,
  isAbsoluteDirectory,
  normalizeHotkey,
  sanitizeSettings,
  validateDownloadDir,
} from '../src/core/settings';

const HOME = 'C:\\Users\\tester';

describe('defaults', () => {
  it('uses %USERPROFILE%\\Downloads\\XDownload as the default directory', () => {
    expect(defaultDownloadDir(HOME)).toBe(join(HOME, 'Downloads', 'XDownload'));
    const s = defaultSettings(HOME);
    expect(s).toEqual({
      downloadDir: join(HOME, 'Downloads', 'XDownload'),
      clipboardEnabled: false,
      clipboardIntervalMs: 100,
      hotkey: 'CommandOrControl+Alt+D',
      parseConcurrency: 2,
      downloadConcurrency: 3,
      autoDownloadEnabled: false,
      autoDownloadIntervalMs: 5000,
    });
    expect(DEFAULT_HOTKEY).toBe('CommandOrControl+Alt+D');
    expect(SETTING_LIMITS).toMatchObject({
      clipboardIntervalMs: { min: 50, max: 2000, default: 100 },
      parseConcurrency: { min: 1, max: 4, default: 2 },
      downloadConcurrency: { min: 1, max: 5, default: 3 },
      autoDownloadIntervalMs: { min: 1000, max: 300000, default: 5000 },
    });
  });
});

describe('validateDownloadDir', () => {
  it('accepts absolute Windows paths and UNC', () => {
    expect(validateDownloadDir('D:\\Downloads\\XDownload')).toEqual({ value: 'D:\\Downloads\\XDownload' });
    expect(validateDownloadDir('  D:/DL  ')).toEqual({ value: 'D:/DL' });
    expect(validateDownloadDir('\\\\server\\share\\dir')).toEqual({ value: '\\\\server\\share\\dir' });
    expect(isAbsoluteDirectory('C:\\x')).toBe(true);
    expect(isAbsoluteDirectory('relative\\dir')).toBe(false);
  });

  it('rejects empty, relative and invalid paths with a readable reason', () => {
    expect(validateDownloadDir('').error).toMatch(/不能为空/);
    expect(validateDownloadDir('   ').error).toMatch(/不能为空/);
    expect(validateDownloadDir('relative/path').error).toMatch(/绝对路径/);
    expect(validateDownloadDir('C:\\bad<name>').error).toMatch(/不允许的字符/);
    expect(validateDownloadDir(123).error).toMatch(/路径字符串/);
  });
});

describe('normalizeHotkey', () => {
  it('normalises the default and common forms', () => {
    expect(normalizeHotkey('Ctrl+Alt+D')).toEqual({ ok: true, value: 'Control+Alt+D' });
    expect(normalizeHotkey('ctrl + alt + d')).toEqual({ ok: true, value: 'Control+Alt+D' });
    expect(normalizeHotkey('CommandOrControl+Shift+F9').value).toBe('CommandOrControl+Shift+F9');
    expect(normalizeHotkey('CmdOrCtrl+Alt+PrintScreen').value).toBe('CommandOrControl+Alt+PrintScreen');
    expect(normalizeHotkey('F10').value).toBe('F10');
    expect(normalizeHotkey('Alt+Space').value).toBe('Alt+Space');
    expect(normalizeHotkey('Ctrl+Alt+1').value).toBe('Control+Alt+1');
  });

  it('accepts empty/none as disabled', () => {
    for (const v of ['', '  ', 'none', 'off', 'disabled', '无']) {
      expect(normalizeHotkey(v)).toEqual({ ok: true, value: '' });
    }
  });

  it('rejects bad accelerators', () => {
    expect(normalizeHotkey('Ctrl+Alt').ok).toBe(false);
    expect(normalizeHotkey('D').ok).toBe(false);
    expect(normalizeHotkey('Ctrl+Alt+Foo').ok).toBe(false);
    expect(normalizeHotkey('Ctrl+Alt+').ok).toBe(false);
    expect(normalizeHotkey('Hyper+Alt+D').ok).toBe(false);
    expect(normalizeHotkey(42).ok).toBe(false);
    expect(normalizeHotkey('Ctrl+Alt+D').error).toBeUndefined();
  });

  it('formats for display', () => {
    expect(formatHotkey('CommandOrControl+Alt+D')).toBe('Ctrl+Alt+D');
    expect(formatHotkey('Control+Shift+F9')).toBe('Control+Shift+F9');
    expect(formatHotkey('Super+Alt+X')).toBe('Win+Alt+X');
    expect(formatHotkey('')).toBe('未启用');
  });
});

describe('applySettingsPatch', () => {
  const base = defaultSettings(HOME);

  it('clamps concurrency and interval to the allowed ranges', () => {
    expect(applySettingsPatch(base, { parseConcurrency: 99 }).settings.parseConcurrency).toBe(4);
    expect(applySettingsPatch(base, { parseConcurrency: 0 }).settings.parseConcurrency).toBe(1);
    expect(applySettingsPatch(base, { parseConcurrency: 2.6 }).settings.parseConcurrency).toBe(3);
    expect(applySettingsPatch(base, { downloadConcurrency: 99 }).settings.downloadConcurrency).toBe(5);
    expect(applySettingsPatch(base, { downloadConcurrency: -1 }).settings.downloadConcurrency).toBe(1);
    expect(applySettingsPatch(base, { clipboardIntervalMs: 10 }).settings.clipboardIntervalMs).toBe(50);
    expect(applySettingsPatch(base, { clipboardIntervalMs: 99999 }).settings.clipboardIntervalMs).toBe(2000);
    expect(applySettingsPatch(base, { clipboardIntervalMs: 250 }).settings.clipboardIntervalMs).toBe(250);
    expect(applySettingsPatch(base, { autoDownloadIntervalMs: 10 }).settings.autoDownloadIntervalMs).toBe(1000);
    expect(applySettingsPatch(base, { autoDownloadIntervalMs: 999999 }).settings.autoDownloadIntervalMs).toBe(300000);
    expect(applySettingsPatch(base, { autoDownloadIntervalMs: 12000 }).settings.autoDownloadIntervalMs).toBe(12000);
  });

  it('leaves bad values untouched and reports errors', () => {
    const r = applySettingsPatch(base, {
      downloadDir: 'relative',
      hotkey: 'Nonsense+Key+!',
      clipboardEnabled: 'yes',
      parseConcurrency: 'many',
      autoDownloadEnabled: 'yes',
      autoDownloadIntervalMs: 'soon',
    });
    expect(r.errors.length).toBe(6);
    expect(r.settings).toEqual(base);
  });

  it('applies valid values and disables the hotkey with an empty string', () => {
    const r = applySettingsPatch(base, {
      downloadDir: 'D:\\Media\\X',
      clipboardEnabled: true,
      clipboardIntervalMs: 150,
      hotkey: '',
      parseConcurrency: 1,
      downloadConcurrency: 5,
      autoDownloadEnabled: true,
      autoDownloadIntervalMs: 12000,
    });
    expect(r.errors).toEqual([]);
    expect(r.settings).toEqual({
      downloadDir: 'D:\\Media\\X',
      clipboardEnabled: true,
      clipboardIntervalMs: 150,
      hotkey: '',
      parseConcurrency: 1,
      downloadConcurrency: 5,
      autoDownloadEnabled: true,
      autoDownloadIntervalMs: 12000,
    });
  });

  it('treats a non-object patch as invalid', () => {
    expect(applySettingsPatch(base, null).errors).toEqual(['设置内容无效']);
    expect(applySettingsPatch(base, undefined).settings).toEqual(base);
  });
});

describe('sanitizeSettings (persisted file)', () => {
  const base = defaultSettings(HOME);

  it('fills defaults for missing fields and garbage', () => {
    expect(sanitizeSettings(undefined, base)).toEqual(base);
    expect(sanitizeSettings('garbage', base)).toEqual(base);
    expect(sanitizeSettings({ downloadDir: 'relative' }, base).downloadDir).toBe(base.downloadDir);
    expect(sanitizeSettings({ parseConcurrency: 'x' }, base).parseConcurrency).toBe(2);
    expect(sanitizeSettings({ autoDownloadEnabled: 'yes', autoDownloadIntervalMs: 'soon' }, base)).toEqual(base);
  });

  it('keeps valid values, clamps numbers and drops invalid hotkeys', () => {
    const s = sanitizeSettings(
      {
        downloadDir: 'D:\\DL',
        clipboardEnabled: true,
        clipboardIntervalMs: 5,
        hotkey: 'Ctrl+Shift+K',
        parseConcurrency: 100,
        downloadConcurrency: 4,
        autoDownloadEnabled: true,
        autoDownloadIntervalMs: 5,
      },
      base,
    );
    expect(s).toEqual({
      downloadDir: 'D:\\DL',
      clipboardEnabled: true,
      clipboardIntervalMs: 50,
      hotkey: 'Control+Shift+K',
      parseConcurrency: 4,
      downloadConcurrency: 4,
      autoDownloadEnabled: true,
      autoDownloadIntervalMs: 1000,
    });
    expect(sanitizeSettings({ hotkey: 'not a hotkey' }, base).hotkey).toBe(base.hotkey);
    expect(sanitizeSettings({ hotkey: '' }, base).hotkey).toBe('');
  });
});

describe('redactSecrets', () => {
  it('redacts cookie values, bearer tokens and key=value secrets', () => {
    const cookie = 'auth_token=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; ct0=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb; twid=u%3D123';
    const out = redactSecrets(`Cookie: ${cookie}`);
    expect(out).not.toContain('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(out).not.toContain('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
    expect(out).toContain('[REDACTED]');

    const log = 'headers {"authorization":"Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs"}';
    const red = redactSecrets(log);
    expect(red).not.toContain('ANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs');
    expect(red).toContain('[REDACTED]');

    expect(redactSecrets('ct0=deadbeef&auth_token=123456')).toBe('ct0=[REDACTED]&auth_token=[REDACTED]');
    expect(redactSecrets('x-csrf-token: deadbeef')).toBe('x-csrf-token: [REDACTED]');
    expect(redactSecrets('password=hunter2')).toBe('password=[REDACTED]');
  });

  it('leaves normal messages untouched', () => {
    const msg = '已保存：C:\\Users\\tester\\Downloads\\XDownload\\NASA_2138009661886365950_1.jpg';
    expect(redactSecrets(msg)).toBe(msg);
    expect(redactSecrets('')).toBe('');
  });

  it('lists cookie names without values', () => {
    expect(listCookieNames('auth_token=aaa; ct0=bbb; guest_id=v1%3A123')).toEqual(['auth_token', 'ct0', 'guest_id']);
  });
});
