/** The sync form of a file system in memory, with the calls that share a file's bytes with it. */
import { NodeSyncCalls } from './node-sync-calls.ts';
import type { VendorSyncCalls } from './node-sync-calls.ts';
import type { MemoryVolume } from './memory-volume.ts';

/**
 * The sync form of a file system in memory. Its own two calls take and give a file's bytes with no
 * copy, so that code can keep the same bytes in more than one place, such as in two file systems.
 */
export class MemorySyncCalls extends NodeSyncCalls {
  private readonly core: MemoryVolume['core'];

  constructor(vendor: VendorSyncCalls, { core }: MemoryVolume) {
    super(vendor);
    this.core = core;
  }

  /**
   * Gives a file that is there an array itself as what it holds, with no copy. It leaves the file's
   * mode and times as they are, and a watch hears nothing. Nothing may change what is in the array
   * after. A later write to the file writes in memory of its own, and leaves the array as it is.
   */
  holdBytesSync = (path: string, bytes: Uint8Array) => this.core.holdBytes(path, bytes);

  /**
   * What a file holds, as a new array over the file's own memory, with no copy. Nothing may change
   * what is in it.
   */
  heldBytesSync = (path: string): Uint8Array => this.core.heldBytes(path);
}
