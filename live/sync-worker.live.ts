/**
 * The sync form with its worker in a thread of its own, as a browser runs it: a real round trip
 * through the shared memory, which the tests make on one thread in turns (see
 * `src/browser/worker-sync-calls.test.ts`). It must show that each call gets its own answer while the
 * worker runs beside the page, and that the worker stops when the page closes the channel. It runs
 * on this computer's node, against a browser's folder in memory as memfs gives one.
 */
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { endAfterCheck } from '@magicians/config/vitest/live-check';
import { describe, expect, it } from 'vite-plus/test';
import { SyncChannel } from '../src/sync-worker/sync-channel.ts';
import { WorkerSyncCalls } from '../src/browser/worker-sync-calls.ts';

/** A sync form over a server in a thread of its own, on a browser's folder or on memfs's memory. */
async function served(over: 'folder' | 'memory') {
  const channel = new SyncChannel();
  const server = new Worker(new URL('sync-server.ts', import.meta.url), {
    workerData: { buffer: channel.buffer, over },
  });
  endAfterCheck(() => server.terminate());
  await once(server, 'message');
  return { channel, server, calls: new WorkerSyncCalls(channel) };
}

describe('the sync form, with its worker in a thread of its own', () => {
  it("answers each call of a browser's folder, and refuses as the promise form does", async () => {
    const { channel, server, calls } = await served('folder');
    calls.mkdirSync('/p');
    calls.writeFileSync('/p/a.md', 'a');
    calls.renameSync('/p', '/q');
    expect(calls.readFileSync('/q/a.md', 'utf8')).toBe('a');
    expect(calls.readdirSync('/')).toEqual(['q']);
    expect(() => calls.rmSync('/q')).toThrow(expect.objectContaining({ code: 'ERR_FS_EISDIR' }));
    const stopped = once(server, 'message');
    channel.close();
    expect(await stopped).toEqual(['stopped']);
    expect(() => calls.statSync('/q')).toThrow(expect.objectContaining({ code: 'EPIPE' }));
  });

  it('reads links where the file system holds them', async () => {
    const { channel, calls } = await served('memory');
    calls.writeFileSync('/a.md', 'a');
    calls.symlinkSync('/a.md', '/l');
    expect(calls.readlinkSync('/l')).toBe('/a.md');
    channel.close();
  });
});
