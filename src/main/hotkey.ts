import { globalShortcut } from 'electron';
import { errorMessage } from '../core/errors';
import { formatHotkey } from '../core/settings';
import type { HotkeyState, LogLevel } from '../core/types';

/**
 * Registers the single global shortcut used to submit the pending list.
 * An empty accelerator means "disabled".
 */
export class HotkeyService {
  private state: HotkeyState = { accelerator: '', registered: false };
  private current = '';
  private disposed = false;

  constructor(
    private readonly onTrigger: () => void,
    private readonly log: (level: LogLevel, message: string) => void,
  ) {}

  getState(): HotkeyState {
    return { ...this.state };
  }

  /** Apply a new accelerator ('' disables). Returns the resulting state. */
  apply(accelerator: string): HotkeyState {
    if (this.disposed) return this.getState();
    const previous = this.current;
    if (accelerator === previous && this.state.registered) return this.getState();
    if (previous) {
      try {
        globalShortcut.unregister(previous);
      } catch {
        /* ignore */
      }
    }
    this.current = '';
    this.state = { accelerator, registered: false };
    if (!accelerator) {
      this.log('info', '全局快捷键已禁用。');
      return this.getState();
    }
    try {
      const ok = globalShortcut.register(accelerator, () => {
        try {
          this.onTrigger();
        } catch (err) {
          this.log('error', `全局快捷键回调出错：${errorMessage(err)}`);
        }
      });
      if (ok) {
        this.current = accelerator;
        this.state = { accelerator, registered: true };
        this.log('success', `全局快捷键已注册：${formatHotkey(accelerator)}`);
      } else {
        this.state = {
          accelerator,
          registered: false,
          error: `快捷键 ${formatHotkey(accelerator)} 注册失败（可能已被其他程序占用）`,
        };
        this.log('warn', this.state.error ?? '快捷键注册失败');
      }
    } catch (err) {
      this.state = {
        accelerator,
        registered: false,
        error: `快捷键 ${formatHotkey(accelerator)} 注册异常：${errorMessage(err)}`,
      };
      this.log('warn', this.state.error ?? '快捷键注册异常');
    }
    return this.getState();
  }

  dispose(): void {
    this.disposed = true;
    if (this.current) {
      try {
        globalShortcut.unregister(this.current);
      } catch {
        /* ignore */
      }
      this.current = '';
    }
    this.state = { accelerator: this.state.accelerator, registered: false };
  }
}
