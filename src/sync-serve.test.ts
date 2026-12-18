import { fsa } from 'memfs/lib/fsa/index.js';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { memoryFileSystem } from './memory.ts';
import { ANSWER_WAIT_MS, stepOn, SyncChannel } from './sync-channel.ts';
import { serveCalls, serveFolder } from './sync-serve.ts';
import type * as Channel from './sync-channel.ts';

/** The channel as it is, with each sign of work that the worker shows seen. */
async function stepsSeen(real: () => Promise<typeof Channel>) {
  const channel = await real();
  return { ...channel, stepOn: vi.fn<typeof channel.stepOn>(channel.stepOn) };
}

vi.mock(import('./sync-channel.ts'), stepsSeen);

/**
 * A call that the page asked and gave up on at once, which the worker then finds waiting. The clock
 * runs out at each look, and moves on with the steps that the worker shows.
 */
function asked(channel: SyncChannel, call: string, args: string[]) {
  let now = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => (now += ANSWER_WAIT_MS + 1));
  expect(() => channel.ask(call, args[0]!, { value: { call, args } })).toThrow(
    expect.objectContaining({ code: 'ETIMEDOUT' }),
  );
}

/** The worker waits for one more call, and the page closes the channel then. */
function closedAtNextWait(channel: SyncChannel) {
  vi.spyOn(Atomics, 'wait').mockImplementation(() => {
    channel.close();
    return 'ok';
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the sync worker's end", () => {
  it("makes the page's calls on the folder, and shows each step, until the page closes", async () => {
    const channel = new SyncChannel();
    const { dir, core } = fsa({ mode: 'readwrite' });
    asked(channel, 'mkdir', ['/made']);
    closedAtNextWait(channel);
    await serveFolder({ folder: Object(dir), buffer: channel.buffer });
    expect(core.getLink(['made'])).not.toBeNull();
    expect(stepOn).toHaveBeenCalledWith(channel.buffer);
  });

  it('breaks the channel with its failure, so each call refuses with it as the cause', async () => {
    const channel = new SyncChannel();
    const failure = Object.assign(new Error('The worker failed.'), { code: 'EIO' });
    await serveCalls(channel.buffer, () => {
      throw failure;
    });
    expect(() => channel.ask('stat', '/a.md', { value: 'stat' })).toThrow(
      expect.objectContaining({
        code: 'EPIPE',
        cause: expect.objectContaining({ message: 'The worker failed.', code: 'EIO' }),
      }),
    );
  });

  it('breaks the channel where it fails between calls, outside an answer', async () => {
    const channel = new SyncChannel();
    asked(channel, 'stat', ['/a.md']);
    vi.spyOn(Atomics, 'compareExchange').mockImplementation(() => {
      throw new RangeError('The memory is gone.');
    });
    const files = memoryFileSystem().promises;
    await serveCalls(channel.buffer, () => files);
    vi.mocked(Atomics.compareExchange).mockRestore();
    expect(() => channel.ask('stat', '/a.md', { value: 'stat' })).toThrow(
      expect.objectContaining({
        code: 'EPIPE',
        cause: expect.objectContaining({ name: 'RangeError', message: 'The memory is gone.' }),
      }),
    );
  });
});
