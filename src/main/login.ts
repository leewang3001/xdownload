import { BrowserWindow, session, type Session } from 'electron';
import { errorMessage } from '../core/errors';
import { DEFAULT_USER_AGENT } from '../core/sources/resolver';
import type { CookieInfo } from '../core/sources/types';
import type { LoginState, OperationResult } from '../core/types';
import type { LogLevel } from '../core/types';
import { parseCookieTokens, type CookiePair } from '../core/cookies';
import { makeSessionFetch } from './net';
import type { Store } from './store';

export { parseCookieTokens } from '../core/cookies';

const LOGIN_PARTITION = 'persist:x-login';
const LOGIN_URL = 'https://x.com/i/flow/login';
const LOGIN_SUCCESS_DELAY_MS = 600;

type Logger = (level: LogLevel, message: string) => void;

/**
 * Optional X login. The session lives in its own persistent Electron partition so the user's
 * normal browsing cookies are never touched. Cookie values are never logged.
 */
export class LoginService {
  private readonly loginSession: Session;
  private readonly sessionFetch: ReturnType<typeof makeSessionFetch>;
  private source: 'session' | 'imported' | null;
  private loginWindow: BrowserWindow | null = null;

  constructor(
    private readonly store: Store,
    private readonly log: Logger,
  ) {
    this.loginSession = session.fromPartition(LOGIN_PARTITION);
    this.sessionFetch = makeSessionFetch(this.loginSession);
    this.source = store.loadLoginSource();
  }

  private async readCookies(): Promise<CookiePair> {
    try {
      const cookies = await this.loginSession.cookies.get({ url: 'https://x.com' });
      const pair: CookiePair = {};
      for (const cookie of cookies) {
        if (cookie.name === 'auth_token' && cookie.value) pair.authToken = cookie.value;
        if (cookie.name === 'ct0' && cookie.value) pair.ct0 = cookie.value;
      }
      return pair;
    } catch {
      return {};
    }
  }

  async getState(): Promise<LoginState> {
    const pair = await this.readCookies();
    const loggedIn = Boolean(pair.authToken && pair.ct0);
    if (!loggedIn) {
      if (this.source !== null) {
        this.source = null;
        this.store.saveLoginSource(null);
      }
      return { loggedIn: false, hasCt0: Boolean(pair.ct0), source: null };
    }
    if (!this.source) this.source = 'session';
    return { loggedIn: true, hasCt0: true, source: this.source };
  }

  /** Returns the auth info for the resolver, or null when not logged in. */
  async getAuth(): Promise<CookieInfo | null> {
    const pair = await this.readCookies();
    if (!pair.authToken || !pair.ct0) return null;
    return {
      cookieHeader: `auth_token=${pair.authToken}; ct0=${pair.ct0}`,
      csrfToken: pair.ct0,
      fetch: this.sessionFetch,
    };
  }

  /** Opens the X login page in a dedicated window and waits for the session cookies. */
  async openLogin(parent: BrowserWindow | null): Promise<OperationResult> {
    if (this.loginWindow && !this.loginWindow.isDestroyed()) {
      this.loginWindow.focus();
      return { ok: false, message: '登录窗口已打开，请在弹出的窗口中完成登录。' };
    }
    const win = new BrowserWindow({
      width: 1080,
      height: 780,
      parent: parent ?? undefined,
      modal: false,
      show: false,
      title: '登录 X（XDownload）',
      autoHideMenuBar: true,
      backgroundColor: '#0f1419',
      webPreferences: {
        session: this.loginSession,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
      },
    });
    this.loginWindow = win;
    win.webContents.setUserAgent(DEFAULT_USER_AGENT);
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 960,
            height: 720,
            autoHideMenuBar: true,
            webPreferences: { session: this.loginSession, contextIsolation: true, nodeIntegration: false, sandbox: true },
          },
        };
      }
      return { action: 'deny' };
    });

    let finished = false;
    let pollTimer: NodeJS.Timeout | null = null;
    let cookieListener: ((event: Electron.Event, cookie: Electron.Cookie, cause: string, removed: boolean) => void) | null = null;

    return await new Promise<OperationResult>((resolve) => {
      const cleanup = (): void => {
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        if (cookieListener) {
          this.loginSession.cookies.removeListener('changed', cookieListener);
          cookieListener = null;
        }
      };

      const check = async (): Promise<void> => {
        if (finished) return;
        const pair = await this.readCookies();
        if (pair.authToken && pair.ct0) {
          finished = true;
          this.source = 'session';
          this.store.saveLoginSource('session');
          cleanup();
          this.log('success', 'X 登录成功，会话 Cookie 已保存（仅保存在本机登录分区）。');
          setTimeout(() => {
            if (!win.isDestroyed()) win.close();
          }, LOGIN_SUCCESS_DELAY_MS);
          resolve({ ok: true, message: '登录成功，会话已保存。后续解析将优先使用 X 登录会话。' });
        }
      };

      cookieListener = (_event, cookie, _cause, removed) => {
        if (removed) return;
        if (cookie.name === 'auth_token' || cookie.name === 'ct0') void check();
      };
      this.loginSession.cookies.on('changed', cookieListener);
      pollTimer = setInterval(() => void check(), 1000);

      win.once('ready-to-show', () => win.show());
      win.on('closed', () => {
        cleanup();
        if (this.loginWindow === win) this.loginWindow = null;
        if (!finished) {
          finished = true;
          resolve({ ok: false, message: '已关闭登录窗口（未检测到完整的登录会话）。' });
        }
      });
      win.webContents.on('did-fail-load', (_e, code, description, url) => {
        this.log('warn', `登录窗口加载失败：${description}（${code}）${url}`);
      });
      void win.loadURL(LOGIN_URL).catch((err: unknown) => {
        this.log('warn', `登录窗口无法打开：${errorMessage(err)}`);
      });
      // In case cookies already exist in the partition.
      void check();
    });
  }

  /** Imports an auth_token + ct0 cookie pair copied from a browser's Cookie header. */
  async importCookies(input: string): Promise<OperationResult> {
    const tokens = parseCookieTokens(input);
    if (!tokens.authToken) {
      return {
        ok: false,
        message: '未识别到 auth_token。请粘贴包含 auth_token=... 与 ct0=... 的 Cookie 内容（或浏览器 Cookie 请求头）。',
      };
    }
    if (!tokens.ct0) {
      return {
        ok: false,
        message: 'Cookie 中缺少 ct0。请从浏览器开发者工具复制完整的 Cookie 请求头（至少包含 auth_token 与 ct0）。',
      };
    }
    try {
      // Only the dedicated login partition is cleared; normal browsing data is untouched.
      await this.loginSession.clearStorageData({ storages: ['cookies'] });
      const expires = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
      await this.loginSession.cookies.set({
        url: 'https://x.com',
        domain: '.x.com',
        name: 'auth_token',
        value: tokens.authToken,
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'no_restriction',
        expirationDate: expires,
      });
      await this.loginSession.cookies.set({
        url: 'https://x.com',
        domain: '.x.com',
        name: 'ct0',
        value: tokens.ct0,
        path: '/',
        secure: true,
        httpOnly: false,
        sameSite: 'lax',
        expirationDate: expires,
      });
      const pair = await this.readCookies();
      if (pair.authToken !== tokens.authToken || pair.ct0 !== tokens.ct0) {
        return { ok: false, message: '写入登录 Cookie 后校验失败，请重试。' };
      }
      this.source = 'imported';
      this.store.saveLoginSource('imported');
      this.log('success', '已导入 X 登录 Cookie（auth_token、ct0，值不写入日志）。');
      return { ok: true, message: '已导入登录 Cookie，后续解析将优先使用 X 登录会话。' };
    } catch (err) {
      this.log('error', `导入登录 Cookie 失败：${errorMessage(err)}`);
      return { ok: false, message: `导入登录 Cookie 失败：${errorMessage(err)}` };
    }
  }

  async logout(): Promise<OperationResult> {
    try {
      await this.loginSession.clearStorageData({ storages: ['cookies'] });
    } catch {
      /* ignore */
    }
    this.source = null;
    this.store.saveLoginSource(null);
    this.log('info', '已退出登录并清除本应用保存的 X 会话。');
    return { ok: true, message: '已退出登录并清除本应用保存的 X 会话。' };
  }

  dispose(): void {
    if (this.loginWindow && !this.loginWindow.isDestroyed()) this.loginWindow.close();
  }
}
