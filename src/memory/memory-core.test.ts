import { Superblock } from '@jsonjoy.com/fs-core';
import { FileHandle, FsPromises, Volume } from '@jsonjoy.com/fs-node';
import * as memfs from 'memfs';
import { describe, expect, it } from 'vite-plus/test';
import { MemoryVolume } from './memory-volume.ts';

/** The names on an object that are calls, of its own or of its class. */
const callsOf = (made: object, names: string[]) =>
  names.filter((name) => typeof Reflect.get(made, name) === 'function');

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
    const paths = ['WriteStream', 'mkdtemp', 'mkdtempSync', 'realpath', 'realpathSync'];
    expect(callsOf(volume, paths)).toEqual(paths);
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
    expect(callsOf(volume.promises, ['readdir', 'realpath'])).toEqual(['readdir', 'realpath']);
    const handle = [
      'appendFile',
      'chmod',
      'chown',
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

/** A volume with a folder and a file, and the count of its nodes: those two and the top folder. */
function held() {
  const volume = new MemoryVolume();
  volume.fromNestedJSON({ '/d': null, '/f': 'one' }, '/');
  return { volume, nodes: () => Object.keys(volume.core.inodes).length };
}

describe('the nodes that the corrected core holds', () => {
  it('are as many as the files and folders', () => {
    expect(held().nodes()).toBe(3);
  });

  it('do not grow with each save through a second file', () => {
    const { volume, nodes } = held();
    for (let save = 0; save < 5; save += 1) {
      volume.writeFileSync('/f.tmp', `save ${save}`);
      volume.renameSync('/f.tmp', '/f');
    }
    expect(nodes()).toBe(3);
    expect(volume.core.releasedInos).toEqual([]);
  });

  it('go with a removed folder and all in it, and with a folder that a rename replaces', () => {
    const { volume, nodes } = held();
    volume.mkdirSync('/e/deeper', { recursive: true });
    volume.writeFileSync('/e/deeper/x', 'x');
    volume.renameSync('/e', '/d');
    expect(nodes()).toBe(5);
    volume.rmSync('/d', { recursive: true });
    expect(nodes()).toBe(2);
  });

  it('stay with the other name of a file, until the last one goes', () => {
    const { volume, nodes } = held();
    volume.linkSync('/f', '/d/g');
    volume.unlinkSync('/f');
    expect([nodes(), volume.readFileSync('/d/g', 'utf8')]).toEqual([3, 'one']);
    volume.unlinkSync('/d/g');
    expect(nodes()).toBe(2);
  });

  it('go while a file is open, which keeps its bytes until it closes', () => {
    const { volume, nodes } = held();
    const open = volume.openSync('/f', 'r');
    volume.writeFileSync('/f.tmp', 'two');
    volume.renameSync('/f.tmp', '/f');
    expect(nodes()).toBe(3);
    expect(volume.fstatSync(open)).toMatchObject({ size: 3, nlink: 0 });
    expect(volume.readFileSync(open, 'utf8')).toBe('one');
    volume.closeSync(open);
    expect(volume.core.fds).toEqual({});
    expect(volume.readFileSync('/f', 'utf8')).toBe('two');
  });
});

/** A file that holds four bytes of six, open to read and write. */
function sharedFile() {
  const volume = new MemoryVolume();
  volume.writeFileSync('/a.md', '');
  const given = new TextEncoder().encode('-held-');
  volume.core.holdBytes('/a.md', given.subarray(1, 5));
  const text = () => volume.readFileSync('/a.md', 'utf8');
  return { volume, given, text, file: volume.openSync('/a.md', 'r+') };
}

describe('bytes that the core holds with no copy', () => {
  it('stay as they were at a write in the middle, which changes the file alone', () => {
    const { volume, given, text, file } = sharedFile();
    volume.writeSync(file, 'X', 1);
    expect(text()).toBe('hXld');
    expect(new TextDecoder().decode(given)).toBe('-held-');
  });

  it('stay as they were at a write in the middle of a file that another call wrote', () => {
    const volume = new MemoryVolume();
    volume.writeFileSync('/f', 'text');
    const given = volume.core.heldBytes('/f');
    volume.writeSync(volume.openSync('/f', 'r+'), 'X', 1);
    expect(volume.readFileSync('/f', 'utf8')).toBe('tXxt');
    expect(new TextDecoder().decode(given)).toBe('text');
  });

  it('stay as they were as the file is cut and grows again', () => {
    const { volume, given, text, file } = sharedFile();
    volume.ftruncateSync(file, 2);
    volume.ftruncateSync(file, 4);
    expect(text()).toBe('he\0\0');
    expect(new TextDecoder().decode(given)).toBe('-held-');
  });
});
