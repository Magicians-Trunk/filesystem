/**
 * The calls that cross the sync channel, and the worker's answers to them: each call of the sync
 * form, as the worker makes it of the promise form, and its answer or refusal, as node gives them.
 */
import { refused } from '../file-calls/node-refusals.ts';
import type { FileCalls, FileStats, FolderEntry } from '../file-calls/file-calls.ts';
import type { Carried, Wired } from './sync-channel.ts';

/** The arguments of each call, as they cross. A file's bytes cross beside them. */
export interface Asked {
  readFile: [path: string, text: boolean];
  writeFile: [path: string, text: string | null, mode: number | null];
  appendFile: [path: string, data: string];
  readdir: [path: string, entries: boolean, recursive: boolean];
  stat: [path: string];
  lstat: [path: string];
  realpath: [path: string];
  mkdir: [path: string, recursive: boolean];
  rename: [from: string, to: string];
  rm: [path: string, force: boolean, recursive: boolean];
  rmdir: [path: string];
  unlink: [path: string];
  copyFile: [from: string, to: string, mode: number | null];
  access: [path: string];
  readlink: [path: string, bytes: boolean];
  symlink: [target: string, path: string];
  chmod: [path: string, mode: number];
}

/** A call, by its name, with its arguments. */
export type Call = { [Name in keyof Asked]: { call: Name; args: Asked[Name] } }[keyof Asked];

/** A file's stats, as they cross. */
export type WiredStats = {
  size: number;
  mtimeMs: number;
  birthtimeMs: number;
  ctimeMs: number;
  ino: number;
  dev: number;
  mode: number;
  uid: number;
  gid: number;
  file: boolean;
  folder: boolean;
  link: boolean;
};

/** An entry of a folder, as it crosses. */
export type WiredEntry = {
  name: string;
  parentPath: string;
  file: boolean;
  folder: boolean;
};

/** The system's own refusal, which node gives as `info` on an error such as `ERR_FS_EISDIR`. */
type RefusalInfo = { [key: string]: string | number };

/** What a refusal carries across, as node gives it. */
export type Refusal = {
  name: string;
  message: string;
  code: string | null;
  errno: number | null;
  syscall: string | null;
  path: string | null;
  dest: string | null;
  info: RefusalInfo | null;
};

/** The answer of each call that gives one, as it crosses. A file's bytes cross beside it. */
interface Answered {
  readFile: string | null;
  readdir: string[] | WiredEntry[];
  stat: WiredStats;
  lstat: WiredStats;
  realpath: string;
  mkdir: string | null;
  readlink: string | null;
}

/** What a call gives back: its answer, or a refusal. */
export type Reply<Name extends keyof Asked> =
  | { answer: Name extends keyof Answered ? Answered[Name] : null }
  | { refusal: Refusal };

/** A text field of what was thrown, where it has one. */
function textOf(thrown: object, key: string) {
  const field: unknown = Reflect.get(thrown, key);
  return typeof field === 'string' ? field : null;
}

/** The system's own refusal on what was thrown, where it has one: its text and number fields. */
function infoOf(thrown: object): RefusalInfo | null {
  const info: unknown = Reflect.get(thrown, 'info');
  if (typeof info !== 'object' || info === null) {
    return null;
  }
  const fields = Object.entries(info).filter(
    (field): field is [string, string | number] =>
      typeof field[1] === 'string' || typeof field[1] === 'number',
  );
  return Object.fromEntries(fields);
}

/** What was thrown, as a refusal that crosses. */
export function refusalOf(thrown: unknown): Refusal {
  const empty = { code: null, errno: null, syscall: null, path: null, dest: null, info: null };
  if (!(thrown instanceof Error)) {
    return { name: 'Error', message: String(thrown), ...empty };
  }
  const errno: unknown = Reflect.get(thrown, 'errno');
  return {
    name: thrown.name,
    message: thrown.message,
    code: textOf(thrown, 'code'),
    errno: typeof errno === 'number' ? errno : null,
    syscall: textOf(thrown, 'syscall'),
    path: textOf(thrown, 'path'),
    dest: textOf(thrown, 'dest'),
    info: infoOf(thrown),
  };
}

/** A refusal that crossed, as the error node throws: each field it carries, and its name. */
export function errorOf({ name, message, ...fields }: Refusal): Error {
  const error = new Error(message);
  error.name = name;
  const present = Object.entries(fields).filter(([, value]) => value !== null);
  return Object.assign(error, Object.fromEntries(present));
}

/** A file's stats as they cross the channel: what each `is` call answers, as a field. */
const statsWired = (stats: FileStats): WiredStats => ({
  size: stats.size,
  mtimeMs: stats.mtimeMs,
  birthtimeMs: stats.birthtimeMs,
  ctimeMs: stats.ctimeMs,
  ino: stats.ino,
  dev: stats.dev,
  mode: stats.mode,
  uid: stats.uid,
  gid: stats.gid,
  file: stats.isFile(),
  folder: stats.isDirectory(),
  link: stats.isSymbolicLink(),
});

/** A folder's entry as it crosses the channel: what each `is` call answers, as a field. */
const entryWired = (entry: FolderEntry): WiredEntry => ({
  name: entry.name,
  parentPath: entry.parentPath,
  file: entry.isFile(),
  folder: entry.isDirectory(),
});

/** An answer, with nothing beside it. */
const answered = (answer: Wired): Carried => ({ value: { answer } });

/** What a read gives: text as the answer, or bytes beside it. */
const readAnswered = (read: string | Uint8Array): Carried =>
  typeof read === 'string' ? answered(read) : { value: { answer: null }, bytes: read };

/** Makes a call of the promise form, and gives its answer as it crosses. */
async function make(files: FileCalls, asked: Call, bytes?: Uint8Array): Promise<Carried> {
  switch (asked.call) {
    case 'readFile': {
      const [path, text] = asked.args;
      return readAnswered(text ? await files.readFile(path, 'utf8') : await files.readFile(path));
    }
    case 'writeFile': {
      const [path, text, mode] = asked.args;
      await files.writeFile(path, text ?? bytes ?? new Uint8Array(), mode === null ? {} : { mode });
      return answered(null);
    }
    case 'readdir': {
      const [path, entries, recursive] = asked.args;
      return entries
        ? answered((await files.readdir(path, { withFileTypes: true, recursive })).map(entryWired))
        : answered(await files.readdir(path));
    }
    case 'stat':
      return answered(statsWired(await files.stat(asked.args[0])));
    case 'lstat':
      return answered(statsWired(await files.lstat(asked.args[0])));
    case 'realpath':
      return answered(await files.realpath(asked.args[0]));
    case 'mkdir':
      return answered((await files.mkdir(asked.args[0], { recursive: asked.args[1] })) ?? null);
    case 'readlink': {
      const [path, asBytes] = asked.args;
      return readAnswered(
        asBytes ? await files.readlink(path, { encoding: 'buffer' }) : await files.readlink(path),
      );
    }
    default:
      await doneBy(files, asked);
      return answered(null);
  }
}

/** A call that gives nothing back. */
type Silent = Exclude<Call, { call: keyof Answered | 'writeFile' }>;

/** Makes a call of the promise form that gives nothing back. */
function doneBy(files: FileCalls, { call, args }: Silent): Promise<void> {
  switch (call) {
    case 'appendFile':
      return files.appendFile(...args);
    case 'rename':
      return files.rename(...args);
    case 'rm':
      return files.rm(args[0], { force: args[1], recursive: args[2] });
    case 'rmdir':
      return files.rmdir(...args);
    case 'unlink':
      return files.unlink(...args);
    case 'copyFile':
      return files.copyFile(args[0], args[1], args[2] ?? undefined);
    case 'access':
      return files.access(...args);
    case 'symlink':
      return files.symlink(...args);
    default:
      return files.chmod(...args);
  }
}

/** The worker's answer to a call: what the promise form gives, or its refusal. */
export const answerOf =
  (files: FileCalls) =>
  ({ value, bytes }: Carried<Call>): Promise<Carried> =>
    make(files, value, bytes).catch((thrown: unknown) => ({
      value: { refusal: { ...refusalOf(thrown) } },
    }));

/** The refusal of an answer too large for the channel. */
export const tooLarge = ({ value }: Carried<Call>): Carried => ({
  value: { refusal: { ...refusalOf(refused('EFBIG', value.call, value.args[0])) } },
});
