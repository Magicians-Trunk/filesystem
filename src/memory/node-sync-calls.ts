/**
 * memfs's file system in memory in the layer's sync form: the twin of the promise form's edge (see:
 * `NodeCalls`).
 */
import {
  bytesOf,
  entryOf,
  isEntry,
  isName,
  nameOf,
  statsOf,
  writeOptionsOf,
} from './node-answers.ts';
import { encodingOf } from '../file-calls/node-refusals.ts';
import type { IFs } from 'memfs';
import type {
  AsBytes,
  AsText,
  FileSyncCalls,
  FolderEntry,
  RemoveOptions,
  WriteOptions,
} from '../file-calls/file-calls.ts';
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

/** memfs's sync calls as the layer's sync form. */
export class NodeSyncCalls implements FileSyncCalls {
  private readonly vendor: VendorSyncCalls;

  constructor(vendor: VendorSyncCalls) {
    this.vendor = vendor;
    // Calls of its own, as the others are, so a spread keeps them too.
    Object.assign(this, {
      readFileSync: this.readFileSync.bind(this),
      readlinkSync: this.readlinkSync.bind(this),
      readdirSync: this.readdirSync.bind(this),
    });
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
    this.vendor.mkdirSync(path, options);
  renameSync = (from: string, to: string) => this.vendor.renameSync(from, to);
  rmSync = (path: string, options?: RemoveOptions) => this.vendor.rmSync(path, options);
  rmdirSync = (path: string) => this.vendor.rmdirSync(path);
  unlinkSync = (path: string) => this.vendor.unlinkSync(path);
  copyFileSync = (from: string, to: string, mode?: number) =>
    this.vendor.copyFileSync(from, to, mode);
  accessSync = (path: string) => this.vendor.accessSync(path);
  symlinkSync = (target: string, path: string) => this.vendor.symlinkSync(target, path);
  chmodSync = (path: string, mode: number) => this.vendor.chmodSync(path, mode);
}
