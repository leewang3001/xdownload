import type { AddResult, AppSnapshot, OperationResult, Settings, SubmitResult } from '../core/types';

export interface SettingsUpdateResult {
  ok: boolean;
  errors: string[];
  message: string;
  settings: Settings;
}

export interface ChooseDirResult extends OperationResult {
  dir?: string;
}

export interface ClearResult {
  removed: number;
}

/** API exposed by the preload script as window.xdownload. */
export interface XDownloadApi {
  getSnapshot(): Promise<AppSnapshot>;
  /** Subscribe to pushed snapshots; returns an unsubscribe function. */
  onSnapshot(listener: (snapshot: AppSnapshot) => void): () => void;
  addUrls(text: string): Promise<AddResult>;
  removePending(tweetId: string): Promise<OperationResult>;
  clearPending(): Promise<ClearResult>;
  submitPending(): Promise<SubmitResult>;
  updateSettings(patch: Record<string, unknown>): Promise<SettingsUpdateResult>;
  chooseDirectory(): Promise<ChooseDirResult>;
  openDownloadDir(): Promise<OperationResult>;
  openLogFile(): Promise<OperationResult>;
  openLogin(): Promise<OperationResult>;
  importCookies(text: string): Promise<OperationResult>;
  logout(): Promise<OperationResult>;
  clearFailures(): Promise<ClearResult>;
  clearFinishedTasks(): Promise<ClearResult>;
}
