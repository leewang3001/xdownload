import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  FileNameAllocator,
  buildMediaBaseName,
  buildMediaFileName,
  cleanExtension,
  isReservedWindowsName,
  sanitizeFileComponent,
} from '../src/core/naming';

describe('sanitizeFileComponent', () => {
  it('strips characters that are invalid on Windows', () => {
    expect(sanitizeFileComponent('a<b>c:d"e/f\\g|h?i*j')).toBe('a_b_c_d_e_f_g_h_i_j');
    expect(sanitizeFileComponent('tab\there\nnewline')).toBe('tab_here_newline');
  });

  it('trims, collapses whitespace and trailing dots/spaces', () => {
    expect(sanitizeFileComponent('  hello   world  ')).toBe('hello world');
    expect(sanitizeFileComponent('name... ')).toBe('name');
  });

  it('falls back for empty or dotted inputs', () => {
    expect(sanitizeFileComponent('', 'x')).toBe('x');
    expect(sanitizeFileComponent('..', 'x')).toBe('x');
    expect(sanitizeFileComponent(undefined, 'user')).toBe('user');
  });

  it('normalises unicode and caps the length', () => {
    expect(sanitizeFileComponent('ＮＡＳＡ')).toBe('NASA');
    expect(sanitizeFileComponent('a'.repeat(200)).length).toBe(60);
  });
});

describe('buildMediaBaseName / buildMediaFileName', () => {
  it('uses the default {screen_name}_{tweet_id}_{media_index} rule', () => {
    expect(buildMediaBaseName({ screenName: 'NASA', tweetId: '2138009661886365950', mediaIndex: 1 })).toBe(
      'NASA_2138009661886365950_1',
    );
    expect(buildMediaFileName({ screenName: 'NASA', tweetId: '2138009661886365950', mediaIndex: 2, ext: 'JPG' })).toBe(
      'NASA_2138009661886365950_2.jpg',
    );
  });

  it('sanitises the screen name and falls back to x', () => {
    expect(buildMediaBaseName({ screenName: undefined, tweetId: '1234567890123456789', mediaIndex: 1 })).toBe(
      'x_1234567890123456789_1',
    );
    expect(buildMediaBaseName({ screenName: 'bad/name', tweetId: '1234567890123456789', mediaIndex: 3 })).toBe(
      'bad_name_1234567890123456789_3',
    );
  });

  it('clamps media index to at least 1', () => {
    expect(buildMediaBaseName({ screenName: 'u', tweetId: '1234567890123456789', mediaIndex: 0 })).toBe(
      'u_1234567890123456789_1',
    );
    expect(buildMediaBaseName({ screenName: 'u', tweetId: '1234567890123456789', mediaIndex: 2.9 })).toBe(
      'u_1234567890123456789_2',
    );
  });

  it('guards reserved device names', () => {
    expect(isReservedWindowsName('CON')).toBe(true);
    expect(isReservedWindowsName('nul.txt')).toBe(true);
    expect(isReservedWindowsName('COM1')).toBe(true);
    expect(isReservedWindowsName('CONSOLE')).toBe(false);
    expect(buildMediaBaseName({ screenName: 'con', tweetId: '1234567890123456789', mediaIndex: 1 })).toBe(
      'con_1234567890123456789_1',
    );
  });

  it('cleans extensions', () => {
    expect(cleanExtension('.MP4')).toBe('mp4');
    expect(cleanExtension('jp g')).toBe('jpg');
    expect(cleanExtension('')).toBe('bin');
  });
});

describe('FileNameAllocator', () => {
  const dir = 'D:\\Downloads\\XDownload';

  it('allocates the base name when free', () => {
    const alloc = new FileNameAllocator(() => false);
    expect(alloc.allocate(dir, 'NASA_1_1', 'jpg')).toBe(join(dir, 'NASA_1_1.jpg'));
  });

  it('never overwrites: appends -2, -3 ... when files exist', () => {
    const existing = new Set([join(dir, 'NASA_1_1.jpg').toLowerCase(), join(dir, 'NASA_1_1-2.jpg').toLowerCase()]);
    const alloc = new FileNameAllocator((p) => existing.has(p.toLowerCase()));
    expect(alloc.allocate(dir, 'NASA_1_1', 'jpg')).toBe(join(dir, 'NASA_1_1-3.jpg'));
    expect(alloc.allocate(dir, 'NASA_1_1', 'jpg')).toBe(join(dir, 'NASA_1_1-4.jpg'));
  });

  it('treats names case-insensitively (Windows semantics)', () => {
    const alloc = new FileNameAllocator((p) => p.toLowerCase() === join(dir, 'nasa_1_1.jpg').toLowerCase());
    expect(alloc.allocate(dir, 'NASA_1_1', 'jpg')).toBe(join(dir, 'NASA_1_1-2.jpg'));
  });

  it('reserves concurrent allocations and can release them', () => {
    const alloc = new FileNameAllocator(() => false);
    const a = alloc.allocate(dir, 'u_1_1', 'mp4');
    const b = alloc.allocate(dir, 'u_1_1', 'mp4');
    const c = alloc.allocate(dir, 'u_1_1', 'mp4');
    expect([a, b, c]).toEqual([
      join(dir, 'u_1_1.mp4'),
      join(dir, 'u_1_1-2.mp4'),
      join(dir, 'u_1_1-3.mp4'),
    ]);
    alloc.release(b);
    expect(alloc.allocate(dir, 'u_1_1', 'mp4')).toBe(join(dir, 'u_1_1-2.mp4'));
    expect(alloc.isReserved(a)).toBe(true);
    alloc.release(a);
    expect(alloc.isReserved(a)).toBe(false);
  });

  it('keeps different extensions independent', () => {
    const alloc = new FileNameAllocator(() => false);
    expect(alloc.allocate(dir, 'u_1_1', 'jpg')).toBe(join(dir, 'u_1_1.jpg'));
    expect(alloc.allocate(dir, 'u_1_1', 'mp4')).toBe(join(dir, 'u_1_1.mp4'));
  });
});
