/**
 * The one file layer: the calls of node's file system, in node's forms and by node's names, in a
 * promise form and a sync form. The disk, memory and a browser's own file systems each give it.
 * isomorphic-git takes a `FileSystem` as its `fs`, since the promise form has each of its calls.
 */

/** A file or folder in a folder, as `readdir` gives it with `withFileTypes`. */
export interface FolderEntry {
  /** Its name, as text. */
  name: string;
  /** The folder it is in. */
  parentPath: string;
  /** Whether it is a file. */
  isFile(): boolean;
  /** Whether it is a folder. */
  isDirectory(): boolean;
}

/** What the system keeps of a file or folder, as `stat` gives it. */
export interface FileStats {
  /** The bytes a file holds. */
  size: number;
  /** The time of its last write. */
  mtimeMs: number;
  /** The time it was made. */
  birthtimeMs: number;
  /** The time of its last change, of what it holds or what the system keeps of it. */
  ctimeMs: number;
  /** Its place on the disk, the same for each name that leads to it. */
  ino: number;
  /** The disk it is on. */
  dev: number;
  /** Its kind and who may read, write and run it, as bits. */
  mode: number;
  /** The person who owns it, by the system's number. */
  uid: number;
  /** The group that owns it, by the system's number. */
  gid: number;
  /** Whether it is a file. */
  isFile(): boolean;
  /** Whether it is a folder. */
  isDirectory(): boolean;
  /** Whether it is a link, which only `lstat` sees. */
  isSymbolicLink(): boolean;
}

/** A file or folder held open, as `open` gives it. */
export interface OpenFile {
  /** Writes the file whole. */
  writeFile(data: Uint8Array | string): Promise<void>;
  /** Reads into `buffer` from `position`, and says how many bytes it read: none at the end. */
  read(
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ): Promise<{
    /** How many bytes it read into `buffer`. */
    bytesRead: number;
  }>;
  /** Waits until what it holds is on the disk itself, not only in the system's memory. */
  sync(): Promise<void>;
  /** Lets the file go. */
  close(): Promise<void>;
}

/** How a read gives text: UTF-8, named on its own or in an object, as node takes it. */
export type AsText =
  | 'utf8'
  | {
      /** UTF-8. */
      encoding: 'utf8';
    };

/**
 * How a read gives bytes: with no encoding. isomorphic-git passes `{}`, or keys of its own, such as
 * `autocrlf`, which the layer leaves to it.
 */
export interface AsBytes {
  /** None, or `null`. */
  encoding?: null;
}

/** How a write goes: a `mode`, such as one that lets a file run, and text as UTF-8. */
export interface WriteOptions {
  /** The file's mode, as bits, such as one that lets it run. */
  mode?: number;
  /** UTF-8, for text. */
  encoding?: 'utf8';
}

/** How a removal goes: with `force`, nothing of one that is not there, and with `recursive`, a folder and all in it. */
export interface RemoveOptions {
  /** Whether to take what is not there as removed, and refuse nothing for it. */
  force?: boolean;
  /** Whether to remove a folder, with all that it holds. */
  recursive?: boolean;
}

/**
 * The layer's promise form: the calls of `node:fs/promises`, in each form that the layer's callers
 * and isomorphic-git make them.
 */
export interface FileCalls {
  /** Reads a file whole, as bytes. */
  readFile(path: string, options?: AsBytes): Promise<Uint8Array>;
  /** Reads a file whole, as text. */
  readFile(path: string, options: AsText): Promise<string>;
  /** Writes a file whole. */
  writeFile(
    path: string,
    data: Uint8Array | string,
    options?: WriteOptions | 'utf8',
  ): Promise<void>;
  /** Adds text to the end of a file, and makes the file where there is none. */
  appendFile(path: string, data: string): Promise<void>;
  /** The names in a folder. */
  readdir(path: string): Promise<string[]>;
  /** What is in a folder, each with its kind, and with `recursive` all in the folders in it. */
  readdir(
    path: string,
    options: { withFileTypes: true; recursive?: boolean },
  ): Promise<FolderEntry[]>;
  /** What the system keeps of a file or folder, through a link to where it leads. */
  stat(path: string): Promise<FileStats>;
  /** What is at a path itself, a link and not where it leads. */
  lstat(path: string): Promise<FileStats>;
  /** The path of a file or folder with no link on the way, `.` or `..`. */
  realpath(path: string): Promise<string>;
  /** Makes a folder, and with `recursive` those on the way: the first it made comes back. */
  mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>;
  /** Moves a file or folder, over a file or an empty folder already at `to`. */
  rename(from: string, to: string): Promise<void>;
  /** Removes a file, or a folder with `recursive`. */
  rm(path: string, options?: RemoveOptions): Promise<void>;
  /** Removes a folder with nothing in it. */
  rmdir(path: string): Promise<void>;
  /** Removes a file or a link. */
  unlink(path: string): Promise<void>;
  /** Opens a file to write anew (`'w'`), or a file or folder to read or sync (`'r'`). */
  open(path: string, flags: 'r' | 'w'): Promise<OpenFile>;
  /** Copies a file. `COPYFILE_EXCL` as the mode refuses to go over one already there. */
  copyFile(from: string, to: string, mode?: number): Promise<void>;
  /** Throws unless something is at a path. */
  access(path: string): Promise<void>;
  /** Where a link leads, as text, or as bytes where `encoding` is `'buffer'`. */
  readlink(path: string): Promise<string>;
  /** Where a link leads, as bytes. */
  readlink(path: string, options: { encoding: 'buffer' }): Promise<Uint8Array>;
  /** Makes a link at `path` that leads to `target`. */
  symlink(target: string, path: string): Promise<void>;
  /** Sets who may read, write and run a file. */
  chmod(path: string, mode: number): Promise<void>;
  /** Node's numbers for the modes of `copyFile`. */
  constants: {
    /** The mode of `copyFile` that refuses to go over a file already there. */
    COPYFILE_EXCL: number;
  };
}

/**
 * The layer's sync form: the calls of `node:fs` that answer at once, the twin of each call of the
 * promise form. A file held open has no twin, since node's sync form holds one by its number.
 */
export interface FileSyncCalls {
  /** Reads a file whole, as bytes. */
  readFileSync(path: string, options?: AsBytes): Uint8Array;
  /** Reads a file whole, as text. */
  readFileSync(path: string, options: AsText): string;
  /** Writes a file whole. */
  writeFileSync(path: string, data: Uint8Array | string, options?: WriteOptions | 'utf8'): void;
  /** Adds text to the end of a file, and makes the file where there is none. */
  appendFileSync(path: string, data: string): void;
  /** The names in a folder. */
  readdirSync(path: string): string[];
  /** What is in a folder, each with its kind, and with `recursive` all in the folders in it. */
  readdirSync(path: string, options: { withFileTypes: true; recursive?: boolean }): FolderEntry[];
  /** What the system keeps of a file or folder, through a link to where it leads. */
  statSync(path: string): FileStats;
  /** What is at a path itself, a link and not where it leads. */
  lstatSync(path: string): FileStats;
  /** The path of a file or folder with no link on the way, `.` or `..`. */
  realpathSync(path: string): string;
  /** Makes a folder, and with `recursive` those on the way: the first it made comes back. */
  mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
  /** Moves a file or folder, over a file or an empty folder already at `to`. */
  renameSync(from: string, to: string): void;
  /** Removes a file, or a folder with `recursive`. */
  rmSync(path: string, options?: RemoveOptions): void;
  /** Removes a folder with nothing in it. */
  rmdirSync(path: string): void;
  /** Removes a file or a link. */
  unlinkSync(path: string): void;
  /** Copies a file. `COPYFILE_EXCL` as the mode refuses to go over one already there. */
  copyFileSync(from: string, to: string, mode?: number): void;
  /** Throws unless something is at a path. */
  accessSync(path: string): void;
  /** Where a link leads, as text, or as bytes where `encoding` is `'buffer'`. */
  readlinkSync(path: string): string;
  /** Where a link leads, as bytes. */
  readlinkSync(path: string, options: { encoding: 'buffer' }): Uint8Array;
  /** Makes a link at `path` that leads to `target`. */
  symlinkSync(target: string, path: string): void;
  /** Sets who may read, write and run a file. */
  chmodSync(path: string, mode: number): void;
}

/** What a watch hears: a name that came or went (`'rename'`), or a file that changed (`'change'`). */
export type WatchEvent = 'rename' | 'change';

/** A watch on a folder, as `watch` gives it. It hears what stops it, and closes. */
export interface Watcher {
  /** Hears the error that stops the watch. */
  on(event: 'error', listener: (failed: Error) => void): unknown;
  /** Stops the watch. */
  close(): void;
}

/**
 * Watches a file or folder, as node's `fs.watch` does, and with `recursive` everything in a folder.
 * Each change gives its kind, and the path of what changed from the folder watched: none where the
 * system does not say.
 */
export type Watch = (
  path: string,
  options: { recursive?: boolean },
  listener: (event: WatchEvent, file: string | null) => void,
) => Watcher;

/**
 * A file system in the layer's forms: its promise form, as isomorphic-git takes it, its sync form
 * where the place gives one, and its watch where the place gives one. A browser page that is not
 * cross-origin isolated gives no sync form, and a browser's folder gives no watch.
 */
export interface FileSystem {
  /** The promise form, as isomorphic-git takes it. */
  promises: FileCalls;
  /** The sync form, where the place gives one. */
  sync?: FileSyncCalls;
  /** The watch of a folder, where the place gives one. */
  watch?: Watch;
}

/** A file system in the layer's forms that always has its sync form and its watch, as the disk and memory do. */
export type WholeFileSystem = FileSystem & {
  /** The sync form. */
  sync: FileSyncCalls;
  /** The watch of a folder. */
  watch: Watch;
};
