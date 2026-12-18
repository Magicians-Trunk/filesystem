/**
 * memfs's file systems in the layer's promise form: its calls in node's forms, and answered as
 * node answers them where memfs does not. memfs types each result loosely, such as a name that can
 * be bytes, and this gives each in node's form. Where memfs lets a call through that node refuses,
 * or gives another result, this answers as node does first: a rename over a folder or into one
 * reached through a link, and a recursive `mkdir`'s result and its refusal of a file.
 */
import { basename, dirname, join } from 'pathe';
import {
  bytesOf,
  entryOf,
  isEntry,
  isName,
  kindOf,
  nameOf,
  statsOf,
  writeOptionsOf,
} from './node-answers.ts';
import { encodingOf, refused, refuseRename } from '../file-calls/node-refusals.ts';
import type {
  AsBytes,
  AsText,
  FileCalls,
  FolderEntry,
  OpenFile,
  RemoveOptions,
  WriteOptions,
} from '../file-calls/file-calls.ts';
import type { Kind } from '../file-calls/node-refusals.ts';
import type { VendorCalls, VendorEntry, VendorName } from './node-answers.ts';

/**
 * What is at a path: what a link leads to, or with `itself` the link itself, which a rename moves.
 */
const kindAt = (vendor: VendorCalls, path: string, itself = false): Promise<Kind> =>
  (itself ? vendor.lstat(path) : vendor.stat(path)).then(kindOf, () => undefined);

/** The first folder on the way to `path` that is not there: none when `path` is. */
async function firstMissing(vendor: VendorCalls, path: string): Promise<string | undefined> {
  if ((await kindAt(vendor, path)) !== undefined) {
    return undefined;
  }
  return (await firstMissing(vendor, dirname(path))) ?? path;
}

/** Makes folders as node does: the first it made comes back, and a file in the way refuses it. */
async function makeFolders(vendor: VendorCalls, path: string) {
  const first = await firstMissing(vendor, path);
  if (first === undefined && (await kindAt(vendor, path)) === 'file') {
    throw refused('EEXIST', 'mkdir', path);
  }
  await vendor.mkdir(path, { recursive: true });
  return first;
}

/**
 * Renames as node does: into the real place of the folder named, through any link, and never over
 * something of the other kind or over a folder with something in it.
 */
async function rename(vendor: VendorCalls, from: string, to: string) {
  const folder = await vendor.realpath(dirname(to)).then(nameOf, () => dirname(to));
  const target = join(folder, basename(to));
  const [moved, there] = await Promise.all([
    kindAt(vendor, from, true),
    kindAt(vendor, target, true),
  ]);
  const holds = there === 'folder' && (await vendor.readdir(target)).length > 0;
  refuseRename(from, to, moved, there, holds);
  await vendor.rename(from, target);
}

/**
 * A file memfs holds open, as the layer's. memfs's handle syncs its data, which is all that a sync
 * of a file in memory or in a browser's folder can mean.
 */
const openedAs = (held: Awaited<ReturnType<VendorCalls['open']>>): OpenFile => ({
  writeFile: (data) => held.writeFile(data),
  read: (buffer, offset, length, position) => held.read(buffer, offset, length, position),
  sync: () => held.datasync(),
  close: () => held.close(),
});

/** memfs's promise calls as the layer's promise form, which isomorphic-git takes too. */
export class NodeCalls implements FileCalls {
  readonly constants: FileCalls['constants'];
  private readonly vendor: VendorCalls;

  constructor(vendor: VendorCalls) {
    this.vendor = vendor;
    this.constants = vendor.constants;
  }

  readFile(path: string, options?: AsBytes): Promise<Uint8Array>;
  readFile(path: string, options: AsText): Promise<string>;
  readFile(path: string, options?: AsBytes | AsText): Promise<Uint8Array | string> {
    return this.vendor.readFile(path, encodingOf(options));
  }

  readlink(path: string): Promise<string>;
  readlink(path: string, options: { encoding: 'buffer' }): Promise<Uint8Array>;
  async readlink(path: string, options?: { encoding: 'buffer' }): Promise<string | Uint8Array> {
    const target = await this.vendor.readlink(path, options);
    return options === undefined ? nameOf(target) : bytesOf(target);
  }

  readdir(path: string): Promise<string[]>;
  readdir(
    path: string,
    options: { withFileTypes: true; recursive?: boolean },
  ): Promise<FolderEntry[]>;
  async readdir(
    path: string,
    options?: { withFileTypes: true; recursive?: boolean },
  ): Promise<string[] | FolderEntry[]> {
    const listed: (VendorName | VendorEntry)[] = await this.vendor.readdir(path, options);
    return options === undefined
      ? listed.filter(isName).map(nameOf)
      : listed.filter(isEntry).map(entryOf);
  }

  writeFile = (path: string, data: Uint8Array | string, options?: WriteOptions | 'utf8') =>
    this.vendor.writeFile(path, data, writeOptionsOf(options));
  appendFile = (path: string, data: string) => this.vendor.appendFile(path, data);
  stat = async (path: string) => statsOf(await this.vendor.stat(path));
  lstat = async (path: string) => statsOf(await this.vendor.lstat(path));
  realpath = async (path: string) => nameOf(await this.vendor.realpath(path));
  mkdir = (path: string, options?: { recursive?: boolean }) =>
    options?.recursive === true
      ? makeFolders(this.vendor, path)
      : this.vendor.mkdir(path).then(() => undefined);
  rename = (from: string, to: string) => rename(this.vendor, from, to);
  rm = (path: string, options?: RemoveOptions) => this.vendor.rm(path, options);
  rmdir = (path: string) => this.vendor.rmdir(path);
  unlink = (path: string) => this.vendor.unlink(path);
  open = async (path: string, flags: 'r' | 'w') => openedAs(await this.vendor.open(path, flags));
  copyFile = (from: string, to: string, mode?: number) => this.vendor.copyFile(from, to, mode);
  access = (path: string) => this.vendor.access(path);
  symlink = (target: string, path: string) => this.vendor.symlink(target, path);
  chmod = (path: string, mode: number) => this.vendor.chmod(path, mode);
}
