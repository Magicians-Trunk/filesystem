/**
 * The channel between a page and its sync worker, in memory they share. The page writes a call, and
 * waits for the answer. The worker answers one call at a time, and moves a counter on at each step
 * of its work. So the page gives up only on a worker that shows no sign of work, never takes a late
 * answer as the answer to another call, and refuses a call at once while the worker is still on the
 * one before it.
 */
import { refused } from '../file-calls/node-refusals.ts';
import { errorOf } from './sync-answers.ts';
import type { Refusal } from './sync-answers.ts';

/** A value that crosses the channel as JSON. */
export type Wired = string | number | boolean | null | Wired[] | { [key: string]: Wired };

/** What crosses the channel: a value as JSON, and bytes beside it, such as a file's. */
export interface Carried<Value extends Wired = Wired> {
  value: Value;
  bytes?: Uint8Array;
}

/**
 * The bytes that cross the channel at most. A file's read or write crosses it whole, so it caps the
 * file that the sync form takes: a larger one is refused with `EFBIG`.
 */
export const CHANNEL_BYTES = 64 * 1024 * 1024;

/**
 * How long the page waits for a sign of work, before it refuses the call with `ETIMEDOUT`. A worker
 * that works on a call shows a sign at each step, such as each file of a folder it moves, so a long
 * call goes on. The page stops while it waits, so this is the longest it stops for a worker that is
 * stuck: long enough for one step, a read of the largest file that the channel takes from a slow
 * disk, and short enough that a stuck worker shows as an error, not as a page that does not answer.
 */
export const ANSWER_WAIT_MS = 10_000;

/** The longest message of a worker's failure that crosses, where the whole one is too large. */
export const REFUSAL_WORDS = 1024;

/** The words at the start of the shared memory, by their place. */
const STATE = 0;
const STEPS = 1;
const LENGTH = 2;
/** Where what crosses starts, after the words. */
const HEADER_BYTES = 16;
/** The bytes that give the length of the JSON. */
const JSON_LENGTH_BYTES = 4;

/** What the channel is doing, in its first word. */
const IDLE = 0;
const ASKED = 1;
const ANSWERED = 2;
const CLOSED = 3;
/** The worker failed: the shared memory holds its refusal, and each call refuses with it. */
const BROKEN = 4;

/** What crosses, as bytes: the JSON's length, the JSON, then the bytes beside it. */
function encode({ value, bytes }: Carried): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(value));
  const encoded = new Uint8Array(JSON_LENGTH_BYTES + json.length + (bytes?.length ?? 0));
  new DataView(encoded.buffer).setUint32(0, json.length);
  encoded.set(json, JSON_LENGTH_BYTES);
  encoded.set(bytes ?? [], JSON_LENGTH_BYTES + json.length);
  return encoded;
}

/**
 * What crossed, from its bytes, as the value that the other end wrote: the page and the worker are
 * both this package, so each reads what the other wrote by the same calls' types.
 */
function decode<Value extends Wired>(encoded: Uint8Array): Carried<Value> {
  const jsonLength = new DataView(encoded.buffer).getUint32(0);
  const json = encoded.subarray(JSON_LENGTH_BYTES, JSON_LENGTH_BYTES + jsonLength);
  const value: Value = JSON.parse(new TextDecoder().decode(json));
  const bytes = encoded.slice(JSON_LENGTH_BYTES + jsonLength);
  return bytes.length === 0 ? { value } : { value, bytes };
}

/** The words and the bytes of the shared memory. */
const viewsOf = (buffer: SharedArrayBuffer) => ({
  words: new Int32Array(buffer, 0, HEADER_BYTES / Int32Array.BYTES_PER_ELEMENT),
  bytes: new Uint8Array(buffer, HEADER_BYTES),
});

/** Writes what crosses into the shared memory: false where it does not fit. */
function write(buffer: SharedArrayBuffer, carried: Carried): boolean {
  const { words, bytes } = viewsOf(buffer);
  const encoded = encode(carried);
  if (encoded.length > bytes.length) {
    return false;
  }
  bytes.set(encoded);
  Atomics.store(words, LENGTH, encoded.length);
  return true;
}

/** What the shared memory holds now. */
function read<Value extends Wired>(buffer: SharedArrayBuffer): Carried<Value> {
  const { words, bytes } = viewsOf(buffer);
  return decode<Value>(bytes.slice(0, Atomics.load(words, LENGTH)));
}

/** The page's end of the channel. */
export class SyncChannel {
  readonly buffer: SharedArrayBuffer;
  private readonly words: Int32Array;

  /** A channel that carries up to `CHANNEL_BYTES` each way, in memory shared with the worker. */
  constructor() {
    this.buffer = new SharedArrayBuffer(HEADER_BYTES + CHANNEL_BYTES);
    this.words = viewsOf(this.buffer).words;
  }

  /**
   * Asks the worker, and waits for its answer. `call` and `path` name the call in each refusal: a
   * closed channel (`EPIPE`, with the worker's failure as its cause where the worker failed), a
   * worker still on a call that ran out of time (`EBUSY`), a call too large for the channel
   * (`EFBIG`), and no sign of work for `ANSWER_WAIT_MS` (`ETIMEDOUT`).
   */
  ask<Answer extends Wired>(call: string, path: string, carried: Carried): Carried<Answer> {
    this.refuseUnready(call, path);
    if (!write(this.buffer, carried)) {
      throw refused('EFBIG', call, path);
    }
    Atomics.store(this.words, STATE, ASKED);
    Atomics.notify(this.words, STATE);
    let steps = Atomics.load(this.words, STEPS);
    let deadline = Date.now() + ANSWER_WAIT_MS;
    while (Atomics.load(this.words, STATE) === ASKED) {
      const now = Date.now();
      const stepped = Atomics.load(this.words, STEPS);
      if (stepped !== steps) {
        [steps, deadline] = [stepped, now + ANSWER_WAIT_MS];
      } else if (now > deadline) {
        throw refused('ETIMEDOUT', call, path);
      }
    }
    this.refuseUnready(call, path);
    return read<Answer>(this.buffer);
  }

  /** Closes the channel: the worker stops, and each call after this one refuses. */
  close(): void {
    Atomics.store(this.words, STATE, CLOSED);
    Atomics.notify(this.words, STATE);
  }

  /** Refuses a call on a closed or broken channel, or while the worker is still on a call. */
  private refuseUnready(call: string, path: string) {
    const state = Atomics.load(this.words, STATE);
    if (state === CLOSED) {
      throw refused('EPIPE', call, path);
    }
    if (state === BROKEN) {
      const cause = errorOf(read<Refusal>(this.buffer).value);
      throw Object.assign(refused('EPIPE', call, path), { cause });
    }
    if (state === ASKED) {
      throw refused('EBUSY', call, path);
    }
  }
}

/** Waits in the worker until the page asks, or closes the channel: whether it asked. */
export function waitForCall(buffer: SharedArrayBuffer): boolean {
  const { words } = viewsOf(buffer);
  let state = Atomics.load(words, STATE);
  while (state === IDLE || state === ANSWERED) {
    Atomics.wait(words, STATE, state);
    state = Atomics.load(words, STATE);
  }
  return state === ASKED;
}

/** The call that the page asked, as the worker reads it. */
export const takeCall = <Asked extends Wired>(buffer: SharedArrayBuffer) => read<Asked>(buffer);

/** Shows the page that the worker is still at work on its call. */
export function stepOn(buffer: SharedArrayBuffer): void {
  Atomics.add(viewsOf(buffer).words, STEPS, 1);
}

/**
 * Gives the page the worker's answer, or what `tooLarge` gives where the answer does not fit. An
 * answer to a channel that the page closed meanwhile goes nowhere.
 */
export function giveAnswer<Asked extends Wired>(
  buffer: SharedArrayBuffer,
  asked: Carried<Asked>,
  answered: Carried,
  tooLarge: (asked: Carried<Asked>) => Carried,
): void {
  const { words } = viewsOf(buffer);
  if (Atomics.load(words, STATE) !== ASKED) {
    return;
  }
  if (!write(buffer, answered)) {
    write(buffer, tooLarge(asked));
  }
  if (Atomics.compareExchange(words, STATE, ASKED, ANSWERED) === ASKED) {
    Atomics.notify(words, STATE);
  }
}

/** Answers the page's call in the worker, with what `answer` gives. */
export async function answerCall<Asked extends Wired>(
  buffer: SharedArrayBuffer,
  answer: (asked: Carried<Asked>) => Promise<Carried>,
  tooLarge: (asked: Carried<Asked>) => Carried,
): Promise<void> {
  const asked = takeCall<Asked>(buffer);
  giveAnswer(buffer, asked, await answer(asked), tooLarge);
}

/**
 * Breaks the channel where the worker fails outside a call's answer: each call that waits, and
 * each one after, refuses with `refusal` as its cause.
 */
export function breakChannel(buffer: SharedArrayBuffer, refusal: Refusal): void {
  const { words } = viewsOf(buffer);
  if (Atomics.load(words, STATE) === CLOSED) {
    return;
  }
  if (!write(buffer, { value: refusal })) {
    write(buffer, {
      value: { ...refusal, message: refusal.message.slice(0, REFUSAL_WORDS), info: null },
    });
  }
  Atomics.store(words, STATE, BROKEN);
  Atomics.notify(words, STATE);
}
