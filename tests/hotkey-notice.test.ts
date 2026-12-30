import { describe, expect, it } from 'vitest';
import { buildHotkeySubmitNotice } from '../src/core/hotkey-notice';
import type { SubmitResult } from '../src/core/types';

describe('buildHotkeySubmitNotice', () => {
  it('announces a started batch with the submitted count', () => {
    const result: SubmitResult = {
      ok: true,
      submitted: 3,
      batchId: 'b-1',
      message: '已提交 3 条到后台下载队列。',
      busy: false,
    };
    expect(buildHotkeySubmitNotice(result)).toEqual({
      title: 'XDownload 批量下载已开始',
      body: '全局快捷键已触发：已提交 3 条到后台下载队列。',
      level: 'info',
    });
  });

  it('does not claim a download started when the pending list is empty', () => {
    const result: SubmitResult = {
      ok: false,
      submitted: 0,
      message: '待下载列表为空，未提交下载。',
      busy: false,
    };
    expect(buildHotkeySubmitNotice(result)).toEqual({
      title: 'XDownload 未开始下载',
      body: '全局快捷键已触发：待下载列表为空，未提交下载。',
      level: 'warn',
    });
  });

  it('keeps the busy warning in the notification body', () => {
    const result: SubmitResult = {
      ok: true,
      submitted: 2,
      batchId: 'b-2',
      message: '上一批仍在下载（1 个任务未完成）；本次 2 条已加入同一队列继续下载。',
      busy: true,
    };
    const notice = buildHotkeySubmitNotice(result);
    expect(notice.title).toBe('XDownload 批量下载已开始');
    expect(notice.body).toBe(`全局快捷键已触发：${result.message}`);
  });
});
