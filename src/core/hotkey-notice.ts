import type { SubmitResult } from './types';

export interface HotkeySubmitNotice {
  title: string;
  body: string;
  level: 'info' | 'warn';
}

/** Content of the system notification shown as soon as the global shortcut submits the pending list. */
export function buildHotkeySubmitNotice(result: SubmitResult): HotkeySubmitNotice {
  return {
    title: result.ok ? 'XDownload 批量下载已开始' : 'XDownload 未开始下载',
    body: `全局快捷键已触发：${result.message}`,
    level: result.ok ? 'info' : 'warn',
  };
}
