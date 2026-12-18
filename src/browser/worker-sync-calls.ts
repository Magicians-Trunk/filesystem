/**
 * The sync form of a browser's folder: each call crosses the sync channel to the worker, which makes
 * it of the folder's promise form, and its answer comes back. So the sync form gives the same
 * answers and refusals as the promise form, and refuses as node does where the channel cannot
 * answer (see: `SyncChannel`).
 */
import { encodingOf } from '../file-calls/node-refusals.ts';
import { errorOf } from '../sync-worker/sync-answers.ts';
import type {
  AsBytes,
  AsText,
  FileStats,
  FileSyncCalls,
  FolderEntry,
  RemoveOptions,
  WriteOptions,
} from '../file-calls/file-calls.ts';
import type { Asked, Reply, WiredEntry, WiredStats } from '../sync-worker/sync-answers.ts';
import type { SyncChannel } from '../sync-worker/sync-channel.ts';

/** A file's stats that crossed the channel, as node gives them, with each `is` call. */
const statsOf = (stats: WiredStats): FileStats => ({
  ...stats,
  isFile: () => stats.file,
  isDirectory: () => stats.folder,
  isSymbolicLink: () => stats.link,
});

/** A folder's entry that crossed the channel, as node gives it, with each `is` call. */
const entryOf = (entry: WiredEntry): FolderEntry => ({
  name: entry.name,
  parentPath: entry.parentPath,
  isFile: () => entry.file,
  isDirectory: () => entry.folder,
});

/** Whether `readdir` gave a name, which it does without `withFileTypes`. */
const isName = (each: string | WiredEntry): each is string => typeof each === 'string';
/** Whether `readdir` gave an entry, which it does with `withFileTypes`. */
const isEntry = (each: string | WiredEntry): each is WiredEntry => typeof each !== 'string';

/** The bytes that crossed beside an answer: none where the file is empty. */
const bytesOf = (bytes?: Uint8Array) => bytes ?? new Uint8Array();

/** A browser folder's sync form, over the channel to its worker. */
export class WorkerSyncCalls implements FileSyncCalls {
  private readonly channel: SyncChannel;

  constructor(channel: SyncChannel) {
    this.channel = channel;
  }

  readFileSync(path: string, options?: AsBytes): Uint8Array;
  readFileSync(path: string, options: AsText): string;
  readFileSync(path: string, options?: AsBytes | AsText): Uint8Array | string {
    const { answer, bytes } = this.ask('readFile', [path, encodingOf(options) === 'utf8']);
    return answer ?? bytesOf(bytes);
  }

  readdirSync(path: string): string[];
  readdirSync(path: string, options: { withFileTypes: true; recursive?: boolean }): FolderEntry[];
  readdirSync(
    path: string,
    options?: { withFileTypes: true; recursive?: boolean },
  ): string[] | FolderEntry[] {
    const listed: (string | WiredEntry)[] = this.ask('readdir', [
      path,
      options !== undefined,
      options?.recursive === true,
    ]).answer;
    return options === undefined ? listed.filter(isName) : listed.filter(isEntry).map(entryOf);
  }

  readlinkSync(path: string): string;
  readlinkSync(path: string, options: { encoding: 'buffer' }): Uint8Array;
  readlinkSync(path: string, options?: { encoding: 'buffer' }): string | Uint8Array {
    const { answer, bytes } = this.ask('readlink', [path, options !== undefined]);
    return answer ?? bytesOf(bytes);
  }

  writeFileSync(path: string, data: Uint8Array | string, options?: WriteOptions | 'utf8') {
    const mode = typeof options === 'object' ? (options.mode ?? null) : null;
    const text = typeof data === 'string' ? data : null;
    this.ask('writeFile', [path, text, mode], typeof data === 'string' ? undefined : data);
  }

  statSync = (path: string) => statsOf(this.ask('stat', [path]).answer);
  lstatSync = (path: string) => statsOf(this.ask('lstat', [path]).answer);
  realpathSync = (path: string) => this.ask('realpath', [path]).answer;
  mkdirSync = (path: string, options?: { recursive?: boolean }) =>
    this.ask('mkdir', [path, options?.recursive === true]).answer ?? undefined;
  appendFileSync = (path: string, data: string) => void this.ask('appendFile', [path, data]);
  renameSync = (from: string, to: string) => void this.ask('rename', [from, to]);
  rmSync = (path: string, options?: RemoveOptions) =>
    void this.ask('rm', [path, options?.force === true, options?.recursive === true]);
  rmdirSync = (path: string) => void this.ask('rmdir', [path]);
  unlinkSync = (path: string) => void this.ask('unlink', [path]);
  copyFileSync = (from: string, to: string, mode?: number) =>
    void this.ask('copyFile', [from, to, mode ?? null]);
  accessSync = (path: string) => void this.ask('access', [path]);
  symlinkSync = (target: string, path: string) => void this.ask('symlink', [target, path]);
  chmodSync = (path: string, mode: number) => void this.ask('chmod', [path, mode]);

  /** Asks the worker to make a call, and gives its answer, or throws its refusal. */
  private ask<Name extends keyof Asked>(call: Name, args: Asked[Name], bytes?: Uint8Array) {
    const value = { call, args };
    const carried = this.channel.ask<Reply<Name>>(call, args[0], { value, bytes });
    if ('refusal' in carried.value) {
      throw errorOf(carried.value.refusal);
    }
    return { answer: carried.value.answer, bytes: carried.bytes };
  }
}
