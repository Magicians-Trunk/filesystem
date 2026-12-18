import { fsa } from 'memfs/lib/fsa/index.js';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { serveFolder } from './sync-serve.ts';
import type { SyncWorkerStart } from './sync-serve.ts';

vi.mock('./sync-serve.ts', () => ({
  serveFolder: vi.fn<typeof serveFolder>(async () => undefined),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the sync worker', () => {
  it('says it is ready, then serves the folder that the page sends', async () => {
    const posted = vi.fn<(message: unknown, options: object) => void>();
    const listen =
      vi.fn<(type: string, listener: (event: { data: SyncWorkerStart }) => void) => void>();
    vi.stubGlobal('postMessage', posted);
    vi.stubGlobal('addEventListener', listen);
    await import('./sync-worker.ts');
    const [type, onStart] = listen.mock.calls[0]!;
    const start: SyncWorkerStart = {
      folder: Object(fsa({ mode: 'readwrite' }).dir),
      buffer: new SharedArrayBuffer(1),
    };
    onStart({ data: start });
    expect(type).toBe('message');
    expect(posted).toHaveBeenCalledWith({ ready: true }, { transfer: [] });
    expect(serveFolder).toHaveBeenCalledWith(start);
  });
});
