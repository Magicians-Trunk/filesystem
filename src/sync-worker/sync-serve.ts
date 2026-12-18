/**
 * The worker's end of the sync form: it makes each call that the page sends of a folder's promise
 * form, one at a time, until the page closes the channel. It shows the page each step of its work.
 * Where it fails outside a call's answer, it breaks the channel, so each call refuses with the
 * failure as its cause.
 */
import { FolderCalls } from '../folder-calls/folder-calls.ts';
import { stepped } from './folder-steps.ts';
import { answerOf, refusalOf, tooLarge } from './sync-answers.ts';
import { answerCall, breakChannel, stepOn, waitForCall } from './sync-channel.ts';
import type { FileCalls } from '../file-calls/file-calls.ts';
import type { BrowserFolder } from '../folder-calls/folder-calls.ts';
import type { Call } from './sync-answers.ts';

/** What the page sends its sync worker to start it: the folder, and the channel's memory. */
export interface SyncWorkerStart {
  folder: BrowserFolder;
  buffer: SharedArrayBuffer;
}

/**
 * Answers the page's calls through the promise form of the file system that `files` makes, until the
 * page closes the channel. It never rejects: where it fails, it breaks the channel with the failure.
 */
export async function serveCalls(buffer: SharedArrayBuffer, files: () => FileCalls): Promise<void> {
  try {
    const answer = answerOf(files());
    while (waitForCall(buffer)) {
      await answerCall<Call>(buffer, answer, tooLarge);
    }
  } catch (thrown) {
    breakChannel(buffer, refusalOf(thrown));
  }
}

/** Answers the page's calls on a folder, and shows the page each step, until it closes the channel. */
export const serveFolder = ({ folder, buffer }: SyncWorkerStart) =>
  serveCalls(buffer, () => new FolderCalls(stepped(folder, () => stepOn(buffer))));
