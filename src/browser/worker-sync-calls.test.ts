/**
 * The sync form, over the real channel, to the worker's real answers on a browser's folder in
 * memory. The page's call blocks the test's one thread, so the worker cannot answer while it waits.
 * Each call is made twice: once to learn what the page asks, which the clock gives up on at once,
 * and once more, when the worker's answer, made in between, comes back at the page's first look at
 * the clock. The worker's loop is checked in `../sync-worker/sync-serve.test.ts`, and a real round trip to a
 * worker thread in the live check `live/sync-worker.live.ts`.
 */
import { fsa } from 'memfs/lib/fsa/index.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { FolderCalls } from '../folder-calls/folder-calls.ts';
import { memoryFileSystem } from '../memory/memory.ts';
import { EISDIR_ERRNO } from '../file-calls/node-refusals.ts';
import { answerOf, tooLarge } from '../sync-worker/sync-answers.ts';
import {
  ANSWER_WAIT_MS,
  CHANNEL_BYTES,
  giveAnswer,
  SyncChannel,
  takeCall,
} from '../sync-worker/sync-channel.ts';
import { WorkerSyncCalls } from './worker-sync-calls.ts';
import type { FileCalls } from '../file-calls/file-calls.ts';
import type { Call } from '../sync-worker/sync-answers.ts';
import type { Carried } from '../sync-worker/sync-channel.ts';

/** A sync form over a channel to the worker's answers on `files`. */
function served(files: FileCalls) {
  const channel = new SyncChannel();
  return { channel, calls: new WorkerSyncCalls(channel), answer: answerOf(files) };
}

type Served = ReturnType<typeof served>;

/** Whether the channel gave up on a call that got no answer. */
const isTimedOut = (thrown: unknown) =>
  thrown instanceof Error && Reflect.get(thrown, 'code') === 'ETIMEDOUT';

/** Makes a call of the sync form, with the worker's answer to it (see the top of this file). */
async function synced<Result>(
  { channel, calls, answer }: Served,
  make: (calls: WorkerSyncCalls) => Result,
): Promise<Result> {
  let asked: Carried<Call> | undefined;
  let now = 0;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
    asked ??= takeCall<Call>(channel.buffer);
    return (now += ANSWER_WAIT_MS + 1);
  });
  try {
    make(calls);
  } catch (thrown) {
    if (!isTimedOut(thrown) || asked === undefined) {
      throw thrown;
    }
  }
  const answered = await answer(asked!);
  giveAnswer(channel.buffer, asked!, answered, tooLarge);
  clock.mockImplementation(() => {
    giveAnswer(channel.buffer, takeCall<Call>(channel.buffer), answered, tooLarge);
    return now;
  });
  return make(calls);
}

let folder: Served;

beforeEach(async () => {
  const files = new FolderCalls(fsa({ mode: 'readwrite' }).dir);
  await files.mkdir('/p');
  await files.writeFile('/p/a.md', 'a!');
  folder = served(files);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a browser folder's sync form, over the channel to its worker", () => {
  it('writes and reads files, as text and as bytes', async () => {
    await synced(folder, (calls) =>
      calls.writeFileSync('/p/b.md', new Uint8Array([98]), { mode: 0o644 }),
    );
    await synced(folder, (calls) => calls.writeFileSync('/p/c.md', 'c', 'utf8'));
    await synced(folder, (calls) => calls.writeFileSync('/p/e.md', new Uint8Array()));
    await synced(folder, (calls) => calls.appendFileSync('/p/c.md', '!'));
    expect(await synced(folder, (calls) => calls.readFileSync('/p/a.md', 'utf8'))).toBe('a!');
    expect(await synced(folder, (calls) => calls.readFileSync('/p/b.md'))).toEqual(
      new Uint8Array([98]),
    );
    expect(
      await synced(folder, (calls) => calls.readFileSync('/p/c.md', { encoding: 'utf8' })),
    ).toBe('c!');
    expect(await synced(folder, (calls) => calls.readFileSync('/p/e.md'))).toEqual(
      new Uint8Array(),
    );
  });

  it("gives a file's stats, and the folder's names and entries", async () => {
    const stats = await synced(folder, (calls) => calls.statSync('/p/a.md'));
    expect([stats.size, stats.isFile(), stats.isDirectory(), stats.isSymbolicLink()]).toEqual([
      2,
      true,
      false,
      false,
    ]);
    expect((await synced(folder, (calls) => calls.lstatSync('/p'))).isDirectory()).toBe(true);
    expect(await synced(folder, (calls) => calls.readdirSync('/p'))).toEqual(['a.md']);
    const [entry] = await synced(folder, (calls) =>
      calls.readdirSync('/p', { withFileTypes: true, recursive: true }),
    );
    expect([entry!.name, entry!.parentPath, entry!.isFile(), entry!.isDirectory()]).toEqual([
      'a.md',
      '/p',
      true,
      false,
    ]);
    expect(await synced(folder, (calls) => calls.realpathSync('/p/a.md'))).toBe('/p/a.md');
  });

  it('makes, moves, copies and removes, as the promise form does', async () => {
    expect(await synced(folder, (calls) => calls.mkdirSync('/q/r', { recursive: true }))).toBe(
      '/q',
    );
    expect(await synced(folder, (calls) => calls.mkdirSync('/t'))).toBeUndefined();
    for (const make of [
      (calls: WorkerSyncCalls) => calls.renameSync('/q', '/s'),
      (calls: WorkerSyncCalls) => calls.copyFileSync('/p/a.md', '/s/c.md'),
      (calls: WorkerSyncCalls) => calls.copyFileSync('/p/a.md', '/s/d.md', 0),
      (calls: WorkerSyncCalls) => calls.accessSync('/s/c.md'),
      (calls: WorkerSyncCalls) => calls.chmodSync('/s/c.md', 0o600),
      (calls: WorkerSyncCalls) => calls.unlinkSync('/s/c.md'),
      (calls: WorkerSyncCalls) => calls.rmSync('/s/d.md', { force: true }),
      (calls: WorkerSyncCalls) => calls.rmdirSync('/s/r'),
      (calls: WorkerSyncCalls) => calls.rmSync('/s', { recursive: true }),
      (calls: WorkerSyncCalls) => calls.rmdirSync('/t'),
    ]) {
      expect(await synced(folder, make)).toBeUndefined();
    }
    expect(await synced(folder, (calls) => calls.readdirSync('/'))).toEqual(['p']);
  });

  it("refuses as the promise form does, with each of node's fields", async () => {
    await expect(synced(folder, (calls) => calls.mkdirSync('/p'))).rejects.toMatchObject({
      name: 'Error',
      code: 'EEXIST',
      syscall: 'mkdir',
      path: '/p',
    });
    await expect(synced(folder, (calls) => calls.rmSync('/p'))).rejects.toMatchObject({
      name: 'SystemError',
      message: 'Path is a directory: rm returned EISDIR (is a directory) /p',
      code: 'ERR_FS_EISDIR',
      errno: EISDIR_ERRNO,
      syscall: 'rm',
      path: '/p',
      info: {
        code: 'EISDIR',
        message: 'is a directory',
        path: '/p',
        syscall: 'rm',
        errno: EISDIR_ERRNO,
      },
    });
    await expect(synced(folder, (calls) => calls.readlinkSync('/p/a.md'))).rejects.toMatchObject({
      code: 'EINVAL',
    });
    await expect(
      synced(folder, (calls) => calls.readlinkSync('/p/a.md', { encoding: 'buffer' })),
    ).rejects.toMatchObject({ code: 'EINVAL' });
    await expect(
      synced(folder, (calls) => calls.symlinkSync('/p/a.md', '/p/l')),
    ).rejects.toMatchObject({
      code: 'ENOSYS',
      dest: '/p/l',
    });
  });

  it('refuses a file too large for the channel, either way', async () => {
    const large = new Uint8Array(CHANNEL_BYTES);
    await expect(
      synced(folder, (calls) => calls.writeFileSync('/p/large.md', large)),
    ).rejects.toMatchObject({
      code: 'EFBIG',
      syscall: 'writeFile',
    });
    await synced(folder, (calls) =>
      calls.writeFileSync('/p/half.md', large.subarray(0, CHANNEL_BYTES / 2)),
    );
    await synced(folder, (calls) =>
      calls.appendFileSync('/p/half.md', 'x'.repeat(CHANNEL_BYTES / 2)),
    );
    await expect(synced(folder, (calls) => calls.readFileSync('/p/half.md'))).rejects.toMatchObject(
      {
        code: 'EFBIG',
        syscall: 'readFile',
        path: '/p/half.md',
      },
    );
  });

  it('refuses each call after the page closes the channel', () => {
    folder.channel.close();
    expect(() => folder.calls.statSync('/p')).toThrow(expect.objectContaining({ code: 'EPIPE' }));
  });
});

describe('the sync form, over the channel, of a file system that holds links', () => {
  it("reads links, and writes text with a write's options", async () => {
    const memory = served(memoryFileSystem().promises);
    await synced(memory, (calls) => calls.writeFileSync('/a.md', 'a', { encoding: 'utf8' }));
    await synced(memory, (calls) => calls.symlinkSync('/a.md', '/l'));
    expect(await synced(memory, (calls) => calls.readlinkSync('/l'))).toBe('/a.md');
    expect(
      await synced(memory, (calls) => calls.readlinkSync('/l', { encoding: 'buffer' })),
    ).toEqual(new TextEncoder().encode('/a.md'));
    expect(await synced(memory, (calls) => calls.readFileSync('/l', 'utf8'))).toBe('a');
  });
});
