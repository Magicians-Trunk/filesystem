import type * as sync from 'node:fs';
import type * as promises from 'node:fs/promises';
import { describe, expect, expectTypeOf, it } from 'vite-plus/test';
import { disk, diskFileSystem, diskSync, diskWatch } from '../disk/disk.ts';
import type { PromiseFsClient } from 'isomorphic-git';
import type { FileCalls, FileSyncCalls, FileSystem, Watcher } from './file-calls.ts';

/** Each call of the promise form, by name, which a twin in the sync form ends in `Sync`. */
type Twinned = Exclude<keyof FileCalls, 'open' | 'constants'>;

/**
 * These checks are of types. isomorphic-git types each call of its file system as `Function`, so a
 * check against its type proves only that the layer has each call by name. The checks against
 * node's own calls prove more: each form of each call that the layer names, the forms that
 * isomorphic-git makes included, is one that node takes, with node's result. What isomorphic-git
 * passes at run time is checked by its own calls through the layer, in the tests of each form.
 */
describe("the layer's forms", () => {
  it("has each of isomorphic-git's calls by name, so it takes a file system as its fs", () => {
    expectTypeOf<keyof PromiseFsClient['promises']>().toExtend<keyof FileCalls>();
    expectTypeOf<FileSystem>().toExtend<PromiseFsClient>();
  });

  it("takes node's own calls, in each form that the layer names", () => {
    expectTypeOf<typeof promises>().toExtend<FileCalls>();
    expectTypeOf<typeof sync>().toExtend<FileSyncCalls>();
    expectTypeOf<ReturnType<typeof sync.watch>>().toExtend<Watcher>();
    expectTypeOf<`${Twinned}Sync`>().toEqualTypeOf<keyof FileSyncCalls>();
  });

  it('names each form of a call that isomorphic-git makes', () => {
    expectTypeOf<FileCalls['readFile']>().toBeCallableWith('/a', { encoding: 'utf8' });
    expectTypeOf<FileCalls['readFile']>().toBeCallableWith('/a', {});
    expectTypeOf<FileCalls['writeFile']>().toBeCallableWith('/a', 'a', 'utf8');
    expectTypeOf<FileCalls['writeFile']>().toBeCallableWith('/a', 'a', { mode: 0o755 });
    expectTypeOf<FileCalls['rm']>().toBeCallableWith('/a', { recursive: true });
    expectTypeOf<FileCalls['readlink']>().toBeCallableWith('/a', { encoding: 'buffer' });
    expectTypeOf<FileSyncCalls['readlinkSync']>().toBeCallableWith('/a', { encoding: 'buffer' });
  });

  it("gives the disk as node's own calls, in both forms", () => {
    expect(diskFileSystem).toEqual({ promises: disk, sync: diskSync, watch: diskWatch });
  });
});
