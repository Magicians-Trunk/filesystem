/**
 * The disk, in the layer's two forms and its watch: node's own calls, for the desktop and for a
 * command line. Each form is a plain object, since isomorphic-git looks for properties on it that
 * node's module itself does not have.
 */
import * as sync from 'node:fs';
import * as promises from 'node:fs/promises';
import type { FileCalls, FileSyncCalls, Watch, WholeFileSystem } from '../file-calls/file-calls.ts';

/** The disk's promise form, the calls of `node:fs/promises`. */
export const disk: FileCalls = { ...promises };

/** The disk's sync form, the calls of `node:fs`. */
export const diskSync: FileSyncCalls = { ...sync };

/** The disk's watch, node's `fs.watch`, which gives each name as text. */
export const diskWatch: Watch = (path, options, listener) =>
  sync.watch(path, { ...options, encoding: 'utf8' }, listener);

/** The disk in both forms, with its watch. */
export const diskFileSystem: WholeFileSystem = { promises: disk, sync: diskSync, watch: diskWatch };
