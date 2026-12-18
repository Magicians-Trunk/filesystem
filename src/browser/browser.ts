/**
 * A browser's own file systems, in the layer's forms, each through memfs's `FsaNodeFs`: a folder
 * that the person picked through the File System Access API, or else the origin private file
 * system. Where the browser gives neither, the files are kept in memory, and the result says why. A
 * page makes one file system, and gives that one to git and to the rest of its code. The sync form
 * goes through the package's sync worker, which needs a cross-origin isolated page. Elsewhere, or
 * where the worker does not start, the file system has its promise form alone, and says why.
 */
import { FolderCalls } from '../folder-calls/folder-calls.ts';
import { memoryFileSystem } from '../memory/memory.ts';
import { refused } from '../file-calls/node-refusals.ts';
import { SyncChannel } from '../sync-worker/sync-channel.ts';
import { WorkerSyncCalls } from './worker-sync-calls.ts';
import type { FileSystem } from '../file-calls/file-calls.ts';
import type { SyncWorkerStart } from '../sync-worker/sync-serve.ts';

/**
 * How long the page waits for its sync worker to say that it is ready: long enough for the worker's
 * script to load on a slow connection, and short enough that a script that never runs shows as an
 * error.
 */
export const WORKER_START_MS = 10_000;

/** Where in a browser the file system is, and how its sync form starts. */
export interface BrowserPlace {
  /** A folder that the person picked. Without one, the origin private file system. */
  folder?: FileSystemDirectoryHandle;
  /**
   * The address of the sync worker's script, which the page builds from
   * `@magicians/filesystem/sync-worker` as a module worker. Without one, there is no sync form.
   */
  syncWorker?: string;
}

/** Where a browser keeps the files. */
export type Kept = 'picked folder' | 'origin private file system' | 'memory';

/** The file system of a browser page, and where it keeps the files. */
export interface BrowserFileSystem extends FileSystem {
  /** Where the browser keeps the files. */
  kept: Kept;
  /**
   * Why the files are kept in memory, where they are: the browser's own refusal of its origin
   * private file system, or that it gives none. Nothing in memory outlasts the page.
   */
  why?: Error;
  /**
   * Why there is no sync form, where there is none: the page is not cross-origin isolated, it names
   * no sync worker, or its sync worker did not start. The promise form works all the same.
   */
  whyNoSync?: Error;
  /** Stops the sync worker, where there is one. Each call of the sync form after it refuses. */
  stop(): void;
}

/** A place in a browser's storage, or why there is none. */
type Place = { kept: Kept; folder: FileSystemDirectoryHandle } | { why: Error };

/** What was thrown, as an error. */
const errorFrom = (thrown: unknown) =>
  thrown instanceof Error ? thrown : new Error(String(thrown));

/** The origin private file system's top folder, or why the browser gives none. */
async function originFolder(): Promise<Place> {
  const storage = globalThis.navigator?.storage;
  if (storage?.getDirectory === undefined) {
    return { why: new Error('This browser gives no origin private file system.') };
  }
  try {
    return { kept: 'origin private file system', folder: await storage.getDirectory() };
  } catch (thrown) {
    return { why: errorFrom(thrown) };
  }
}

/** Starts the sync worker, and waits until it says it is ready, up to `WORKER_START_MS`. */
async function startWorker(address: string, start: SyncWorkerStart): Promise<Worker> {
  const worker = new Worker(address, { type: 'module' });
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const timer = setTimeout(reject, WORKER_START_MS, refused('ETIMEDOUT', 'Worker', address));
  worker.addEventListener('message', () => resolve(), { once: true });
  worker.addEventListener(
    'error',
    () => reject(new Error(`The sync worker at ${address} did not load or failed as it started.`)),
    { once: true },
  );
  try {
    worker.postMessage(start, { transfer: [] });
    await promise;
    return worker;
  } catch (thrown) {
    worker.terminate();
    throw thrown;
  } finally {
    clearTimeout(timer);
  }
}

/** Closes the channel, so each sync call refuses at once, and ends the worker. */
function stopped(channel: SyncChannel, worker: Worker) {
  channel.close();
  worker.terminate();
}

/** The file system of a browser page, in each form the page can give. */
export async function browserFileSystem({
  folder,
  syncWorker,
}: BrowserPlace = {}): Promise<BrowserFileSystem> {
  const place: Place =
    folder === undefined ? await originFolder() : { kept: 'picked folder', folder };
  if ('why' in place) {
    return { ...memoryFileSystem(), kept: 'memory', why: place.why, stop: () => undefined };
  }
  const promises = new FolderCalls(place.folder);
  const alone = (whyNoSync: Error) => ({
    promises,
    kept: place.kept,
    whyNoSync,
    stop: () => undefined,
  });
  if (!globalThis.crossOriginIsolated) {
    return alone(new Error('The page is not cross-origin isolated, so it has no sync form.'));
  }
  if (syncWorker === undefined) {
    return alone(new Error('The page names no sync worker, so it has no sync form.'));
  }
  const channel = new SyncChannel();
  try {
    const worker = await startWorker(syncWorker, { folder: place.folder, buffer: channel.buffer });
    const sync = new WorkerSyncCalls(channel);
    return { promises, sync, kept: place.kept, stop: () => stopped(channel, worker) };
  } catch (thrown) {
    return alone(errorFrom(thrown));
  }
}
