import { fsa } from 'memfs/lib/fsa/index.js';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { browserFileSystem, WORKER_START_MS } from './browser.ts';
import { WorkerSyncCalls } from './worker-sync-calls.ts';

/**
 * How a fake sync worker answers the page: ready, with an error, not at all, or with a refusal of
 * the post itself, as a browser refuses a start that it can't clone.
 */
type Answer = 'ready' | 'error' | 'none' | 'uncloneable';

/** The browser's refusal of a post that holds what it can't clone. */
const UNCLONEABLE = new DOMException('The folder could not be cloned.', 'DataCloneError');

/** A sync worker as the page sees it, which answers as the test says. */
class FakeWorker extends EventTarget {
  static answer: Answer = 'ready';
  static made: FakeWorker[] = [];
  readonly address: string;
  readonly options: WorkerOptions | undefined;
  readonly started: unknown[] = [];
  readonly terminate = vi.fn<() => void>();

  constructor(address: string, options?: WorkerOptions) {
    super();
    this.address = address;
    this.options = options;
    FakeWorker.made.push(this);
  }

  postMessage(start: unknown) {
    if (FakeWorker.answer === 'uncloneable') {
      throw UNCLONEABLE;
    }
    this.started.push(start);
    if (FakeWorker.answer === 'ready') {
      this.dispatchEvent(new MessageEvent('message', { data: { ready: true } }));
    }
    if (FakeWorker.answer === 'error') {
      this.dispatchEvent(new Event('error'));
    }
  }
}

/** A browser whose origin private file system is a new folder in memory. */
function browserWith(origin = fsa({ mode: 'readwrite' })) {
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => origin.dir } });
  return origin;
}

/** A page that is cross-origin isolated, with sync workers that answer as `answer` says. */
function isolated(answer: Answer) {
  vi.stubGlobal('crossOriginIsolated', true);
  vi.stubGlobal('Worker', FakeWorker);
  FakeWorker.answer = answer;
  FakeWorker.made = [];
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a browser's file system", () => {
  it('is the origin private file system, with no sync form where the page is not isolated', async () => {
    const origin = browserWith();
    const files = await browserFileSystem({ syncWorker: '/sync-worker.js' });
    await files.promises.writeFile('/a.md', 'a');
    expect(origin.core.getLink(['a.md'])).not.toBeNull();
    expect([files.kept, files.sync, files.why, files.whyNoSync?.message]).toEqual([
      'origin private file system',
      undefined,
      undefined,
      'The page is not cross-origin isolated, so it has no sync form.',
    ]);
    files.stop();
  });

  it('is the folder the person picked, in place of the origin private file system', async () => {
    const picked = browserWith();
    const folder = await navigator.storage.getDirectory();
    const origin = browserWith();
    const files = await browserFileSystem({ folder });
    await files.promises.mkdir('/notes');
    expect(files.kept).toBe('picked folder');
    expect(picked.core.getLink(['notes'])).not.toBeNull();
    expect(origin.core.getLink(['notes'])).toBeNull();
  });

  it('refuses a picked folder that is a file', async () => {
    const { dir } = fsa({ mode: 'readwrite' });
    const file = await dir.getFileHandle('a.md', { create: true });
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => file } });
    const folder = await navigator.storage.getDirectory();
    await expect(browserFileSystem({ folder })).rejects.toThrow(
      'a.md is a file, and the file system needs a folder.',
    );
  });

  it('gives its sync form through the sync worker, which it stops', async () => {
    const origin = browserWith();
    isolated('ready');
    const files = await browserFileSystem({ syncWorker: '/sync-worker.js' });
    const [worker] = FakeWorker.made;
    expect(files.sync).toBeInstanceOf(WorkerSyncCalls);
    expect([worker!.address, worker!.options]).toEqual(['/sync-worker.js', { type: 'module' }]);
    expect(worker!.started).toEqual([
      { folder: origin.dir, buffer: expect.any(SharedArrayBuffer) },
    ]);
    files.stop();
    expect(worker!.terminate).toHaveBeenCalledOnce();
    expect(() => files.sync!.statSync('/a.md')).toThrow(expect.objectContaining({ code: 'EPIPE' }));
  });

  it('gives the promise form alone where the sync worker fails to start, and says why', async () => {
    browserWith();
    isolated('error');
    const files = await browserFileSystem({ syncWorker: '/sync-worker.js' });
    expect([files.sync, files.whyNoSync?.message]).toEqual([
      undefined,
      'The sync worker at /sync-worker.js did not load or failed as it started.',
    ]);
    expect(FakeWorker.made[0]!.terminate).toHaveBeenCalledOnce();
    await files.promises.writeFile('/a.md', 'a');
    expect(await files.promises.readFile('/a.md', 'utf8')).toBe('a');
  });

  it('gives the promise form alone where the sync worker does not say it is ready in time', async () => {
    browserWith();
    isolated('none');
    vi.useFakeTimers();
    const made = browserFileSystem({ syncWorker: '/sync-worker.js' });
    await vi.advanceTimersByTimeAsync(WORKER_START_MS);
    const files = await made;
    expect(files.sync).toBeUndefined();
    expect(files.whyNoSync).toMatchObject({ code: 'ETIMEDOUT', path: '/sync-worker.js' });
    expect(FakeWorker.made[0]!.terminate).toHaveBeenCalledOnce();
  });

  it('ends the worker and its wait where the browser refuses to post the start', async () => {
    browserWith();
    isolated('uncloneable');
    vi.useFakeTimers();
    const files = await browserFileSystem({ syncWorker: '/sync-worker.js' });
    expect([files.sync, files.whyNoSync]).toEqual([undefined, UNCLONEABLE]);
    expect(FakeWorker.made[0]!.terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('has no sync form on an isolated page that names no sync worker', async () => {
    browserWith();
    isolated('ready');
    const files = await browserFileSystem();
    expect([files.sync, files.whyNoSync?.message]).toEqual([
      undefined,
      'The page names no sync worker, so it has no sync form.',
    ]);
    expect(FakeWorker.made).toEqual([]);
  });

  it('keeps the files in memory where the browser gives no file system, and says why', async () => {
    vi.stubGlobal('navigator', {});
    const files = await browserFileSystem();
    files.sync!.writeFileSync('/a.md', 'a');
    expect(await files.promises.readFile('/a.md', 'utf8')).toBe('a');
    expect([files.kept, files.why?.message]).toEqual([
      'memory',
      'This browser gives no origin private file system.',
    ]);
    files.stop();
    vi.stubGlobal('navigator', undefined);
    expect((await browserFileSystem()).kept).toBe('memory');
  });

  it("keeps the files in memory where the browser refuses its own, with the browser's error", async () => {
    const denied = new Error('The request is not allowed.');
    vi.stubGlobal('navigator', { storage: { getDirectory: () => Promise.reject(denied) } });
    expect(await browserFileSystem()).toMatchObject({ kept: 'memory', why: denied });
    vi.stubGlobal('navigator', { storage: { getDirectory: () => Promise.reject('no') } });
    expect((await browserFileSystem()).why?.message).toBe('no');
  });
});
