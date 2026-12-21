import { Superblock } from '@jsonjoy.com/fs-core';
import { FileHandle, FsPromises, Volume } from '@jsonjoy.com/fs-node';
import * as memfs from 'memfs';
import { describe, expect, it } from 'vite-plus/test';

/** The names on an object that are calls, of its own or of its class. */
const callsOf = (held: object, names: string[]) =>
  names.filter((name) => typeof Reflect.get(held, name) === 'function');

describe("what the corrected core takes from memfs's own packages", () => {
  it('is what memfs itself is built with, and not a second copy', () => {
    expect(memfs.Volume).toBe(Volume);
    expect(Reflect.get(memfs.memfs().vol, '_core')).toBeInstanceOf(Superblock);
  });

  it('still has each call that a correction takes the place of', () => {
    const core = [
      'createNode',
      'getLinkParentAsDirOrThrow',
      'link',
      'mkdirp',
      'openFile',
      'openLink',
      'rename',
      'rm',
      'rmdir',
      'unlink',
    ];
    expect(callsOf(new Superblock(), core)).toEqual(core);
    const volume = new Volume();
    const stats = ['fstat', 'fstatSync', 'lstat', 'lstatSync', 'stat', 'statSync'];
    const reads = [...stats, 'readdir', 'readdirSync'];
    expect(callsOf(volume, reads)).toEqual(reads);
    const flagged = [
      'appendFile',
      'appendFileSync',
      'open',
      'openAsBlob',
      'openSync',
      'readFile',
      'readFileSync',
      'writeFile',
      'writeFileSync',
    ];
    expect(callsOf(volume, flagged)).toEqual(flagged);
    expect(volume.promises).toBeInstanceOf(FsPromises);
    expect(callsOf(volume.promises, ['readdir'])).toEqual(['readdir']);
    const handle = [
      'appendFile',
      'chmod',
      'chown',
      'createWriteStream',
      'datasync',
      'readFile',
      'stat',
      'sync',
      'truncate',
      'utimes',
      'writeFile',
    ];
    expect(callsOf(FileHandle.prototype, handle)).toEqual(handle);
  });
});
