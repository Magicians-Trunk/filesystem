/**
 * The script of the sync worker, which a page builds as a module worker and names to
 * `browserFileSystem`. It says it is ready, then answers the page's calls on the folder it is sent.
 * The page waits on it, so the page must be cross-origin isolated.
 */
import { serveFolder } from './sync-serve.ts';
import type { SyncWorkerStart } from './sync-serve.ts';

/**
 * Starts to serve the folder that the page sends. Serving never rejects: where it fails, it breaks
 * the channel, so each of the page's calls refuses with the failure as its cause.
 */
function onStart({ data }: MessageEvent<SyncWorkerStart>) {
  globalThis.postMessage({ ready: true }, { transfer: [] });
  void serveFolder(data);
}

globalThis.addEventListener('message', onStart, { once: true });
