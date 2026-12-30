import { BrowserWindow, app, shell } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runE2E } from './e2e';
import { XDownloadService } from './service';

const argv = process.argv.slice(1);

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

// Optional diagnostic flags (used for automated verification; harmless for normal users):
//   --xdownload-user-data=<dir>            use an isolated data directory
//   --xdownload-multi                      allow multiple instances (skips the single instance lock)
//   --xdownload-diagnostics=<file.json>    write window/runtime diagnostics after startup
//   --xdownload-screenshot=<file.png>      save a screenshot of the window
//   --xdownload-exit-after-diagnostics     quit after writing the diagnostics
//   --xdownload-e2e=<scenario>             run a self-test scenario (clipboard-download | hotkey | auto-download | invalid-and-empty)
//   --xdownload-e2e-report=<file.json>     where the self-test report is written
//   --xdownload-e2e-download-dir=<dir>     download target for the self-test
//   --xdownload-e2e-hold-ms=<ms>           how long the hotkey scenario waits for the external key press
//   --xdownload-e2e-timeout-ms=<ms>        max time to wait for the batch to finish
//   --xdownload-e2e-screenshot-before=<png> screenshot taken while the pending list is populated
const diagnosticsPath = argValue('xdownload-diagnostics');
const screenshotPath = argValue('xdownload-screenshot');
const exitAfterDiagnostics = argv.includes('--xdownload-exit-after-diagnostics');
const allowMultiple = argv.includes('--xdownload-multi');
const userDataOverride = argValue('xdownload-user-data');
const e2eScenario = argValue('xdownload-e2e');
const e2eReportPath = argValue('xdownload-e2e-report') ?? diagnosticsPath;
const e2eDownloadDir = argValue('xdownload-e2e-download-dir');
const e2eHoldMs = Number(argValue('xdownload-e2e-hold-ms') ?? '9000');
const e2eTimeoutMs = Number(argValue('xdownload-e2e-timeout-ms') ?? '180000');
const e2eScreenshotBefore = argValue('xdownload-e2e-screenshot-before');

if (userDataOverride) {
  app.setPath('userData', userDataOverride);
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.xdownload.app');
}

const devServerUrl = process.env.VITE_DEV_SERVER_URL;
let mainWindow: BrowserWindow | null = null;
let service: XDownloadService | null = null;

function focusMainWindow(): void {
  const win = mainWindow;
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
}

async function createWindow(): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    width: 1220,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    show: false,
    backgroundColor: '#0e1116',
    title: 'XDownload',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show();
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    const current = win.webContents.getURL();
    if (url === current) return;
    if (devServerUrl && url.startsWith(devServerUrl)) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  if (devServerUrl) {
    await win.loadURL(devServerUrl);
  } else {
    await win.loadFile(join(__dirname, '../renderer/index.html'));
  }
  return win;
}

async function runDiagnostics(win: BrowserWindow): Promise<void> {
  if (!diagnosticsPath) return;
  const out: Record<string, unknown> = {
    at: new Date().toISOString(),
    pid: process.pid,
    isPackaged: app.isPackaged,
    version: app.getVersion(),
    electron: process.versions.electron,
    node: process.versions.node,
    userData: app.getPath('userData'),
    executable: process.execPath,
  };
  try {
    // Give the renderer time to fetch its first snapshot and paint.
    await new Promise((resolve) => setTimeout(resolve, 2200));
    out.windowCount = BrowserWindow.getAllWindows().length;
    out.visible = win.isVisible();
    out.destroyed = win.isDestroyed();
    if (!win.isDestroyed()) {
      out.bounds = win.getBounds();
      out.title = win.webContents.getTitle();
      out.url = win.webContents.getURL();
    }
    try {
      out.renderer = await win.webContents.executeJavaScript(
        `(() => ({
          hasApi: typeof window.xdownload === 'object' && window.xdownload !== null,
          title: document.title,
          tabs: document.querySelectorAll('.tab-btn').length,
          pendingListExists: Boolean(document.getElementById('pendingList')),
          bodyText: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 500),
        }))()`,
      );
    } catch (err) {
      out.rendererError = String(err);
    }
    if (service) {
      try {
        const snapshot = await service.getSnapshot();
        out.snapshot = {
          downloadDir: snapshot.downloadDir,
          clipboard: snapshot.clipboard,
          hotkey: snapshot.hotkey,
          login: snapshot.login,
          pendingCount: snapshot.pending.length,
          isPackaged: snapshot.isPackaged,
          dataDir: snapshot.dataDir,
          recentLogs: snapshot.logs.slice(-10).map((entry) => entry.message),
        };
      } catch (err) {
        out.snapshotError = String(err);
      }
    }
    if (screenshotPath && !win.isDestroyed()) {
      try {
        const image = await win.webContents.capturePage();
        const png = image.toPNG();
        mkdirSync(dirname(screenshotPath), { recursive: true });
        writeFileSync(screenshotPath, png);
        out.screenshot = screenshotPath;
        out.screenshotBytes = png.length;
      } catch (err) {
        out.screenshotError = String(err);
      }
    }
  } catch (err) {
    out.diagnosticsError = String(err);
  }
  try {
    mkdirSync(dirname(diagnosticsPath), { recursive: true });
    writeFileSync(diagnosticsPath, JSON.stringify(out, null, 2), 'utf8');
  } catch {
    /* ignore */
  }
  if (exitAfterDiagnostics) {
    service?.dispose();
    app.quit();
  }
}

async function bootstrap(): Promise<void> {
  await app.whenReady();

  service = new XDownloadService({
    dataDir: app.getPath('userData'),
    homedir: app.getPath('home'),
    version: app.getVersion(),
    isPackaged: app.isPackaged,
  });

  mainWindow = await createWindow();
  service.setWindow(mainWindow);
  await service.start();

  if (e2eScenario && e2eReportPath) {
    void runE2E(mainWindow, service, {
      scenario: e2eScenario,
      downloadDir: e2eDownloadDir,
      holdMs: Number.isFinite(e2eHoldMs) && e2eHoldMs > 0 ? e2eHoldMs : 9000,
      timeoutMs: Number.isFinite(e2eTimeoutMs) && e2eTimeoutMs > 0 ? e2eTimeoutMs : 180000,
      reportPath: e2eReportPath,
      screenshotPath,
      screenshotBeforePath: e2eScreenshotBefore,
    });
  } else if (diagnosticsPath) {
    void runDiagnostics(mainWindow);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow().then(async (win) => {
        mainWindow = win;
        service?.setWindow(win);
        if (diagnosticsPath) void runDiagnostics(win);
      });
    }
  });

  app.on('second-instance', () => focusMainWindow());
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  service?.dispose();
});

process.on('uncaughtException', (err) => {
  try {
    service?.log('error', `主进程未捕获异常：${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  } catch {
    /* ignore */
  }
});

if (allowMultiple) {
  void bootstrap();
} else {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    void bootstrap().catch((err: unknown) => {
      try {
        service?.log('error', `启动失败：${err instanceof Error ? err.stack ?? err.message : String(err)}`);
      } catch {
        /* ignore */
      }
      app.quit();
    });
  }
}
