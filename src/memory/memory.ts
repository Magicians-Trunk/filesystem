/**
 * memfs's own file system in memory, in the layer's two forms, with its watch. In a browser that
 * gives no file system of its own, git and the app share one. Tests use it too.
 */
import { createFsFromVolume } from 'memfs';
import { MemorySyncCalls } from './memory-sync-calls.ts';
import { MemoryVolume } from './memory-volume.ts';
import { NodeCalls } from './node-calls.ts';
import { NodeSyncCalls } from './node-sync-calls.ts';
import type { IFs, NestedDirectoryJSON } from 'memfs';
import type {
  FileSyncCalls,
  Watch,
  WatchEvent,
  WholeFileSystem,
} from '../file-calls/file-calls.ts';

/** A change's kind, from memfs's name for it: `'rename'` or `'change'`, as node names them. */
const eventOf = (event: string): WatchEvent => (event === 'rename' ? 'rename' : 'change');

/** memfs's watch, which gives each change in node's form: its kind, and its name as text. */
const watchOf =
  (fs: IFs): Watch =>
  (path, options, listener) =>
    fs.watch(path, { recursive: options.recursive, encoding: 'utf8' }, (event, file) =>
      listener(eventOf(event), file),
    );

/**
 * A memfs file system in the layer's two forms, with its watch. It answers as that file system
 * does: one that `memoryNodeFs` makes answers as node, and one that memfs itself makes keeps
 * memfs's own answers.
 */
export const fileSystemOf = (fs: IFs): WholeFileSystem => ({
  promises: new NodeCalls(fs.promises),
  sync: new NodeSyncCalls(fs),
  watch: watchOf(fs),
});

/**
 * The sync form of a file system in memory. Its own two calls take and give a file's bytes with no
 * copy. Nothing may change what is in an array that they share.
 */
export interface MemorySync extends FileSyncCalls {
  /** Gives a file that is there an array itself as what it holds. A watch hears nothing. */
  holdBytesSync: (path: string, bytes: Uint8Array) => void;
  /** What a file holds, as a new array over the file's own memory. */
  heldBytesSync: (path: string) => Uint8Array;
}

/** A file system in memory, whose sync form also shares a file's bytes with no copy. */
export interface MemoryFileSystem extends WholeFileSystem {
  /** The sync form. */
  sync: MemorySync;
  /** The watch of a folder. */
  watch: Watch;
}

/**
 * A new file system in memory, with the files and folders that `tree` names, as memfs's `memfs`
 * takes them: text for a file, and `null` for an empty folder. It answers as node does.
 */
export function memoryFileSystem(tree: NestedDirectoryJSON = {}): MemoryFileSystem {
  const volume = new MemoryVolume();
  volume.fromNestedJSON(tree, '/');
  const fs = createFsFromVolume(volume);
  return { ...fileSystemOf(fs), sync: new MemorySyncCalls(fs, volume) };
}
