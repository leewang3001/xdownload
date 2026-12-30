import { contextBridge, ipcRenderer } from 'electron';
import type { AddResult, AppSnapshot, OperationResult, SubmitResult } from '../core/types';
import type { ChooseDirResult, ClearResult, SettingsUpdateResult, XDownloadApi } from '../shared/api';

const api: XDownloadApi = {
  getSnapshot: () => ipcRenderer.invoke('app:snapshot') as Promise<AppSnapshot>,
  onSnapshot: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: AppSnapshot): void => listener(snapshot);
    ipcRenderer.on('app:snapshot', handler);
    return () => {
      ipcRenderer.removeListener('app:snapshot', handler);
    };
  },
  addUrls: (text) => ipcRenderer.invoke('pending:add', text) as Promise<AddResult>,
  removePending: (tweetId) => ipcRenderer.invoke('pending:remove', tweetId) as Promise<OperationResult>,
  clearPending: () => ipcRenderer.invoke('pending:clear') as Promise<ClearResult>,
  submitPending: () => ipcRenderer.invoke('pending:submit') as Promise<SubmitResult>,
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch) as Promise<SettingsUpdateResult>,
  chooseDirectory: () => ipcRenderer.invoke('settings:chooseDir') as Promise<ChooseDirResult>,
  openDownloadDir: () => ipcRenderer.invoke('app:openDownloadDir') as Promise<OperationResult>,
  openLogFile: () => ipcRenderer.invoke('app:openLogFile') as Promise<OperationResult>,
  openLogin: () => ipcRenderer.invoke('login:open') as Promise<OperationResult>,
  importCookies: (text) => ipcRenderer.invoke('login:import', text) as Promise<OperationResult>,
  logout: () => ipcRenderer.invoke('login:logout') as Promise<OperationResult>,
  clearFailures: () => ipcRenderer.invoke('failures:clear') as Promise<ClearResult>,
  clearFinishedTasks: () => ipcRenderer.invoke('tasks:clearFinished') as Promise<ClearResult>,
};

contextBridge.exposeInMainWorld('xdownload', api);
