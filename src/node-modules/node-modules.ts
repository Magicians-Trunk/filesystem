/**
 * A file system in memory in the place of node's own modules, for a test of code that calls
 * `node:fs` and `node:fs/promises` itself. memfs holds the files, and answers as node does.
 */
import { createFsFromVolume } from 'memfs';
import { HostVolume, hostConstants } from './host-volume.ts';
import type { MemoryHandle } from '../memory/memory-handle.ts';
import type { IFs, NestedDirectoryJSON } from 'memfs';

export type { MemoryHandle };

/** The calls of `node:fs/promises` in memory. */
export interface MemoryPromiseCalls extends Omit<IFs['promises'], 'open'> {
  /** Opens a file, with flags by name, by number, or `null` for `'r'`. */
  open(
    path: string | URL | Uint8Array,
    flags?: string | number | null,
    mode?: string | number,
  ): Promise<MemoryHandle>;
}

/** A file system in memory, as node's two modules and with what a test sets on it. */
export interface MemoryNodeModules {
  /** The calls of `node:fs`, which stand in for the module. A spread of it keeps each call. */
  fs: IFs & {
    /** The calls of `node:fs/promises`, the same as `promises` beside this. */
    promises: MemoryPromiseCalls;
  };
  /** The calls of `node:fs/promises`, which stand in for the module. They are `fs.promises` too. */
  promises: MemoryPromiseCalls;
  /**
   * Sets whether names that differ only in case name one file, as on the disk of most Macs. At
   * first they do not. A rename that changes only the case gives the file the new name.
   */
  ignoreCase: (ignored: boolean) => void;
}

/**
 * A new file system in memory, in the place of node's own modules. `tree` names its files and
 * folders, as for `memoryFileSystem`. A flag given as a number takes the numbers of
 * `node:fs`'s `constants` on this computer, which `fs.constants` holds too.
 */
export function memoryNodeModules(tree: NestedDirectoryJSON = {}): MemoryNodeModules {
  const volume = new HostVolume();
  volume.fromNestedJSON(tree, '/');
  const promises = Object.assign({}, volume.promises, { constants: hostConstants });
  // memfs keeps what its promise calls work with beside them, which node's module has not.
  Reflect.deleteProperty(promises, 'fs');
  Reflect.deleteProperty(promises, 'FileHandle');
  const fs = Object.assign(createFsFromVolume(volume), { constants: hostConstants, promises });
  return {
    fs,
    promises,
    ignoreCase: (ignored) => {
      volume.core.caseRule.ignored = ignored;
    },
  };
}
