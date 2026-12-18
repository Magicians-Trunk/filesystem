/**
 * The sync worker's end, in a thread of the live check's own process. It serves the calls that the
 * check sends through the channel's memory, on a browser's folder in memory as memfs gives one, or
 * on memfs's own memory file system, which holds links.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { fsa } from 'memfs/lib/fsa/index.js';
import { memoryFileSystem } from '../src/memory/memory.ts';
import { serveCalls, serveFolder } from '../src/sync-worker/sync-serve.ts';

/** What the check sends its server: the channel's memory, and what the server serves. */
interface ServerStart {
  buffer: SharedArrayBuffer;
  over: 'folder' | 'memory';
}

const { buffer, over }: ServerStart = workerData;
parentPort!.postMessage('ready', []);
await (over === 'folder'
  ? serveFolder({ folder: fsa({ mode: 'readwrite' }).dir, buffer })
  : serveCalls(buffer, () => memoryFileSystem().promises));
parentPort!.postMessage('stopped', []);
