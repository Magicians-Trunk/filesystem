/**
 * A browser's folder in the layer's promise form: memfs's `FsaNodeFs` over a folder's handle, with
 * the edge over memfs, answered as node answers where the browser's folders differ. A file's stats
 * give its real size and time of last write, which git and a file's stamp compare. A folder made
 * where one is already there is refused, a folder moves as a whole, and a folder is removed only
 * with `recursive`. A link is refused with node's codes, since a browser's folder holds none. A
 * browser's folder keeps no modes either, so `chmod` sets nothing there, and the stats give each
 * file and folder the same plain mode, which git sees no change in.
 */
import { FsaNodeFs } from '@jsonjoy.com/fs-fsa-to-node';
import { dirname, join, resolve } from 'pathe';
import { NodeCalls } from '../memory/node-calls.ts';
import { encodingOf, refused, refusedFolder, refuseRename } from '../file-calls/node-refusals.ts';
import type { IFileSystemDirectoryHandle, IFileSystemFileHandle } from 'memfs/lib/fsa/index.js';
import type {
  AsBytes,
  AsText,
  FileCalls,
  FileStats,
  FolderEntry,
  RemoveOptions,
  WriteOptions,
} from '../file-calls/file-calls.ts';

/** The bits of a file's mode, as node gives them for a file anyone may read. A browser keeps none. */
export const FILE_MODE = 0o100644;
/** The bits of a folder's mode, as node gives them for a folder anyone may open. */
export const FOLDER_MODE = 0o40755;

/** Whether the browser refused a handle with an error of this name. */
const isNamed = (error: unknown, name: string) => error instanceof Error && error.name === name;

/** Whether a stat refused because nothing is there, or a file is in the path. */
const isNothingThere = (error: unknown) =>
  error instanceof Error && ['ENOENT', 'ENOTDIR'].includes(String(Reflect.get(error, 'code')));

/** No kind, where a stat refused because nothing is there. Any other refusal is thrown. */
function noKind(error: unknown): undefined {
  if (!isNothingThere(error)) {
    throw error;
  }
  return undefined;
}

/** Nothing, where a removal refused because nothing is there. Any other refusal is thrown. */
function noneIfMissing(error: unknown): void {
  if (Reflect.get(Object(error), 'code') !== 'ENOENT') {
    throw error;
  }
}

/**
 * A path from the folder's top, as each call and each check takes it. A browser refuses a name that is
 * empty or only dots, which `FsaNodeFs` would ask it for.
 */
const placeOf = (path: string) => resolve('/', path);

/**
 * What the browser threw for a handle, as node refuses: `ENOENT` where nothing is there, and
 * `ENOTDIR` where a file is in the path. Any other refusal, such as a permission that lapsed, is no
 * sign that nothing is there, so it is rethrown with the browser's own error as its cause.
 */
function refusalOf(error: unknown, syscall: string, path: string) {
  if (isNamed(error, 'NotFoundError')) {
    return refused('ENOENT', syscall, path);
  }
  if (isNamed(error, 'TypeMismatchError')) {
    return refused('ENOTDIR', syscall, path);
  }
  const words = error instanceof Error ? error.message : String(error);
  return Object.assign(new Error(`${syscall} '${path}': ${words}`, { cause: error }), {
    syscall,
    path,
  });
}

/** The handle at a path in a folder: a folder, or a file at the end. A path is from the folder's top. */
async function handleAt(
  root: IFileSystemDirectoryHandle,
  path: string,
  syscall: string,
): Promise<IFileSystemDirectoryHandle | IFileSystemFileHandle> {
  const names = placeOf(path)
    .split('/')
    .filter((name) => name !== '');
  let folder = root;
  try {
    for (const name of names.slice(0, -1)) {
      folder = await folder.getDirectoryHandle(name);
    }
    const last = names.at(-1);
    if (last === undefined) {
      return folder;
    }
    return await folder
      .getFileHandle(last)
      .catch((error: unknown) =>
        isNamed(error, 'TypeMismatchError')
          ? folder.getDirectoryHandle(last)
          : Promise.reject(error),
      );
  } catch (error) {
    throw refusalOf(error, syscall, path);
  }
}

/** A handle's stats: a file's real size and time of last write, and a folder's kind. */
async function statsOfHandle(
  handle: IFileSystemDirectoryHandle | IFileSystemFileHandle,
): Promise<FileStats> {
  const file = 'getFile' in handle ? await handle.getFile() : undefined;
  const writtenMs = file?.lastModified ?? 0;
  return {
    size: file?.size ?? 0,
    mtimeMs: writtenMs,
    birthtimeMs: writtenMs,
    ctimeMs: writtenMs,
    ino: 0,
    dev: 0,
    mode: file === undefined ? FOLDER_MODE : FILE_MODE,
    uid: 0,
    gid: 0,
    isFile: () => file !== undefined,
    isDirectory: () => file === undefined,
    isSymbolicLink: () => false,
  };
}

/**
 * A folder's handle, as the browser gives one or as memfs makes one in memory. The two types differ
 * only in what `isSameEntry` gives, a promise or an answer, which the layer never calls.
 */
export type BrowserFolder = FileSystemDirectoryHandle | IFileSystemDirectoryHandle;

/** Whether a folder's handle is a folder, as memfs types one. A handle of a file is not. */
const isFolder = (handle: BrowserFolder): handle is IFileSystemDirectoryHandle =>
  handle.kind === 'directory';

/** A folder's handle as memfs takes it. A handle that is not a folder is refused. */
function folderOf(handle: BrowserFolder) {
  if (!isFolder(handle)) {
    throw new TypeError(`${handle.name} is a file, and the file system needs a folder.`);
  }
  return handle;
}

/** A browser's folder, as the layer's promise form. */
export class FolderCalls implements FileCalls {
  /** Node's numbers for the modes of `copyFile`. */
  readonly constants: FileCalls['constants'];
  private readonly root: IFileSystemDirectoryHandle;
  private readonly calls: NodeCalls;

  /**
   * The promise form of a folder that the browser gave, such as one that the person picked, or one
   * that memfs makes in memory. A handle of a file is refused with a `TypeError`.
   */
  constructor(folder: BrowserFolder) {
    this.root = folderOf(folder);
    this.calls = new NodeCalls(new FsaNodeFs(this.root).promises);
    this.constants = this.calls.constants;
  }

  readFile(path: string, options?: AsBytes): Promise<Uint8Array>;
  readFile(path: string, options: AsText): Promise<string>;
  readFile(path: string, options?: AsBytes | AsText): Promise<Uint8Array | string> {
    return encodingOf(options) === 'utf8'
      ? this.calls.readFile(placeOf(path), 'utf8')
      : this.calls.readFile(placeOf(path));
  }

  readdir(path: string): Promise<string[]>;
  readdir(
    path: string,
    options: { withFileTypes: true; recursive?: boolean },
  ): Promise<FolderEntry[]>;
  readdir(
    path: string,
    options?: { withFileTypes: true; recursive?: boolean },
  ): Promise<string[] | FolderEntry[]> {
    const place = placeOf(path);
    return options === undefined ? this.calls.readdir(place) : this.calls.readdir(place, options);
  }

  /** Refuses as node does where nothing is at a path, or where it is not a link. */
  readlink(path: string): Promise<string>;
  readlink(path: string, options: { encoding: 'buffer' }): Promise<Uint8Array>;
  async readlink(path: string, _options?: { encoding: 'buffer' }): Promise<string | Uint8Array> {
    await handleAt(this.root, path, 'readlink');
    throw refused('EINVAL', 'readlink', path);
  }

  stat = async (path: string) => statsOfHandle(await handleAt(this.root, path, 'stat'));
  lstat = async (path: string) => statsOfHandle(await handleAt(this.root, path, 'lstat'));

  /**
   * Makes a folder, and refuses one already there unless `recursive` is on, as node does. With
   * `recursive`, the first that it made comes back, and a file in the way refuses it. The top
   * folder is always there, and `FsaNodeFs` would ask the browser for a folder with no name.
   */
  mkdir = async (path: string, options?: { recursive?: boolean }) => {
    const top = placeOf(path) === '/';
    const there = top ? 'folder' : await this.kindAt(path);
    if (there === 'file' || (there === 'folder' && options?.recursive !== true)) {
      throw refused('EEXIST', 'mkdir', path);
    }
    if (there === 'folder') {
      return undefined;
    }
    const first = options?.recursive === true ? await this.firstMissing(path) : undefined;
    await this.calls.mkdir(placeOf(path), options);
    return first;
  };

  /** Renames a file, or moves a folder with all that it holds, as node does. */
  rename = async (from: string, to: string) => {
    const [source, target] = [placeOf(from), placeOf(to)];
    const kind = await this.kindAt(source);
    if (kind === undefined) {
      throw refused('ENOENT', 'rename', from, to);
    }
    if (source === target) {
      return;
    }
    await (kind === 'folder' ? this.moveFolder(source, target) : this.renameFile(source, target));
  };

  /** A browser's folder holds no links. */
  symlink = (target: string, path: string) =>
    Promise.reject(refused('ENOSYS', 'symlink', target, path));

  writeFile = (path: string, data: Uint8Array | string, options?: WriteOptions | 'utf8') =>
    this.calls.writeFile(placeOf(path), data, options);
  appendFile = (path: string, data: string) => this.calls.appendFile(placeOf(path), data);
  realpath = (path: string) => this.calls.realpath(placeOf(path));
  /**
   * Removes a file, or a folder only with `recursive`, as node does. With `force`, it takes what is
   * not there as removed, and nothing else: memfs's own `force` hides every refusal of the browser.
   */
  rm = async (path: string, options?: RemoveOptions) => {
    if (options?.recursive !== true && (await this.kindAt(path)) === 'folder') {
      throw refusedFolder(path);
    }
    this.refuseTop('rm', path);
    const removing = this.calls.rm(placeOf(path), { recursive: options?.recursive === true });
    await (options?.force === true ? removing.catch(noneIfMissing) : removing);
  };
  /** Removes a folder with nothing in it, but never the top one. */
  rmdir = async (path: string) => {
    this.refuseTop('rmdir', path);
    await this.calls.rmdir(placeOf(path));
  };
  unlink = (path: string) => this.calls.unlink(placeOf(path));
  open = (path: string, flags: 'r' | 'w') => this.calls.open(placeOf(path), flags);
  copyFile = (from: string, to: string, mode?: number) =>
    this.calls.copyFile(placeOf(from), placeOf(to), mode);
  access = (path: string) => this.calls.access(placeOf(path));
  /** A browser's folder keeps no modes, so this sets nothing. */
  chmod = (path: string, mode: number) => this.calls.chmod(placeOf(path), mode);

  /** Refuses to remove the top folder, which holds all that the person has there. */
  private refuseTop(syscall: string, path: string) {
    if (placeOf(path) === '/') {
      throw refused('EBUSY', syscall, path);
    }
  }

  /** What is at a path, or nothing there. Any other refusal of the browser is thrown. */
  private kindAt = (path: string) =>
    this.stat(path).then((stats) => (stats.isDirectory() ? 'folder' : 'file'), noKind);

  /** The first folder on the way to `path` that is not there, where `path` is not. */
  private async firstMissing(path: string): Promise<string> {
    const above = dirname(path);
    return (await this.kindAt(above)) === undefined ? this.firstMissing(above) : path;
  }

  /** Renames a file, but never over a folder. */
  private async renameFile(from: string, to: string) {
    refuseRename(from, to, 'file', await this.kindAt(to), false);
    await this.calls.rename(from, to);
  }

  /**
   * Moves a folder as node renames one: never into itself, into a folder that is not there or is a
   * file, over a file or over a folder that holds something. A browser moves no folder, so this
   * copies all it holds, then removes it. Where the copy fails, it removes what it copied, leaves
   * the folder as it was, and throws. Where that removal fails too, what it copied stays, and it
   * throws the copy's failure. Where the copy is done but the folder's removal fails, both are
   * left: the copy whole, and the folder with what the removal had not reached yet. A retry then
   * refuses with `ENOTEMPTY`.
   */
  private async moveFolder(from: string, to: string) {
    if (from === '/' || to.startsWith(`${from}/`)) {
      throw refused('EINVAL', 'rename', from, to);
    }
    const above = await this.kindAt(dirname(to));
    if (above !== 'folder') {
      throw refused(above === 'file' ? 'ENOTDIR' : 'ENOENT', 'rename', from, to);
    }
    const there = await this.kindAt(to);
    const holds = there === 'folder' && (await this.readdir(to)).length > 0;
    refuseRename(from, to, 'folder', there, holds);
    try {
      await this.copyFolder(from, to);
    } catch (thrown) {
      await this.uncopy(to, there === 'folder').catch(() => undefined);
      throw thrown;
    }
    await this.rm(from, { recursive: true });
  }

  /** Removes what a copy made, and makes the empty folder again that was there before it. */
  private async uncopy(to: string, wasThere: boolean) {
    await this.rm(to, { recursive: true, force: true });
    if (wasThere) {
      await this.calls.mkdir(to);
    }
  }

  /** Copies a folder and all that it holds, to a place where no folder or only an empty one is. */
  private async copyFolder(from: string, to: string) {
    await this.calls.mkdir(to, { recursive: true });
    for (const entry of await this.readdir(from, { withFileTypes: true })) {
      const [source, target] = [join(from, entry.name), join(to, entry.name)];
      await (entry.isDirectory() ? this.copyFolder(source, target) : this.copyFile(source, target));
    }
  }
}
