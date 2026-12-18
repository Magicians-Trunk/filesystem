/**
 * What the edge over memfs answers in both of the layer's forms: each loose result of memfs in the
 * form node gives it, and each refusal that the layer makes itself, as node words it.
 */
import type { IFs } from 'memfs';
import type { AsBytes, AsText, FileStats, FolderEntry, WriteOptions } from './file-calls.ts';

/** The calls of a memfs file system, its in-memory one or one over a browser's folder. */
export type VendorCalls = IFs['promises'];

type VendorStats = Awaited<ReturnType<VendorCalls['stat']>>;
/** A name as memfs gives it, which can be bytes. */
export type VendorName = Awaited<ReturnType<VendorCalls['realpath']>>;
/** An entry as memfs's `readdir` gives it with `withFileTypes`. */
export type VendorEntry = Exclude<Awaited<ReturnType<VendorCalls['readdir']>>[number], VendorName>;

/** What is at a path, or nothing there. */
export type Kind = 'file' | 'folder' | undefined;

/** Node's words for each refusal the layer makes itself. */
const REFUSALS = {
  EBUSY: 'resource busy or locked',
  EEXIST: 'file already exists',
  EFBIG: 'file too large',
  EINVAL: 'invalid argument',
  EISDIR: 'illegal operation on a directory',
  ENOENT: 'no such file or directory',
  ENOSYS: 'function not implemented',
  ENOTDIR: 'not a directory',
  ENOTEMPTY: 'directory not empty',
  EPIPE: 'broken pipe',
  ETIMEDOUT: 'connection timed out',
};

/** A code of a refusal that the layer makes itself. */
export type RefusalCode = keyof typeof REFUSALS;

/** What the system throws, as node gives it: its code, the call, the path, and where to. */
export function refused(code: RefusalCode, syscall: string, path: string, dest?: string) {
  const where = dest === undefined ? `'${path}'` : `'${path}' -> '${dest}'`;
  const failure = new Error(`${code}: ${REFUSALS[code]}, ${syscall} ${where}`);
  return Object.assign(failure, { code, syscall, path }, dest === undefined ? {} : { dest });
}

/**
 * The system's number for `EISDIR`, as node's `os.constants.errno.EISDIR` gives it on macOS and
 * Linux. A browser has no `os`, so the number is named here once.
 */
export const EISDIR_ERRNO = 21;

/**
 * What node throws for an `rm` of a folder without `recursive`: a system error whose code is
 * `ERR_FS_EISDIR`, with the system's own refusal in `info`.
 */
export function refusedFolder(path: string) {
  const errno = EISDIR_ERRNO;
  const info = { code: 'EISDIR', message: 'is a directory', path, syscall: 'rm', errno };
  const failure = new Error(`Path is a directory: rm returned EISDIR (is a directory) ${path}`);
  failure.name = 'SystemError';
  return Object.assign(failure, { code: 'ERR_FS_EISDIR', info, errno, syscall: 'rm', path });
}

/** A name as text, which memfs can give as bytes. */
export const nameOf = (name: VendorName) => name.toString();

/** The encoding a read asks for: UTF-8 for text, and none for bytes. */
export const encodingOf = (options?: AsBytes | AsText) =>
  options === 'utf8' || options?.encoding === 'utf8' ? 'utf8' : undefined;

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

/**
 * Throws as node does where a rename may not go: a file over a folder, a folder over a file, or a
 * folder over one with something in it. `holds` says whether the folder there holds anything.
 */
export function refuseRename(from: string, to: string, moved: Kind, there: Kind, holds: boolean) {
  if (moved === 'file' && there === 'folder') {
    throw refused('EISDIR', 'rename', from, to);
  }
  if (moved === 'folder' && there === 'file') {
    throw refused('ENOTDIR', 'rename', from, to);
  }
  if (moved === 'folder' && there === 'folder' && holds) {
    throw refused('ENOTEMPTY', 'rename', from, to);
  }
}
