/**
 * memfs's file systems in the layer's sync form: the twin of the promise form's edge, with the same
 * results and refusals as node gives them (see: `NodeCalls`).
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
import type { IFs } from 'memfs';
import type {
  AsBytes,
  AsText,
  FileSyncCalls,
  FolderEntry,
  RemoveOptions,
  WriteOptions,
} from '../file-calls/file-calls.ts';
import type { Kind } from '../file-calls/node-refusals.ts';
import type { VendorEntry, VendorName } from './node-answers.ts';

/** The sync calls of memfs's file system in memory that the layer makes. */
export type VendorSyncCalls = Pick<
  IFs,
  | 'readFileSync'
  | 'writeFileSync'
  | 'appendFileSync'
  | 'readdirSync'
  | 'statSync'
  | 'lstatSync'
  | 'realpathSync'
  | 'mkdirSync'
  | 'renameSync'
  | 'rmSync'
  | 'rmdirSync'
  | 'unlinkSync'
  | 'copyFileSync'
  | 'accessSync'
  | 'readlinkSync'
  | 'symlinkSync'
  | 'chmodSync'
>;

/**
 * What is at a path: what a link leads to, or with `itself` the link itself, which a rename moves.
 */
function kindAt(vendor: VendorSyncCalls, path: string, itself = false): Kind {
  try {
    return kindOf(itself ? vendor.lstatSync(path) : vendor.statSync(path));
  } catch {
    return undefined;
  }
}

/** The first folder on the way to `path` that is not there: none when `path` is. */
function firstMissing(vendor: VendorSyncCalls, path: string): string | undefined {
  if (kindAt(vendor, path) !== undefined) {
    return undefined;
  }
  return firstMissing(vendor, dirname(path)) ?? path;
}

/** Makes folders as node does: the first it made comes back, and a file in the way refuses it. */
function makeFolders(vendor: VendorSyncCalls, path: string) {
  const first = firstMissing(vendor, path);
  if (first === undefined && kindAt(vendor, path) === 'file') {
    throw refused('EEXIST', 'mkdir', path);
  }
  vendor.mkdirSync(path, { recursive: true });
  return first;
}

/** Makes one folder, as node does, which gives nothing back. */
function makeFolder(vendor: VendorSyncCalls, path: string): undefined {
  vendor.mkdirSync(path);
  return undefined;
}

/** The real place of the folder named, through any link: the name itself where it is not there. */
function realFolder(vendor: VendorSyncCalls, folder: string) {
  try {
    return nameOf(vendor.realpathSync(folder));
  } catch {
    return folder;
  }
}

/**
 * Renames as node does: into the real place of the folder named, through any link, and never over
 * something of the other kind or over a folder with something in it.
 */
function rename(vendor: VendorSyncCalls, from: string, to: string) {
  const target = join(realFolder(vendor, dirname(to)), basename(to));
  const there = kindAt(vendor, target, true);
  const holds = there === 'folder' && vendor.readdirSync(target).length > 0;
  refuseRename(from, to, kindAt(vendor, from, true), there, holds);
  vendor.renameSync(from, target);
}

/** memfs's sync calls as the layer's sync form. */
export class NodeSyncCalls implements FileSyncCalls {
  private readonly vendor: VendorSyncCalls;

  constructor(vendor: VendorSyncCalls) {
    this.vendor = vendor;
  }

  readFileSync(path: string, options?: AsBytes): Uint8Array;
  readFileSync(path: string, options: AsText): string;
  readFileSync(path: string, options?: AsBytes | AsText): Uint8Array | string {
    return this.vendor.readFileSync(path, encodingOf(options));
  }

  readlinkSync(path: string): string;
  readlinkSync(path: string, options: { encoding: 'buffer' }): Uint8Array;
  readlinkSync(path: string, options?: { encoding: 'buffer' }): string | Uint8Array {
    const target = this.vendor.readlinkSync(path, options);
    return options === undefined ? nameOf(target) : bytesOf(target);
  }

  readdirSync(path: string): string[];
  readdirSync(path: string, options: { withFileTypes: true; recursive?: boolean }): FolderEntry[];
  readdirSync(
    path: string,
    options?: { withFileTypes: true; recursive?: boolean },
  ): string[] | FolderEntry[] {
    const listed: (VendorName | VendorEntry)[] = this.vendor.readdirSync(path, options);
    return options === undefined
      ? listed.filter(isName).map(nameOf)
      : listed.filter(isEntry).map(entryOf);
  }

  writeFileSync = (path: string, data: Uint8Array | string, options?: WriteOptions | 'utf8') =>
    this.vendor.writeFileSync(path, data, writeOptionsOf(options));
  appendFileSync = (path: string, data: string) => this.vendor.appendFileSync(path, data);
  statSync = (path: string) => statsOf(this.vendor.statSync(path));
  lstatSync = (path: string) => statsOf(this.vendor.lstatSync(path));
  realpathSync = (path: string) => nameOf(this.vendor.realpathSync(path));
  mkdirSync = (path: string, options?: { recursive?: boolean }) =>
    options?.recursive === true ? makeFolders(this.vendor, path) : makeFolder(this.vendor, path);
  renameSync = (from: string, to: string) => rename(this.vendor, from, to);
  rmSync = (path: string, options?: RemoveOptions) => this.vendor.rmSync(path, options);
  rmdirSync = (path: string) => this.vendor.rmdirSync(path);
  unlinkSync = (path: string) => this.vendor.unlinkSync(path);
  copyFileSync = (from: string, to: string, mode?: number) =>
    this.vendor.copyFileSync(from, to, mode);
  accessSync = (path: string) => this.vendor.accessSync(path);
  symlinkSync = (target: string, path: string) => this.vendor.symlinkSync(target, path);
  chmodSync = (path: string, mode: number) => this.vendor.chmodSync(path, mode);
}
