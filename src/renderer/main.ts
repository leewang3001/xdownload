import type {
  AppSnapshot,
  BatchSummary,
  DownloadTask,
  FailureEntry,
  LogLevel,
  MediaFile,
  PendingItem,
  TaskStatus,
} from '../core/types';
import type { XDownloadApi } from '../shared/api';

const api: XDownloadApi = window.xdownload;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
}

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} 分 ${seconds % 60} 秒`;
}

function formatHotkeyLabel(acc: string): string {
  return acc.replace(/CommandOrControl|CmdOrCtrl/g, 'Ctrl').replace(/Command/g, 'Cmd').replace(/Super/g, 'Win');
}

function formatAutoInterval(ms: number): string {
  const seconds = ms / 1000;
  return Number.isInteger(seconds) ? `${seconds} 秒` : `${Number(seconds.toFixed(2))} 秒`;
}

const SOURCE_LABELS: Record<string, string> = {
  'x-auth': 'X 登录会话',
  fxtwitter: 'fxtwitter',
  'x-graphql-guest': 'X GraphQL(游客)',
  vxtwitter: 'vxtwitter',
};

const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  queued: '排队中',
  parsing: '解析中',
  downloading: '下载中',
  done: '已完成',
  partial: '部分完成',
  failed: '失败',
};

const FILE_STATUS_LABEL: Record<string, string> = {
  pending: '等待',
  downloading: '下载中',
  done: '已保存',
  failed: '失败',
};

const LOG_LEVEL_LABEL: Record<LogLevel, string> = { info: 'INFO', warn: 'WARN', error: 'ERROR', success: 'OK' };

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let snapshot: AppSnapshot | null = null;
let lastNoticeId = 0;
const signatures = new Map<string, string>();

/** Returns true when `value` differs from the last rendered value for `key`. */
function changed(key: string, value: unknown): boolean {
  const sig = typeof value === 'string' ? value : JSON.stringify(value);
  if (signatures.get(key) === sig) return false;
  signatures.set(key, sig);
  return true;
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

function showToast(level: LogLevel, text: string): void {
  const container = $('toasts');
  const el = document.createElement('div');
  el.className = `toast ${level}`;
  const icon = level === 'success' ? '✓' : level === 'error' ? '✕' : level === 'warn' ? '⚠' : 'ℹ';
  el.innerHTML = `<span class="toast-icon">${icon}</span><span class="toast-text">${esc(text)}</span>`;
  container.appendChild(el);
  while (container.children.length > 4) {
    container.firstElementChild?.remove();
  }
  setTimeout(() => el.remove(), 5200);
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

function switchTab(tab: string): void {
  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll<HTMLElement>('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderHeader(s: AppSnapshot): void {
  const clip = $<HTMLInputElement>('clipEnabled');
  if (clip.checked !== s.settings.clipboardEnabled) clip.checked = s.settings.clipboardEnabled;
  const hint = s.settings.clipboardEnabled
    ? `已开启 · 每 ${s.settings.clipboardIntervalMs}ms 轮询 · 新复制的推文链接自动加入列表`
    : `已关闭 · 轮询间隔 ${s.settings.clipboardIntervalMs}ms（可在设置中调整）`;
  if (changed('clipHint', hint)) $('clipHint').textContent = hint;
  $('clipHint').classList.toggle('on', s.settings.clipboardEnabled);

  const auto = $<HTMLInputElement>('autoEnabled');
  if (auto.checked !== s.settings.autoDownloadEnabled) auto.checked = s.settings.autoDownloadEnabled;
  const autoHint = s.settings.autoDownloadEnabled
    ? `已开启 · 每 ${formatAutoInterval(s.settings.autoDownloadIntervalMs)}扫货一次 · 下载完成后通知`
    : `已关闭 · 每 ${formatAutoInterval(s.settings.autoDownloadIntervalMs)}扫货一次（可在设置中调整）`;
  if (changed('autoHint', autoHint)) $('autoHint').textContent = autoHint;
  $('autoHint').classList.toggle('on', s.settings.autoDownloadEnabled);

  const kbdText = s.hotkey.accelerator ? formatHotkeyLabel(s.hotkey.accelerator) : '未设置';
  if (changed('hotkeyKbd', kbdText)) $('hotkeyKbd').textContent = kbdText;
  $('hotkeyKbd').classList.toggle('warn', !s.hotkey.registered && Boolean(s.hotkey.accelerator));
  $('hotkeyKbd').title = s.hotkey.accelerator
    ? s.hotkey.registered
      ? `全局快捷键 ${kbdText} 已注册`
      : s.hotkey.error ?? '快捷键未注册'
    : '全局快捷键已禁用';
  const chipText = s.login.loggedIn ? `已登录 X · ${s.login.source === 'imported' ? '导入 Cookie' : '登录窗口'}` : '未登录';
  if (changed('loginChip', chipText)) $('loginChip').textContent = chipText;
  $('loginChip').classList.toggle('on', s.login.loggedIn);
}

function renderPending(items: PendingItem[]): string {
  if (items.length === 0) {
    return '<div class="empty">待下载列表为空。开启右上角“自动刷剪贴板”后专心浏览复制即可；也可以把链接粘贴到上方输入框后加入。</div>';
  }
  return items
    .map((item, i) => {
      const title = item.screenName ? `@${esc(item.screenName)}` : `推文 ${esc(item.tweetId)}`;
      return `<div class="row pending-row" data-tweet-id="${esc(item.tweetId)}">
        <span class="row-index">${i + 1}</span>
        <div class="row-main">
          <div class="row-title">${title} <span class="tag ${item.via}">${item.via === 'clipboard' ? '剪贴板' : '手动'}</span></div>
          <div class="row-sub mono">${esc(item.url)}</div>
        </div>
        <div class="row-side">
          <span class="muted small">${formatTime(item.addedAt)}</span>
          <button class="icon-btn" data-remove="${esc(item.tweetId)}" title="从待下载列表移除" aria-label="移除">✕</button>
        </div>
      </div>`;
    })
    .join('');
}

function renderSummary(summary: BatchSummary | null, activeCount: number): string {
  const parts: string[] = [];
  if (activeCount > 0) {
    parts.push(`<div class="summary running"><span class="spinner"></span> 后台正在处理 ${activeCount} 个任务。下载期间可继续复制链接追加到待下载列表，提交不会打断当前下载。</div>`);
  }
  if (summary) {
    const failed = summary.failures.length;
    const cls = failed === 0 ? 'ok' : summary.succeededFiles > 0 || summary.succeededTasks > 0 ? 'warn' : 'bad';
    const duration = formatDuration(summary.finishedAt - summary.startedAt);
    parts.push(`<div class="summary ${cls}">
      <div class="summary-title">上一批汇总 <span class="muted small">${formatTime(summary.finishedAt)} 完成 · 用时 ${duration}</span></div>
      <div class="summary-stats">
        <span>推文 <b>${summary.totalTasks}</b></span>
        <span>成功推文 <b class="ok">${summary.succeededTasks}</b></span>
        <span>失败推文 <b class="bad">${summary.failedTasks}</b></span>
        <span>成功文件 <b class="ok">${summary.succeededFiles}</b></span>
        <span>失败文件 <b class="bad">${summary.failedFiles}</b></span>
      </div>
      ${
        failed > 0
          ? `<div class="summary-failures">${summary.failures
              .slice(0, 6)
              .map(
                (f) =>
                  `<div class="summary-failure"><span class="mono">${esc(f.tweetUrl)}${f.mediaIndex !== undefined ? ` [媒体 ${f.mediaIndex}]` : ''}</span><span class="reason">${esc(f.reason)}</span></div>`,
              )
              .join('')}${failed > 6 ? `<div class="muted small">…另有 ${failed - 6} 项失败，详见下方失败列表</div>` : ''}</div>`
          : ''
      }
      ${
        summary.warnings.length > 0
          ? `<div class="summary-warnings">${summary.warnings
              .slice(0, 6)
              .map((w) => `<div class="muted small">⚠ ${esc(w)}</div>`)
              .join('')}${summary.warnings.length > 6 ? `<div class="muted small">…另有 ${summary.warnings.length - 6} 条提示</div>` : ''}</div>`
          : ''
      }
    </div>`);
  }
  return parts.join('');
}

function renderFile(file: MediaFile): string {
  const pct = file.totalBytes && file.totalBytes > 0 ? Math.min(100, Math.round((file.receivedBytes / file.totalBytes) * 100)) : file.status === 'done' ? 100 : 0;
  const unknownTotal = file.status === 'downloading' && !file.totalBytes;
  const kindLabel = file.kind === 'video' ? '视频' : '图片';
  const meta: string[] = [];
  if (file.width && file.height) meta.push(`${file.width}×${file.height}`);
  if (file.bitrate) meta.push(`${(file.bitrate / 1_000_000).toFixed(1)} Mbps`);
  const displayName = file.fileName ?? `${kindLabel} #${file.index}.${file.ext}`;
  let bytesText: string;
  if (file.status === 'downloading') {
    bytesText = file.totalBytes ? `${formatBytes(file.receivedBytes)} / ${formatBytes(file.totalBytes)}` : formatBytes(file.receivedBytes);
  } else if (file.status === 'done') {
    bytesText = formatBytes(file.receivedBytes);
  } else if (file.status === 'failed') {
    bytesText = '—';
  } else {
    bytesText = '等待中';
  }
  const barClass = file.status === 'failed' ? 'failed' : file.status === 'done' ? 'done' : '';
  const indeterminate = unknownTotal ? ' indeterminate' : '';
  return `<div class="file-row">
    <span class="file-kind ${file.kind}">${kindLabel}</span>
    <div class="file-main">
      <div class="file-top">
        <span class="file-name" title="${esc(file.savedPath ?? file.url)}">${esc(displayName)}</span>
        <span class="file-meta muted small">${esc(meta.join(' · '))}</span>
      </div>
      <div class="file-progress-line">
        <div class="progress"><div class="progress-bar ${barClass}${indeterminate}" style="width:${unknownTotal ? 100 : pct}%"></div></div>
        <span class="file-bytes">${esc(bytesText)}${file.status === 'downloading' && file.totalBytes ? ` · ${pct}%` : ''}</span>
        <span class="file-status ${file.status}">${FILE_STATUS_LABEL[file.status] ?? file.status}</span>
      </div>
      ${file.error ? `<div class="file-error">${esc(file.error)}</div>` : ''}
    </div>
  </div>`;
}

function renderTask(task: DownloadTask): string {
  const title = task.screenName ? `@${esc(task.screenName)}` : `推文 ${esc(task.tweetId)}`;
  const sourceTag = task.source ? `<span class="tag source">${esc(SOURCE_LABELS[task.source] ?? task.source)}</span>` : '';
  const timeText = `开始 ${formatTime(task.createdAt)}${task.finishedAt ? ` · 结束 ${formatTime(task.finishedAt)}` : ''}`;
  const files = task.files.map(renderFile).join('');
  const warnings = task.warnings.map((w) => `<div class="task-warning">⚠ ${esc(w)}</div>`).join('');
  let errorLine = '';
  if (task.status === 'failed' && task.files.length === 0) {
    errorLine = `<div class="task-error">✕ ${esc(task.error ?? '解析失败')}</div>`;
  } else if (task.status === 'partial' && task.error) {
    errorLine = `<div class="task-warning">⚠ ${esc(task.error)}</div>`;
  }
  return `<div class="task ${task.status}">
    <div class="task-head">
      <span class="status-pill ${task.status}">${TASK_STATUS_LABEL[task.status] ?? task.status}</span>
      <span class="task-title">${title}</span>
      ${sourceTag}
      <span class="task-url mono" title="${esc(task.url)}">${esc(task.url)}</span>
      <span class="muted small task-time">${timeText}</span>
    </div>
    ${errorLine}
    ${warnings}
    ${files ? `<div class="files">${files}</div>` : ''}
  </div>`;
}

function renderQueue(tasks: DownloadTask[]): string {
  if (tasks.length === 0) {
    return '<div class="empty">暂无下载任务。提交待下载列表后会在后台自动解析并下载（默认最高清晰度：视频取最高码率 MP4，图片取原图）。</div>';
  }
  return tasks.map(renderTask).join('');
}

function renderFailures(failures: FailureEntry[]): string {
  if (failures.length === 0) return '<div class="empty">暂无失败项。下载或解析失败的推文/文件会记录在这里，不会被静默丢弃。</div>';
  return failures
    .slice()
    .reverse()
    .map((f) => {
      const media = f.mediaIndex !== undefined ? ` <span class="tag">媒体 ${f.mediaIndex}</span>` : '';
      return `<div class="row failure-row">
        <div class="row-main">
          <div class="row-title mono">${esc(f.tweetUrl)}${media}</div>
          <div class="row-sub reason-text">${esc(f.reason)}</div>
          ${f.mediaUrl ? `<div class="row-sub mono dim">${esc(f.mediaUrl)}</div>` : ''}
        </div>
        <span class="muted small">${formatTime(f.at)}</span>
      </div>`;
    })
    .join('');
}

function renderDownload(s: AppSnapshot): void {
  if (changed('pendingCount', s.pending.length)) $('pendingCount').textContent = String(s.pending.length);
  const all = [...s.activeTasks, ...s.finishedTasks];
  if (changed('queueCount', all.length)) $('queueCount').textContent = String(all.length);
  if (changed('failureCount', s.failures.length)) $('failureCount').textContent = String(s.failures.length);
  const hint = `解析并发 ${s.settings.parseConcurrency} · 下载并发 ${s.settings.downloadConcurrency}`;
  if (changed('concurrencyHint', hint)) $('concurrencyHint').textContent = hint;
  if (changed('pendingList', s.pending)) $('pendingList').innerHTML = renderPending(s.pending);
  if (changed('summaryBox', { summary: s.lastSummary, activeCount: s.activeTasks.length })) {
    $('summaryBox').innerHTML = renderSummary(s.lastSummary, s.activeTasks.length);
  }
  if (changed('queueList', all)) $('queueList').innerHTML = renderQueue(all);
  if (changed('failureList', s.failures)) $('failureList').innerHTML = renderFailures(s.failures);
}

function renderSettings(s: AppSnapshot): void {
  const dirEl = $<HTMLInputElement>('setDownloadDir');
  if (document.activeElement !== dirEl && dirEl.value !== s.settings.downloadDir) dirEl.value = s.settings.downloadDir;
  const dirStatus = `当前生效保存目录：${s.settings.downloadDir}`;
  if (changed('dirStatus', dirStatus)) $('dirStatus').textContent = dirStatus;

  const parseSel = $<HTMLSelectElement>('setParseConcurrency');
  if (parseSel.value !== String(s.settings.parseConcurrency)) parseSel.value = String(s.settings.parseConcurrency);
  const dlSel = $<HTMLSelectElement>('setDownloadConcurrency');
  if (dlSel.value !== String(s.settings.downloadConcurrency)) dlSel.value = String(s.settings.downloadConcurrency);

  const intervalEl = $<HTMLInputElement>('setClipInterval');
  if (document.activeElement !== intervalEl && intervalEl.value !== String(s.settings.clipboardIntervalMs)) {
    intervalEl.value = String(s.settings.clipboardIntervalMs);
  }

  const autoIntervalEl = $<HTMLInputElement>('setAutoInterval');
  const autoSeconds = String(s.settings.autoDownloadIntervalMs / 1000);
  if (document.activeElement !== autoIntervalEl && autoIntervalEl.value !== autoSeconds) {
    autoIntervalEl.value = autoSeconds;
  }

  const hotkeyEl = $<HTMLInputElement>('setHotkey');
  const hotkeyText = s.hotkey.accelerator ? formatHotkeyLabel(s.hotkey.accelerator) : '';
  if (document.activeElement !== hotkeyEl && hotkeyEl.value !== hotkeyText) hotkeyEl.value = hotkeyText;
  let hotkeyStatus: string;
  if (!s.hotkey.accelerator) hotkeyStatus = '当前：已禁用（不注册全局快捷键）。';
  else if (s.hotkey.registered) hotkeyStatus = `当前：${formatHotkeyLabel(s.hotkey.accelerator)}（已注册，全局生效）。`;
  else hotkeyStatus = `当前：${formatHotkeyLabel(s.hotkey.accelerator)}（未注册${s.hotkey.error ? `：${s.hotkey.error}` : ''}）。`;
  if (changed('hotkeyStatus', hotkeyStatus)) {
    const el = $('hotkeyStatus');
    el.textContent = hotkeyStatus;
    el.classList.toggle('warn', !s.hotkey.registered && Boolean(s.hotkey.accelerator));
  }

  const loginText = s.login.loggedIn
    ? `已登录 X（会话来源：${s.login.source === 'imported' ? '导入的 Cookie' : '应用内登录窗口'}）。解析时优先携带 Cookie 访问 X 直连解析；如果直连失败会自动回退公开源，并在对应任务的提示中说明。`
    : '未登录。公开推文的视频和图片可以正常下载；受限内容可能无法解析。';
  if (changed('loginStatus', loginText)) {
    const el = $('loginStatus');
    el.textContent = loginText;
    el.classList.toggle('on', s.login.loggedIn);
  }
  const loginButtons = JSON.stringify({ loggedIn: s.login.loggedIn });
  if (changed('loginButtons', loginButtons)) {
    $('logoutBtn').toggleAttribute('disabled', !s.login.loggedIn);
    $('openLoginBtn').textContent = s.login.loggedIn ? '重新登录' : '打开 X 登录窗口';
  }

  const aboutInfo = `XDownload v${s.version}${s.isPackaged ? '（已打包的独立程序）' : '（开发模式）'}`;
  if (changed('aboutInfo', aboutInfo)) $('aboutInfo').textContent = aboutInfo;
  const aboutData = `数据目录：${s.dataDir}　保存目录：${s.downloadDir}`;
  if (changed('aboutData', aboutData)) $('aboutData').textContent = aboutData;
}

function renderLogs(s: AppSnapshot): void {
  const entries = s.logs.slice().reverse().slice(0, 200);
  if (changed('logCount', s.logs.length)) $('logCount').textContent = String(s.logs.length);
  if (!changed('logList', entries.map((e) => e.id).join(','))) return;
  $('logList').innerHTML =
    entries.length === 0
      ? '<div class="empty">暂无日志。</div>'
      : entries
          .map(
            (e) =>
              `<div class="log-row ${e.level}"><span class="log-time">${formatTime(e.at)}</span><span class="log-level">${LOG_LEVEL_LABEL[e.level] ?? e.level}</span><span class="log-msg">${esc(e.message)}</span></div>`,
          )
          .join('');
}

function applySnapshot(s: AppSnapshot): void {
  snapshot = s;
  renderHeader(s);
  renderDownload(s);
  renderSettings(s);
  renderLogs(s);
  if (s.notice && s.notice.id !== lastNoticeId) {
    lastNoticeId = s.notice.id;
    showToast(s.notice.level, s.notice.text);
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function addFromInput(): Promise<void> {
  const el = $<HTMLTextAreaElement>('urlInput');
  const text = el.value;
  if (!text.trim()) {
    showToast('warn', '请输入包含 X/Twitter 推文链接的文本。');
    return;
  }
  const result = await api.addUrls(text);
  if (result.added > 0) el.value = '';
}

async function openDownloadDir(): Promise<void> {
  const result = await api.openDownloadDir();
  if (!result.ok) showToast('warn', result.message);
}

function bindEvents(): void {
  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab ?? 'download'));
  });

  $('loginChip').addEventListener('click', () => {
    switchTab('settings');
    $('loginCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  $('clipEnabled').addEventListener('change', (event) => {
    const enabled = (event.target as HTMLInputElement).checked;
    void api.updateSettings({ clipboardEnabled: enabled });
  });

  $('autoEnabled').addEventListener('change', (event) => {
    const enabled = (event.target as HTMLInputElement).checked;
    void api.updateSettings({ autoDownloadEnabled: enabled });
  });

  $('submitBtn').addEventListener('click', () => void api.submitPending());
  $('submitPendingBtn').addEventListener('click', () => void api.submitPending());

  $('addBtn').addEventListener('click', () => void addFromInput());
  $('urlInput').addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void addFromInput();
    }
  });
  $('clearInputBtn').addEventListener('click', () => {
    const el = $<HTMLTextAreaElement>('urlInput');
    el.value = '';
    el.focus();
  });

  $('pendingList').addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-remove]');
    if (target) void api.removePending(target.dataset.remove ?? '');
  });

  $('clearPendingBtn').addEventListener('click', () => void api.clearPending());
  $('clearFailuresBtn').addEventListener('click', () => void api.clearFailures());
  $('clearFinishedBtn').addEventListener('click', () => void api.clearFinishedTasks());

  $('openDirBtn').addEventListener('click', () => void openDownloadDir());
  $('openDirBtnSettings').addEventListener('click', () => void openDownloadDir());

  $('applyDirBtn').addEventListener('click', async () => {
    const el = $<HTMLInputElement>('setDownloadDir');
    const dir = el.value.trim();
    if (!dir) {
      showToast('warn', '请输入保存目录。');
      return;
    }
    const result = await api.updateSettings({ downloadDir: dir });
    if (result.ok) {
      el.value = result.settings.downloadDir;
      el.blur();
    }
  });

  $('browseDirBtn').addEventListener('click', () => void api.chooseDirectory());

  $('setParseConcurrency').addEventListener('change', (event) => {
    void api.updateSettings({ parseConcurrency: Number((event.target as HTMLSelectElement).value) });
  });
  $('setDownloadConcurrency').addEventListener('change', (event) => {
    void api.updateSettings({ downloadConcurrency: Number((event.target as HTMLSelectElement).value) });
  });

  $('applyClipIntervalBtn').addEventListener('click', async () => {
    const el = $<HTMLInputElement>('setClipInterval');
    const n = Number(el.value.trim());
    if (!Number.isFinite(n)) {
      showToast('warn', '请输入 50–2000 之间的毫秒数。');
      return;
    }
    const result = await api.updateSettings({ clipboardIntervalMs: n });
    el.value = String(result.settings.clipboardIntervalMs);
    el.blur();
  });

  $('applyAutoIntervalBtn').addEventListener('click', async () => {
    const el = $<HTMLInputElement>('setAutoInterval');
    const seconds = Number(el.value.trim());
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 300) {
      showToast('warn', '请输入 1–300 之间的秒数。');
      return;
    }
    const result = await api.updateSettings({ autoDownloadIntervalMs: Math.round(seconds * 1000) });
    el.value = String(result.settings.autoDownloadIntervalMs / 1000);
    el.blur();
  });

  $('applyHotkeyBtn').addEventListener('click', async () => {
    const el = $<HTMLInputElement>('setHotkey');
    const value = el.value.trim();
    const result = await api.updateSettings({ hotkey: value });
    el.value = result.settings.hotkey ? formatHotkeyLabel(result.settings.hotkey) : '';
    el.blur();
  });
  $('disableHotkeyBtn').addEventListener('click', async () => {
    await api.updateSettings({ hotkey: '' });
    const el = $<HTMLInputElement>('setHotkey');
    el.value = '';
    el.blur();
  });

  $('openLoginBtn').addEventListener('click', () => {
    showToast('info', '已打开 X 登录窗口，请在弹出的窗口中完成登录（检测到完整会话后窗口会自动关闭）。');
    void api.openLogin();
  });
  $('logoutBtn').addEventListener('click', () => void api.logout());

  $('importCookieBtn').addEventListener('click', async () => {
    const el = $<HTMLTextAreaElement>('importCookieInput');
    const text = el.value.trim();
    if (!text) {
      showToast('warn', '请粘贴包含 auth_token 与 ct0 的 Cookie 内容。');
      return;
    }
    const result = await api.importCookies(text);
    if (result.ok) el.value = '';
  });

  $('openLogFileBtn').addEventListener('click', async () => {
    const result = await api.openLogFile();
    if (!result.ok) showToast('warn', result.message);
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

async function init(): Promise<void> {
  bindEvents();
  api.onSnapshot((s) => applySnapshot(s));
  try {
    applySnapshot(await api.getSnapshot());
  } catch (err) {
    showToast('error', `无法获取应用状态：${err instanceof Error ? err.message : String(err)}`);
  }
}

void init();
