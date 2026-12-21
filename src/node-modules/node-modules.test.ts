import * as nodePromises from 'node:fs/promises';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { fileSystemOf } from '../memory/memory.ts';
import { memoryNodeModules } from './node-modules.ts';

const refusal = (code: string, more: object = {}) => expect.objectContaining({ code, ...more });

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

  it('gives nothing in promises that the module of node has not', () => {
    const { promises } = memoryNodeModules();
    expect(Object.keys(promises).filter((name) => !(name in nodePromises))).toEqual([]);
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

  it.each([0o600, 0o200])('refuses a new name in a folder with the mode %o', (mode) => {
    const { fs } = memoryNodeModules({ '/a': 'one', '/d': null });
    fs.chmodSync('/d', mode);
    expect(() => fs.linkSync('/a', '/d/b')).toThrow(refusal('EACCES'));
    fs.chmodSync('/d', 0o755);
    expect(fs.readdirSync('/d')).toEqual([]);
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

  it('name the exact one where two are there that differ in case', () => {
    const { fs, ignoreCase } = memoryNodeModules({ '/a': 'low', '/A': 'up', '/b': 'b', '/B': 'B' });
    ignoreCase(true);
    fs.linkSync('/A', '/up');
    expect(fs.readFileSync('/up', 'utf8')).toBe('up');
    fs.unlinkSync('/A');
    fs.renameSync('/B', '/moved');
    expect(fs.readdirSync('/')).toEqual(['a', 'b', 'moved', 'up']);
    expect(fs.readFileSync('/moved', 'utf8')).toBe('B');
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

  it('calls back after the call returns', async () => {
    const { fs } = memoryNodeModules(tree);
    const heard: string[] = [];
    const listed = new Promise<void>((done) => {
      fs.readdir('/b', () => {
        heard.push('called back');
        done();
      });
    });
    heard.push('returned');
    await listed;
    expect(heard).toEqual(['returned', 'called back']);
  });

  it('keeps a backslash in a name, and a path as the call named it', () => {
    const { fs } = memoryNodeModules({ '/d': null });
    fs.mkdirSync('/d/x\\y');
    fs.writeFileSync('/d/x\\y/f', '');
    fs.writeFileSync('/d/p\\q', '');
    for (const top of ['/d', '/d/', 'd']) {
      expect(fs.readdirSync(top, { recursive: true })).toEqual(['p\\q', 'x\\y', 'x\\y/f']);
    }
  });

  it('gives a file as a blob, and refuses at once what is not there', async () => {
    const { fs } = memoryNodeModules({ '/f': 'one' });
    expect(await (await fs.openAsBlob('/f')).text()).toBe('one');
    expect(() => fs.openAsBlob('/none')).toThrow(refusal('ENOENT', { syscall: 'stat' }));
  });
});
