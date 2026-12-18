/**
 * What the edge over memfs answers in both of the layer's forms: each loose result of memfs in the
 * form node gives it.
 */
import type { IFs } from 'memfs';
import type { FileStats, FolderEntry, WriteOptions } from '../file-calls/file-calls.ts';
import type { Kind } from '../file-calls/node-refusals.ts';

/** The calls of a memfs file system, its in-memory one or one over a browser's folder. */
export type VendorCalls = IFs['promises'];

type VendorStats = Awaited<ReturnType<VendorCalls['stat']>>;
/** A name as memfs gives it, which can be bytes. */
export type VendorName = Awaited<ReturnType<VendorCalls['realpath']>>;
/** An entry as memfs's `readdir` gives it with `withFileTypes`. */
export type VendorEntry = Exclude<Awaited<ReturnType<VendorCalls['readdir']>>[number], VendorName>;

/** A name as text, which memfs can give as bytes. */
export const nameOf = (name: VendorName) => name.toString();

/** A write's options, as memfs takes them. Text is UTF-8 in any form. */
export const writeOptionsOf = (options?: WriteOptions | 'utf8') =>
  options === 'utf8' ? undefined : options;

/** A name as bytes, which memfs can give as text. */
export const bytesOf = (name: VendorName): Uint8Array =>
  typeof name === 'string' ? new TextEncoder().encode(name) : name;

/** memfs's stats of a file or folder, as node gives them: each number as a number, not a bigint. */
export const statsOf = (stats: VendorStats): FileStats => ({
  size: Number(stats.size),
  mtimeMs: Number(stats.mtimeMs),
  birthtimeMs: Number(stats.birthtimeMs),
  ctimeMs: Number(stats.ctimeMs),
  ino: Number(stats.ino),
  dev: Number(stats.dev),
  mode: Number(stats.mode),
  uid: Number(stats.uid),
  gid: Number(stats.gid),
  isFile: () => stats.isFile(),
  isDirectory: () => stats.isDirectory(),
  isSymbolicLink: () => stats.isSymbolicLink(),
});

/** Whether stats are of a folder or of a file. */
export const kindOf = (stats: VendorStats): Kind => (stats.isDirectory() ? 'folder' : 'file');

/** Whether `readdir` gave an entry, which it does with `withFileTypes`, and not a name. */
export const isEntry = (each: VendorName | VendorEntry): each is VendorEntry =>
  typeof each === 'object' && 'parentPath' in each;

/** Whether `readdir` gave a name, which it does without `withFileTypes`. */
export const isName = (each: VendorName | VendorEntry): each is VendorName => !isEntry(each);

/** memfs's entry of a folder, as node gives it: its name as text. */
export const entryOf = (each: VendorEntry): FolderEntry => ({
  name: nameOf(each.name),
  parentPath: each.parentPath,
  isFile: () => each.isFile(),
  isDirectory: () => each.isDirectory(),
});
