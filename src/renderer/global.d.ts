import type { XDownloadApi } from '../shared/api';

declare global {
  interface Window {
    xdownload: XDownloadApi;
  }
}

export {};
