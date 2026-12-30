// Shared domain types for XDownload (pure, no Electron imports).

export type MediaKind = 'video' | 'photo';

export interface ResolvedMedia {
  /** 1-based position of the media item inside the tweet (original order). */
  index: number;
  kind: MediaKind;
  url: string;
  ext: string;
  width?: number;
  height?: number;
  bitrate?: number;
  durationMs?: number;
  thumbnailUrl?: string;
}

export interface ParsedMedia {
  tweetId: string;
  screenName: string;
  items: ResolvedMedia[];
  /** Number of GIF media entries that were skipped (GIF/MP3 are out of scope). */
  skippedGif: number;
  warnings: string[];
}

export type ResolveSourceName = 'x-auth' | 'fxtwitter' | 'x-graphql-guest' | 'vxtwitter';

export interface ResolveOutcome extends ParsedMedia {
  source: ResolveSourceName;
}

export interface PendingItem {
  tweetId: string;
  url: string;
  screenName?: string;
  addedAt: number;
  via: 'clipboard' | 'manual';
}

export type FileStatus = 'pending' | 'downloading' | 'done' | 'failed';

export interface MediaFile {
  id: string;
  index: number;
  kind: MediaKind;
  url: string;
  ext: string;
  width?: number;
  height?: number;
  bitrate?: number;
  status: FileStatus;
  receivedBytes: number;
  totalBytes?: number;
  fileName?: string;
  savedPath?: string;
  error?: string;
  attempts?: number;
}

export type TaskStatus = 'queued' | 'parsing' | 'downloading' | 'done' | 'partial' | 'failed';

export interface DownloadTask {
  id: string;
  batchId: string;
  tweetId: string;
  url: string;
  screenName?: string;
  status: TaskStatus;
  error?: string;
  source?: ResolveSourceName;
  warnings: string[];
  files: MediaFile[];
  createdAt: number;
  finishedAt?: number;
}

export interface FailureEntry {
  id: string;
  batchId: string;
  tweetId: string;
  tweetUrl: string;
  screenName?: string;
  mediaUrl?: string;
  mediaIndex?: number;
  reason: string;
  at: number;
}

export interface BatchSummary {
  batchId: string;
  startedAt: number;
  finishedAt: number;
  totalTasks: number;
  totalFiles: number;
  succeededTasks: number;
  failedTasks: number;
  succeededFiles: number;
  failedFiles: number;
  failures: FailureEntry[];
  warnings: string[];
}

export interface BatchRecord {
  batchId: string;
  startedAt: number;
  taskIds: string[];
  warnings: string[];
  summary?: BatchSummary;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'success';

export interface LogEntry {
  id: number;
  at: number;
  level: LogLevel;
  message: string;
}

export interface Notice {
  id: number;
  at: number;
  level: LogLevel;
  text: string;
}

export interface Settings {
  downloadDir: string;
  clipboardEnabled: boolean;
  clipboardIntervalMs: number;
  autoDownloadEnabled: boolean;
  autoDownloadIntervalMs: number;
  /** Electron accelerator, '' means disabled. */
  hotkey: string;
  parseConcurrency: number;
  downloadConcurrency: number;
}

export interface LoginState {
  loggedIn: boolean;
  hasCt0: boolean;
  source: 'session' | 'imported' | null;
}

export interface HotkeyState {
  accelerator: string;
  registered: boolean;
  error?: string;
}

export interface AppSnapshot {
  version: string;
  settings: Settings;
  pending: PendingItem[];
  /** Active (queued/parsing/downloading) tasks followed by recently finished tasks. */
  activeTasks: DownloadTask[];
  finishedTasks: DownloadTask[];
  batches: BatchRecord[];
  failures: FailureEntry[];
  login: LoginState;
  hotkey: HotkeyState;
  clipboard: { enabled: boolean; intervalMs: number };
  logs: LogEntry[];
  notice: Notice | null;
  downloadDir: string;
  lastSummary: BatchSummary | null;
  isPackaged: boolean;
  dataDir: string;
}

export interface AddResult {
  added: number;
  duplicates: number;
  tweets: number;
  message: string;
}

export type SubmitOrigin = 'button' | 'hotkey' | 'auto';

export interface SubmitResult {
  ok: boolean;
  submitted: number;
  batchId?: string;
  message: string;
  busy: boolean;
}

export interface OperationResult {
  ok: boolean;
  message: string;
}
