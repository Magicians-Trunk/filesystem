/**
 * The refusals that the layer makes itself, in node's form and in node's words, and the encoding
 * that a read asks for. Each place that answers as node does uses them: memfs's edge, a browser's
 * folder, and the sync worker and its channel.
 */
import type { AsBytes, AsText } from './file-calls.ts';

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

/** The encoding a read asks for: UTF-8 for text, and none for bytes. */
export const encodingOf = (options?: AsBytes | AsText) =>
  options === 'utf8' || options?.encoding === 'utf8' ? 'utf8' : undefined;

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
