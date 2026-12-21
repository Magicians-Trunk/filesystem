import { constants } from 'node:fs';
import { Readable } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { fileSystemOf } from '../memory/memory.ts';
import { memoryNodeModules } from './node-modules.ts';

const refusal = (code: string, more: object = {}) => expect.objectContaining({ code, ...more });

/** Reads what an open file holds from a position, or on from the last read. */
async function readOf(file: ReadableFile, position: number | null = 0) {
  const buffer = new Uint8Array(16);
  const { bytesRead } = await file.read(buffer, 0, buffer.length, position);
  return new TextDecoder().decode(buffer.subarray(0, bytesRead));
}
type ReadableFile = {
  read: (...asked: [Uint8Array, number, number, number | null]) => Promise<{ bytesRead: number }>;
};

/** The callback of `readdir`. */
type NamesDone = (error?: Error | null, names?: unknown) => void;

afterEach(() => {
  vi.useRealTimers();
});

describe('a file system in memory in the place of node modules', () => {
  it('gives the same files in both modules, and in the forms of the layer', async () => {
    const { fs, promises } = memoryNodeModules({ '/a': 'one' });
    expect(fs.promises).toBe(promises);
    await promises.writeFile('/b', 'two');
    expect(fs.readFileSync('/b', 'utf8')).toBe('two');
    const layer = fileSystemOf(fs);
    layer.sync.writeFileSync('/c', 'three');
    expect(await promises.readdir('/')).toEqual(['a', 'b', 'c']);
    expect(memoryNodeModules().fs.readdirSync('/')).toEqual([]);
  });

  it('keeps each call in a spread, of the modules and of the layer', async () => {
    const disk = memoryNodeModules({ '/a': 'one' });
    const [fs, promises] = [{ ...disk.fs }, { ...disk.promises }];
    expect(fs.readFileSync('/a', 'utf8')).toBe(await promises.readFile('/a', 'utf8'));
    const layer = fileSystemOf(disk.fs);
    const [sync, calls] = [{ ...layer.sync }, { ...layer.promises }];
    expect(sync.readFileSync('/a', 'utf8')).toBe(await calls.readFile('/a', 'utf8'));
    expect({ ...layer.sync.lstatSync('/a') }.isFile()).toBe(true);
  });
});

describe('a hard link in memory', () => {
  it('gives a file a second name, with one inode, mode and content', async () => {
    const { fs, promises } = memoryNodeModules({ '/a': 'one', '/d': null });
    fs.symlinkSync('a', '/to-a');
    fs.symlinkSync('d', '/to-d');
    await promises.link('/to-a', '/to-d/b');
    fs.appendFileSync('/d/b', '!');
    fs.chmodSync('/d/b', 0o600);
    expect(fs.readFileSync('/a', 'utf8')).toBe('one!');
    const [a, b] = [fs.statSync('/a'), fs.lstatSync('/d/b')];
    expect([a.ino, a.mode, a.nlink]).toEqual([b.ino, 0o100600, 2]);
    fs.renameSync('/a', '/d/b');
    expect([fs.existsSync('/a'), fs.existsSync('/d/b')]).toEqual([true, true]);
  });

  it('refuses a folder, a taken name, and a place that is not there or not writable', () => {
    const { fs } = memoryNodeModules({ '/a': 'one', '/d': null });
    const refused = { '/d': 'EPERM', '/none': 'ENOENT' };
    for (const [from, code] of Object.entries(refused)) {
      expect(() => fs.linkSync(from, '/b')).toThrow(refusal(code, { path: from, dest: '/b' }));
    }
    expect(() => fs.linkSync('/a', '/d')).toThrow(refusal('EEXIST'));
    expect(() => fs.linkSync('/a', '/none/b')).toThrow(refusal('ENOENT', { dest: '/none/b' }));
    expect(() => fs.linkSync('/a', '/a/b')).toThrow(refusal('ENOTDIR'));
    fs.chmodSync('/d', 0o555);
    expect(() => fs.linkSync('/a', '/d/b')).toThrow(refusal('EACCES'));
    expect(fs.statSync('/a').nlink).toBe(1);
  });

  it('moves the time of change of a file that loses one of its names', () => {
    const { fs } = memoryNodeModules({ '/a': 'one', '/new': 'two', '/d': null, '/e': null });
    const goes = {
      '/unlink': () => fs.unlinkSync('/unlink'),
      '/rename': () => fs.renameSync('/new', '/rename'),
      '/d/a': () => fs.rmSync('/d', { recursive: true }),
      '/e/a': () => fs.rmdirSync('/e', { recursive: true }),
    };
    for (const [name, go] of Object.entries(goes)) {
      fs.linkSync('/a', name);
      const before = fs.statSync('/a').ctimeMs;
      go();
      const after = fs.statSync('/a');
      expect(after.ctimeMs).toBeGreaterThan(before);
      expect(after.nlink).toBe(1);
    }
  });
});

describe('the owner of a file in memory', () => {
  it('reads and writes by the bits of the class that the call is in', () => {
    const { fs } = memoryNodeModules({ '/f': 'one' });
    fs.chmodSync('/f', 0o040);
    expect(() => fs.readFileSync('/f')).toThrow(refusal('EACCES'));
    fs.chownSync('/f', 1, 0);
    expect(fs.readFileSync('/f', 'utf8')).toBe('one');
    fs.chownSync('/f', 1, 1);
    expect(() => fs.readFileSync('/f')).toThrow(refusal('EACCES'));
  });
});

describe('mkdtemp and cp in memory', () => {
  it('makes a new folder each time, by the prefix', async () => {
    const { fs, promises } = memoryNodeModules();
    const made = [await promises.mkdtemp('/t-'), fs.mkdtempSync('/t-')].map(String);
    expect(made).toEqual([
      expect.stringMatching(/^\/t-\w{6}$/u),
      expect.stringMatching(/^\/t-\w{6}$/u),
    ]);
    expect(fs.readdirSync('/')).toEqual(made.map((path) => path.slice(1)).toSorted());
  });

  it('copies a folder with its links as links, and refuses one without recursive', async () => {
    const { fs, promises } = memoryNodeModules({ '/d/sub/f': 'x' });
    fs.symlinkSync('/d/sub', '/d/link');
    await promises.cp('/d', '/copy', { recursive: true });
    expect(fs.readFileSync('/copy/sub/f', 'utf8')).toBe('x');
    expect(fs.readlinkSync('/copy/link')).toBe('/d/sub');
    await expect(promises.cp('/d', '/flat')).rejects.toEqual(refusal('ERR_FS_EISDIR'));
  });
});

describe('an open file of the modules in memory', () => {
  it('reads whole, writes at its place, and gives what a handle of node gives', async () => {
    const { fs, promises } = memoryNodeModules({ '/f': 'three' });
    const file = await promises.open('/f', 'r+');
    await file.writeFile('TH');
    expect(await file.readFile('utf8')).toBe('ree');
    await file.appendFile('!');
    await file.chmod(0o600);
    await file.utimes(1, 2);
    await file.datasync();
    await file.sync();
    expect(await file.stat()).toMatchObject({ size: 6, mode: 0o100600, mtimeMs: 2000 });
    await file.chown(0, 0);
    await file.truncate(2);
    expect(await readOf(file)).toBe('TH');
    await file.close();
    expect(fs.readFileSync('/f', 'utf8')).toBe('TH');
    await expect(file.readFile()).rejects.toEqual(refusal('EBADF', { syscall: 'readFile' }));
  });

  it('writes a stream to its file, and closes it at the end unless autoClose is false', async () => {
    const { fs, promises } = memoryNodeModules();
    const ended = await promises.open('/f', 'w');
    await pipeline(
      Readable.from([Buffer.from('one '), Buffer.from('two')]),
      ended.createWriteStream(),
    );
    expect(fs.readFileSync('/f', 'utf8')).toBe('one two');
    await expect(ended.writeFile('more')).rejects.toEqual(refusal('EBADF'));
    const kept = await promises.open('/f', 'w');
    await finished(kept.createWriteStream({ autoClose: false }).end('one'));
    await kept.writeFile('two');
    expect(fs.readFileSync('/f', 'utf8')).toBe('onetwo');
  });

  it('gives the error of a stream that fails, and closes the file', async () => {
    const { fs, promises } = memoryNodeModules({ '/f': 'kept' });
    const file = await promises.open('/f', 'r');
    await expect(
      pipeline(Readable.from([Buffer.from('lost')]), file.createWriteStream()),
    ).rejects.toEqual(refusal('EBADF', { syscall: 'write' }));
    await expect(file.sync()).rejects.toEqual(refusal('EBADF'));
    expect(fs.readFileSync('/f', 'utf8')).toBe('kept');
  });

  it('stays on its file when the file moves, and when its last name goes', async () => {
    const { fs, promises } = memoryNodeModules();
    const file = await promises.open('/f', 'w+');
    await file.writeFile('a');
    fs.renameSync('/f', '/g');
    await file.writeFile('b');
    expect(fs.readFileSync('/g', 'utf8')).toBe('ab');
    fs.unlinkSync('/g');
    await file.writeFile('c');
    expect(await readOf(file)).toBe('abc');
  });

  it('keeps to its flags by its number too', () => {
    const { fs } = memoryNodeModules({ '/f': 'one' });
    const read = fs.openSync('/f', 'r');
    expect(() => fs.writeFileSync(read, 'two')).toThrow(refusal('EBADF'));
    expect(() => fs.ftruncateSync(read)).toThrow(refusal('EINVAL'));
    fs.closeSync(read);
    fs.writeFileSync(read, '');
    expect(() => fs.writeFileSync(read, 'two')).toThrow(refusal('EBADF'));
    const added = fs.openSync('/f', 'a');
    expect(() => fs.readFileSync(added)).toThrow(refusal('EBADF', { syscall: 'read' }));
    fs.ftruncateSync(added, 1);
    expect(fs.readFileSync('/f', 'utf8')).toBe('o');
  });
});

describe('the flags of an open in memory', () => {
  const {
    O_APPEND,
    O_CREAT,
    O_DIRECTORY,
    O_EXCL,
    O_NOFOLLOW,
    O_RDONLY,
    O_RDWR,
    O_TRUNC,
    O_WRONLY,
  } = constants;

  it('takes the numbers of this computer, which its constants hold', async () => {
    const { fs, promises } = memoryNodeModules();
    expect([fs.constants, promises.constants]).toEqual([constants, constants]);
    const made = await promises.open('/f', O_CREAT | O_EXCL | O_WRONLY, 0o600);
    await made.writeFile('one');
    await expect(readOf(made)).rejects.toEqual(refusal('EBADF'));
    expect(fs.statSync('/f').mode).toBe(0o100600);
    expect(() => fs.openSync('/f', O_CREAT | O_EXCL | O_WRONLY)).toThrow(refusal('EEXIST'));
    fs.writeFileSync(fs.openSync('/f', O_WRONLY | O_APPEND), 'two');
    const both = await promises.open('/f', O_RDWR);
    await both.writeFile('ONE');
    expect(await readOf(both)).toBe('ONEtwo');
    fs.symlinkSync('f', '/l');
    expect(() => fs.openSync('/l', O_NOFOLLOW)).toThrow(refusal('ELOOP'));
    expect(() => fs.openSync('/f', O_DIRECTORY)).toThrow(refusal('ENOTDIR'));
    expect(() => fs.openSync('/f', O_WRONLY | O_RDWR)).toThrow(refusal('EINVAL'));
  });

  it('empties a file that is opened to read, but no folder and none that is not writable', () => {
    const { fs } = memoryNodeModules({ '/f': 'one', '/kept': 'one' });
    fs.openSync('/f', O_RDONLY | O_TRUNC);
    expect(fs.readFileSync('/f', 'utf8')).toBe('');
    expect(() => fs.openSync('/', O_RDONLY | O_TRUNC)).toThrow(refusal('EISDIR'));
    fs.chmodSync('/kept', 0o444);
    expect(() => fs.openSync('/kept', O_RDONLY | O_TRUNC)).toThrow(refusal('EACCES'));
    expect(fs.readFileSync('/kept', 'utf8')).toBe('one');
  });

  it('takes null as the default of each call', async () => {
    const { fs, promises } = memoryNodeModules({ '/f': 'one' });
    // memfs types no null for a flag, which node takes.
    const flag = Object(null).none ?? null;
    const file = await promises.open('/f', null);
    expect(await readOf(file, null)).toBe('one');
    expect(await readOf(file, null)).toBe('');
    await promises.appendFile('/f', 'two', { flag });
    expect(fs.readFileSync('/f', { encoding: 'utf8', flag })).toBe('onetwo');
    fs.writeFileSync('/f', 'three', { flag });
    expect(fs.readFileSync('/f', 'utf8')).toBe('three');
    await promises.writeFile('/f', '!', { flag: O_WRONLY | O_APPEND });
    expect(await promises.readFile('/f', 'utf8')).toBe('three!');
    await expect(promises.open('/f', 'rw')).rejects.toEqual(refusal('ERR_INVALID_ARG_VALUE'));
  });
});

describe('what stat and lstat give in memory', () => {
  const MADE = new Date('2026-01-01T00:00:00.000Z');
  const CHANGED = new Date('2026-01-01T00:00:02.000Z');

  /** A file made at one time, whose mode changed at a later one. */
  function changed() {
    vi.useFakeTimers({ now: MADE });
    const disk = memoryNodeModules({ '/f': 'one' });
    vi.setSystemTime(CHANGED);
    disk.fs.chmodSync('/f', 0o600);
    return disk;
  }

  it('gives the dates beside the times, as numbers and as bigints', async () => {
    const { fs, promises } = changed();
    const dates = { atime: MADE, mtime: MADE, ctime: CHANGED, birthtime: MADE };
    const numbers = { mtimeMs: MADE.getTime(), ctimeMs: CHANGED.getTime() };
    for (const stats of [
      fs.statSync('/f'),
      fs.lstatSync('/f'),
      fs.fstatSync(fs.openSync('/f', 'r')),
      await promises.stat('/f'),
      await promises.lstat('/f'),
      await (await promises.open('/f', 'r')).stat(),
    ]) {
      expect(stats).toMatchObject({ ...dates, ...numbers });
    }
    const [changedMs, madeMs] = [BigInt(CHANGED.getTime()), BigInt(MADE.getTime())];
    expect(await promises.lstat('/f', { bigint: true })).toMatchObject({
      ...dates,
      mtimeMs: madeMs,
      mtimeNs: madeMs * 1_000_000n,
      ctimeMs: changedMs,
      ctimeNs: changedMs * 1_000_000n,
    });
  });

  it('gives each of many changes in one millisecond a later time, and follows a clock set back', () => {
    const { fs } = changed();
    const changedMs = () => {
      fs.chmodSync('/f', 0o600);
      return fs.statSync('/f').ctimeMs;
    };
    const times = Array.from({ length: 2500 }, changedMs);
    expect(new Set(times).size).toBe(2500);
    expect(times).toEqual(times.toSorted((a, b) => a - b));
    vi.setSystemTime(MADE);
    expect(changedMs()).toBe(MADE.getTime());
  });

  it('gives nothing for what is not there when asked to throw nothing', async () => {
    const { fs, promises } = memoryNodeModules();
    const quiet = { throwIfNoEntry: false } as const;
    expect([fs.statSync('/none', quiet), fs.lstatSync('/none', quiet)]).toEqual([
      undefined,
      undefined,
    ]);
    expect(() => fs.statSync('/none')).toThrow(refusal('ENOENT', { syscall: 'stat' }));
    await expect(promises.stat('/none')).rejects.toEqual(refusal('ENOENT'));
  });
});

describe('names in memory that differ only in case', () => {
  it('name two files at first, and one file once case is ignored', () => {
    const { fs, ignoreCase } = memoryNodeModules({ '/Notes.txt': 'one' });
    expect(fs.existsSync('/notes.txt')).toBe(false);
    ignoreCase(true);
    fs.writeFileSync('/NOTES.txt', 'two');
    expect(fs.readFileSync('/notes.txt', 'utf8')).toBe('two');
    expect(fs.realpathSync('/notes.txt')).toBe('/Notes.txt');
    expect(fs.existsSync('/other.txt')).toBe(false);
    expect(fs.readdirSync('/')).toEqual(['Notes.txt']);
    ignoreCase(false);
    expect(fs.existsSync('/notes.txt')).toBe(false);
  });

  it('take the new case from a rename that changes only the case', async () => {
    const { fs, promises, ignoreCase } = memoryNodeModules({ '/Dir/Notes.txt': 'one', '/x': 'x' });
    ignoreCase(true);
    await promises.rename('/Dir/Notes.txt', '/dir/notes.txt');
    await promises.rename('/Dir', '/dir');
    expect(fs.readdirSync('/', { recursive: true })).toEqual(['dir', 'x', 'dir/notes.txt']);
    expect(() => fs.renameSync('/dir', '/DIR/in')).toThrow(refusal('EINVAL'));
    fs.renameSync('/x', '/dir/NOTES.txt');
    expect(fs.readdirSync('/dir')).toEqual(['NOTES.txt']);
    fs.unlinkSync('/DIR/Notes.txt');
    expect(fs.readdirSync('/Dir')).toEqual([]);
  });
});

describe('readdir and openAsBlob of the modules in memory', () => {
  const tree = { '/a/q/r': '', '/a/z': '', '/b/x': '', '/c': '' };

  it('lists each level before the next, through links, at once and by callback', async () => {
    const { fs, promises } = memoryNodeModules(tree);
    fs.symlinkSync('b', '/l');
    fs.symlinkSync('gone', '/m');
    const levels = ['a', 'b', 'c', 'l', 'm', 'a/q', 'a/z', 'b/x', 'l/x', 'a/q/r'];
    expect(fs.readdirSync('/', { recursive: true })).toEqual(levels);
    const names = promisify((path: string, asked: object, done: NamesDone) =>
      fs.readdir(path, asked, done),
    );
    expect(await names('/', { recursive: true })).toEqual(levels);
    expect(await promisify((done: NamesDone) => fs.readdir('/b', done))()).toEqual(['x']);
    await expect(names('/none', {})).rejects.toEqual(refusal('ENOENT', { syscall: 'scandir' }));
    expect(await promises.readdir('/', { recursive: true })).toEqual([
      'a',
      'b',
      'c',
      'l',
      'm',
      'l/x',
      'b/x',
      'a/q',
      'a/z',
      'a/q/r',
    ]);
    expect(fs.readdirSync('/l', { withFileTypes: true })).toMatchObject([
      { name: 'x', parentPath: '/l' },
    ]);
  });

  it('gives a file as a blob, and refuses at once what is not there', async () => {
    const { fs } = memoryNodeModules({ '/f': 'one' });
    expect(await (await fs.openAsBlob('/f')).text()).toBe('one');
    expect(() => fs.openAsBlob('/none')).toThrow(refusal('ENOENT', { syscall: 'stat' }));
  });
});
