import { EventEmitter } from 'node:events';
import * as sync from 'node:fs';
import { describe, expect, it, vi } from 'vite-plus/test';
import { diskWatch } from './disk.ts';
import type { Watcher, WatchEvent } from '../file-calls/file-calls.ts';

// node's watch, at the boundary: no test watches the real disk.
vi.mock('node:fs', async (real) => ({
  ...(await real<typeof import('node:fs')>()),
  watch: vi.fn<() => Watcher>(() =>
    Object.assign(new EventEmitter(), { close: vi.fn<() => void>() }),
  ),
}));

describe("the disk's watch", () => {
  it("is node's own watch, which gives each name as text", () => {
    const heard = vi.fn<(event: WatchEvent, file: string | null) => void>();
    const watcher = diskWatch('/work', { recursive: true }, heard);
    expect(sync.watch).toHaveBeenCalledWith('/work', { recursive: true, encoding: 'utf8' }, heard);
    expect(watcher).toBe(vi.mocked(sync.watch).mock.results[0]?.value);
  });
});
