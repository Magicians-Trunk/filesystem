import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  ANSWER_WAIT_MS,
  answerCall,
  CHANNEL_BYTES,
  breakChannel,
  giveAnswer,
  REFUSAL_WORDS,
  stepOn,
  SyncChannel,
  takeCall,
  waitForCall,
} from './sync-channel.ts';
import { refusalOf } from './sync-answers.ts';
import type { Carried } from './sync-channel.ts';

/** An answer that names what it answers. */
const echoed = async ({ value }: Carried): Promise<Carried> => ({ value: { answer: value } });
/** The refusal that a worker gives where its answer is too large. */
const tooLarge = (): Carried => ({ value: 'too large' });

/**
 * The page's clock, which moves on `step` at each look, and the worker, which does what `worker`
 * says at each look. So the worker works while the page waits, on the test's own thread, and no
 * test waits on time.
 */
function clock(step: number, worker: (look: number) => void = () => undefined) {
  let [now, look] = [0, 0];
  return vi.spyOn(Date, 'now').mockImplementation(() => {
    worker(look);
    look += 1;
    now += step;
    return now;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the sync channel', () => {
  it("gives the page the worker's answer, with the bytes beside it", () => {
    const channel = new SyncChannel();
    clock(1, () => {
      const asked = takeCall(channel.buffer);
      giveAnswer(
        channel.buffer,
        asked,
        { value: { answer: asked.value }, bytes: asked.bytes },
        tooLarge,
      );
    });
    const bytes = new Uint8Array([1, 2]);
    expect(channel.ask('readFile', '/a.md', { value: 'read', bytes })).toEqual({
      value: { answer: 'read' },
      bytes,
    });
  });

  it('refuses a call when the worker shows no sign of work in time', () => {
    const channel = new SyncChannel();
    const now = clock(ANSWER_WAIT_MS / 4);
    expect(() => channel.ask('stat', '/a.md', { value: 'stat' })).toThrow(
      expect.objectContaining({ code: 'ETIMEDOUT', syscall: 'stat', path: '/a.md' }),
    );
    expect(now).toHaveBeenCalledTimes(6);
  });

  it('waits on while the worker is at work, however long the call takes', () => {
    const channel = new SyncChannel();
    const now = clock(ANSWER_WAIT_MS / 2, (look) => {
      if (look < 40) {
        stepOn(channel.buffer);
      } else {
        giveAnswer(channel.buffer, takeCall(channel.buffer), { value: 'moved' }, tooLarge);
      }
    });
    expect(channel.ask('rename', '/a', { value: 'rename' })).toEqual({ value: 'moved' });
    expect(now).toHaveBeenCalledTimes(41);
  });

  it('gives up on a worker that stops working, a time limit after its last sign of work', () => {
    const channel = new SyncChannel();
    const now = clock(ANSWER_WAIT_MS / 2, (look) => {
      if (look < 5) {
        stepOn(channel.buffer);
      }
    });
    expect(() => channel.ask('rename', '/a', { value: 'rename' })).toThrow(
      expect.objectContaining({ code: 'ETIMEDOUT' }),
    );
    expect(now).toHaveBeenCalledTimes(8);
  });

  it('refuses the next call at once while the worker is still on one', () => {
    const channel = new SyncChannel();
    clock(ANSWER_WAIT_MS + 1);
    expect(() => channel.ask('stat', '/a.md', { value: 'first' })).toThrow(
      expect.objectContaining({ code: 'ETIMEDOUT' }),
    );
    expect(() => channel.ask('stat', '/b.md', { value: 'second' })).toThrow(
      expect.objectContaining({ code: 'EBUSY', path: '/b.md' }),
    );
  });

  it('never takes a late answer as the answer to the next call', async () => {
    const channel = new SyncChannel();
    clock(ANSWER_WAIT_MS + 1);
    expect(() => channel.ask('stat', '/a.md', { value: 'first' })).toThrow(
      expect.objectContaining({ code: 'ETIMEDOUT' }),
    );
    const answer = vi.fn<typeof echoed>(echoed);
    await answerCall(channel.buffer, answer, tooLarge);
    expect(answer).toHaveBeenCalledWith({ value: 'first' });
    expect(() => channel.ask('stat', '/b.md', { value: 'second' })).toThrow(
      expect.objectContaining({ code: 'ETIMEDOUT', path: '/b.md' }),
    );
  });

  it('refuses a call too large for it, and takes the next one', () => {
    const channel = new SyncChannel();
    const bytes = new Uint8Array(CHANNEL_BYTES);
    expect(() => channel.ask('writeFile', '/a.md', { value: 'write', bytes })).toThrow(
      expect.objectContaining({ code: 'EFBIG', syscall: 'writeFile' }),
    );
    clock(1, () => giveAnswer(channel.buffer, takeCall(channel.buffer), { value: 'ok' }, tooLarge));
    expect(channel.ask('stat', '/a.md', { value: 'stat' })).toEqual({ value: 'ok' });
  });

  it('gives the page the refusal of an answer too large for it, with no bytes', () => {
    const channel = new SyncChannel();
    const refusal = vi.fn<typeof tooLarge>(tooLarge);
    clock(1, () => {
      const asked = takeCall(channel.buffer);
      giveAnswer(
        channel.buffer,
        asked,
        { value: 'read', bytes: new Uint8Array(CHANNEL_BYTES) },
        refusal,
      );
    });
    const bytes = new Uint8Array([1]);
    expect(channel.ask('readFile', '/a.md', { value: 'r', bytes })).toEqual({ value: 'too large' });
    expect(refusal).toHaveBeenCalledWith({ value: 'r', bytes });
  });

  it('closes: each call after refuses, the worker stops, and a late answer goes nowhere', async () => {
    const channel = new SyncChannel();
    clock(ANSWER_WAIT_MS + 1);
    expect(() => channel.ask('stat', '/a.md', { value: 'stat' })).toThrow(
      expect.objectContaining({ code: 'ETIMEDOUT' }),
    );
    expect(waitForCall(channel.buffer)).toBe(true);
    channel.close();
    await answerCall(channel.buffer, echoed, tooLarge);
    breakChannel(channel.buffer, refusalOf(new Error('late')));
    expect(waitForCall(channel.buffer)).toBe(false);
    expect(() => channel.ask('stat', '/a.md', { value: 'stat' })).toThrow(
      expect.not.objectContaining({ cause: expect.anything() }),
    );
  });

  it("refuses the call that waits, and each after, with the worker's failure as the cause", () => {
    const channel = new SyncChannel();
    const failure = Object.assign(new Error('gone'), { code: 'EIO' });
    clock(1, () => breakChannel(channel.buffer, refusalOf(failure)));
    for (const path of ['/a.md', '/b.md']) {
      expect(() => channel.ask('stat', path, { value: 'stat' })).toThrow(
        expect.objectContaining({
          code: 'EPIPE',
          path,
          cause: expect.objectContaining({ message: 'gone', code: 'EIO' }),
        }),
      );
    }
    expect(waitForCall(channel.buffer)).toBe(false);
  });

  it("cuts the message of a worker's failure too large for it", () => {
    const channel = new SyncChannel();
    const failure = Object.assign(new Error('x'.repeat(CHANNEL_BYTES)), { info: { code: 'EIO' } });
    breakChannel(channel.buffer, refusalOf(failure));
    expect(() => channel.ask('stat', '/a.md', { value: 'stat' })).toThrow(
      expect.objectContaining({
        cause: expect.objectContaining({ message: 'x'.repeat(REFUSAL_WORDS) }),
      }),
    );
  });

  it('waits in the worker until the page calls', () => {
    const channel = new SyncChannel();
    const wait = vi.spyOn(Atomics, 'wait').mockImplementation(() => {
      channel.close();
      return 'ok';
    });
    expect(waitForCall(channel.buffer)).toBe(false);
    expect(wait).toHaveBeenCalledWith(expect.any(Int32Array), 0, 0);
  });
});
