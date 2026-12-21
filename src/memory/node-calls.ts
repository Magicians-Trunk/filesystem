/**
 * memfs's file systems in the layer's promise form: its calls in node's forms. memfs types each
 * result loosely, such as a name that can be bytes, and this gives each in node's form. It answers
 * as the file system under it does: `MemoryCore` corrects the one in memory, and `FolderCalls` a
 * browser's folder.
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
import type {
  AsBytes,
  AsText,
  FileCalls,
  FolderEntry,
  OpenFile,
  RemoveOptions,
  WriteOptions,
} from '../file-calls/file-calls.ts';
import type { VendorCalls, VendorEntry, VendorName } from './node-answers.ts';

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
    // Calls of its own, as the others are, so a spread keeps them too.
    Object.assign(this, {
      readFile: this.readFile.bind(this),
      readlink: this.readlink.bind(this),
      readdir: this.readdir.bind(this),
    });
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
  mkdir = (path: string, options?: { recursive?: boolean }) => this.vendor.mkdir(path, options);
  rename = (from: string, to: string) => this.vendor.rename(from, to);
  rm = (path: string, options?: RemoveOptions) => this.vendor.rm(path, options);
  rmdir = (path: string) => this.vendor.rmdir(path);
  unlink = (path: string) => this.vendor.unlink(path);
  open = async (path: string, flags: 'r' | 'w') => openedAs(await this.vendor.open(path, flags));
  copyFile = (from: string, to: string, mode?: number) => this.vendor.copyFile(from, to, mode);
  access = (path: string) => this.vendor.access(path);
  symlink = (target: string, path: string) => this.vendor.symlink(target, path);
  chmod = (path: string, mode: number) => this.vendor.chmod(path, mode);
}
