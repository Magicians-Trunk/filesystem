import { add, commit, init, statusMatrix } from 'isomorphic-git';
import { fsa } from 'memfs/lib/fsa/index.js';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vite-plus/test';
import { FILE_MODE, FOLDER_MODE, FolderCalls } from './folder-calls.ts';
import type { IFileSystemDirectoryHandle } from 'memfs/lib/fsa/index.js';

/** A browser's folder in memory, as memfs gives one, with a project's folder and a file. */
async function made() {
  const calls = new FolderCalls(fsa({ mode: 'readwrite' }).dir);
  await calls.mkdir('/p/sub', { recursive: true });
  await calls.writeFile('/p/a.md', 'a');
  await calls.writeFile('/p/sub/b.md', 'b');
  return calls;
}

/** Has each folder of memfs refuse the names that a browser refuses, which memfs itself takes. */
function refuseNames(dir: IFileSystemDirectoryHandle) {
  const folders: IFileSystemDirectoryHandle = Object.getPrototypeOf(dir);
  for (const kind of ['getDirectoryHandle', 'getFileHandle'] as const) {
    const taken = folders[kind];
    vi.spyOn(folders, kind).mockImplementation(
      new Proxy(taken, {
        apply: (own, self, given) =>
          ['', '.', '..'].includes(String(given[0]))
            ? Promise.reject(new TypeError('Name is not allowed.'))
            : Reflect.apply(own, self, given),
      }),
    );
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a browser's folder in the layer's promise form", () => {
  it("takes the browser's own handle of a folder, or memfs's in memory, with no cast", () => {
    expectTypeOf(FolderCalls).constructorParameters.toEqualTypeOf<
      [FileSystemDirectoryHandle | IFileSystemDirectoryHandle]
    >();
  });

  it("gives a file's real size and time of last write, and a folder's kind", async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
    const calls = await made();
    vi.setSystemTime(2_000_000);
    await calls.writeFile('/p/a.md', 'b!');
    const stats = await calls.stat('/p/a.md');
    expect([stats.size, stats.mtimeMs, stats.ctimeMs, stats.isFile()]).toEqual([
      2,
      2_000_000,
      2_000_000,
      true,
    ]);
    expect([stats.isDirectory(), stats.isSymbolicLink(), stats.mode]).toEqual([
      false,
      false,
      FILE_MODE,
    ]);
    const folder = await calls.lstat('/p');
    expect([folder.isDirectory(), folder.size, folder.mode]).toEqual([true, 0, FOLDER_MODE]);
    expect((await calls.stat('/')).isDirectory()).toBe(true);
  });

  it('lets git see an edit that keeps the size of a file', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
    const calls = await made();
    const git = { fs: { promises: calls }, dir: '/p' };
    await init(git);
    await add({ ...git, filepath: 'a.md' });
    expect(await statusMatrix({ ...git, filepaths: ['a.md'] })).toEqual([['a.md', 0, 2, 2]]);
    vi.setSystemTime(2_000_000);
    await calls.writeFile('/p/a.md', 'z');
    expect(await statusMatrix({ ...git, filepaths: ['a.md'] })).toEqual([['a.md', 0, 2, 3]]);
  });

  it('keeps no modes, so a chmod sets nothing and git sees no change of mode', async () => {
    const calls = await made();
    const git = { fs: { promises: calls }, dir: '/p' };
    await init(git);
    await add({ ...git, filepath: 'a.md' });
    await commit({ ...git, message: 'a', author: { name: 'A', email: 'a@example.com' } });
    await calls.chmod('/p/a.md', 0o755);
    await calls.chmod('/p/sub', 0o700);
    expect([(await calls.stat('/p/a.md')).mode, (await calls.stat('/p/sub')).mode]).toEqual([
      FILE_MODE,
      FOLDER_MODE,
    ]);
    expect(await statusMatrix({ ...git, filepaths: ['a.md'] })).toEqual([['a.md', 1, 1, 1]]);
  });

  it('removes a folder only with recursive, and refuses as node does without it', async () => {
    const calls = await made();
    for (const options of [undefined, { force: true }]) {
      await expect(calls.rm('/p/sub', options)).rejects.toMatchObject({
        name: 'SystemError',
        message: 'Path is a directory: rm returned EISDIR (is a directory) /p/sub',
        code: 'ERR_FS_EISDIR',
        errno: 21,
        syscall: 'rm',
        path: '/p/sub',
        info: {
          code: 'EISDIR',
          message: 'is a directory',
          path: '/p/sub',
          syscall: 'rm',
          errno: 21,
        },
      });
    }
    expect(await calls.readdir('/p/sub')).toEqual(['b.md']);
    await calls.rm('/p/a.md');
    await calls.rm('/p/none.md', { force: true });
    expect(await calls.readdir('/p')).toEqual(['sub']);
  });

  it('passes on each failure of a removal with force, past one of what is not there', async () => {
    const { dir } = fsa({ mode: 'readwrite' });
    const calls = new FolderCalls(dir);
    await calls.writeFile('/a.md', 'a');
    await calls.rm('/none/b.md', { force: true });
    await expect(calls.rm('/a.md/b.md', { force: true })).rejects.toMatchObject({
      code: 'ENOTDIR',
    });
    const lapsed = new DOMException('The permission lapsed.', 'NotAllowedError');
    vi.spyOn(dir, 'removeEntry').mockRejectedValue(lapsed);
    await expect(calls.rm('/a.md', { force: true })).rejects.toBe(lapsed);
    await expect(calls.rm('/a.md', { force: true, recursive: true })).rejects.toBe(lapsed);
  });

  it('refuses the stats of what is not there, as node does', async () => {
    const calls = await made();
    await expect(calls.stat('/p/none.md')).rejects.toMatchObject({
      code: 'ENOENT',
      syscall: 'stat',
    });
    await expect(calls.stat('/p/a.md/c.md')).rejects.toMatchObject({ code: 'ENOTDIR' });
  });

  it('refuses a folder made where one is already there, unless recursive', async () => {
    const calls = await made();
    await expect(calls.mkdir('/p/sub')).rejects.toMatchObject({ code: 'EEXIST', path: '/p/sub' });
    expect(await calls.mkdir('/p/sub', { recursive: true })).toBeUndefined();
    expect(await calls.mkdir('/p/new')).toBeUndefined();
    expect(await calls.readdir('/p')).toEqual(['a.md', 'new', 'sub']);
  });

  it('gives the first folder that a recursive mkdir makes, and refuses a file in the way', async () => {
    const calls = await made();
    expect(await calls.mkdir('/p/new/deeper/deepest', { recursive: true })).toBe('/p/new');
    await expect(calls.mkdir('/p/a.md', { recursive: true })).rejects.toMatchObject({
      code: 'EEXIST',
      syscall: 'mkdir',
    });
  });

  it('refuses a file moved over a folder', async () => {
    const calls = await made();
    await expect(calls.rename('/p/a.md', '/p/sub')).rejects.toMatchObject({
      code: 'EISDIR',
      dest: '/p/sub',
    });
    expect(await calls.readFile('/p/a.md', 'utf8')).toBe('a');
  });

  it('takes the folder itself as there already, and asks the browser for no folder with no name', async () => {
    const calls = await made();
    expect(await calls.mkdir('/', { recursive: true })).toBeUndefined();
    await expect(calls.mkdir('/')).rejects.toMatchObject({ code: 'EEXIST', path: '/' });
    expect(await calls.readdir('/')).toEqual(['p']);
  });

  it('moves a folder with all that it holds, as a rename does', async () => {
    const calls = await made();
    await calls.mkdir('/p/sub/deeper');
    await calls.writeFile('/p/sub/deeper/c.md', 'c');
    await calls.mkdir('/q');
    await calls.rename('/p/sub', '/q');
    expect(await calls.readFile('/q/deeper/c.md', 'utf8')).toBe('c');
    expect(await calls.readFile('/q/b.md', { encoding: 'utf8' })).toBe('b');
    await expect(calls.stat('/p/sub')).rejects.toMatchObject({ code: 'ENOENT' });
    await calls.rename('/p/a.md', '/p/c.md');
    expect(await calls.readFile('p/c.md')).toEqual(Buffer.from('a'));
  });

  it('refuses a folder moved into itself, over a file, or over a folder that holds something', async () => {
    const calls = await made();
    await expect(calls.rename('/p', '/p/sub/p')).rejects.toMatchObject({
      code: 'EINVAL',
      dest: '/p/sub/p',
    });
    await expect(calls.rename('/p/sub', '/p/a.md')).rejects.toMatchObject({ code: 'ENOTDIR' });
    await calls.mkdir('/q/r', { recursive: true });
    await expect(calls.rename('/p/sub', '/q')).rejects.toMatchObject({ code: 'ENOTEMPTY' });
    expect(await calls.readdir('/p/sub', { withFileTypes: true })).toMatchObject([
      { name: 'b.md' },
    ]);
  });

  it('refuses a folder moved into a folder that is not there or is a file, and makes none', async () => {
    const calls = await made();
    await expect(calls.rename('/p/sub', '/missing/b')).rejects.toMatchObject({
      message: "ENOENT: no such file or directory, rename '/p/sub' -> '/missing/b'",
    });
    await expect(calls.rename('/p/sub', '/p/a.md/b')).rejects.toMatchObject({
      code: 'ENOTDIR',
      dest: '/p/a.md/b',
    });
    expect(await calls.readdir('/')).toEqual(['p']);
    expect(await calls.readdir('/p/sub')).toEqual(['b.md']);
  });

  it('refuses to remove the top folder, and keeps all that it holds', async () => {
    const calls = await made();
    for (const top of ['/', '/.', '//']) {
      const refused = { code: 'EBUSY', path: top };
      await expect(calls.rm(top, { recursive: true, force: true })).rejects.toMatchObject(refused);
      await expect(calls.rmdir(top)).rejects.toMatchObject(refused);
    }
    expect(await calls.readdir('/p')).toEqual(['a.md', 'sub']);
  });

  it('refuses to move the top folder, which holds each place it could go to', async () => {
    const calls = await made();
    for (const top of ['/', '/.', '//']) {
      await expect(calls.rename(top, '/p/z')).rejects.toMatchObject({ code: 'EINVAL' });
    }
    expect(await calls.readdir('/p')).toEqual(['a.md', 'sub']);
  });

  it('refuses a folder moved into itself, however its paths are written', async () => {
    const calls = await made();
    for (const [from, to] of [
      ['p/sub', '/p/sub/x'],
      ['/p/sub/', '/p/sub/x'],
      ['/p/./sub', '/p/sub/x'],
      ['/p/sub', 'p/sub/x/'],
    ]) {
      await expect(calls.rename(from!, to!)).rejects.toMatchObject({
        code: 'EINVAL',
        path: '/p/sub',
      });
    }
    expect(await calls.readdir('/p/sub')).toEqual(['b.md']);
  });

  it('does nothing where a rename names one place twice, as node does', async () => {
    const calls = await made();
    await calls.rename('/p/sub', 'p/sub/');
    await calls.rename('/p/a.md', '/p/./a.md');
    expect(await calls.readdir('/p/sub')).toEqual(['b.md']);
    expect(await calls.readFile('/p/a.md', 'utf8')).toBe('a');
    await expect(calls.rename('/p/none', '/p/none')).rejects.toMatchObject({
      message: "ENOENT: no such file or directory, rename '/p/none' -> '/p/none'",
    });
  });

  it('removes what it copied, and leaves the folder, where a move fails in the copy', async () => {
    const calls = await made();
    await calls.writeFile('/p/sub/c.md', 'c');
    await calls.mkdir('/q');
    const copy = vi.spyOn(calls, 'copyFile');
    copy.mockResolvedValueOnce().mockRejectedValueOnce(new Error('The disk is full.'));
    await expect(calls.rename('/p/sub', '/q')).rejects.toThrow('The disk is full.');
    expect(await calls.readdir('/p/sub')).toEqual(['b.md', 'c.md']);
    expect(await calls.readdir('/q')).toEqual([]);
    copy.mockRejectedValueOnce(new Error('The disk is full.'));
    await expect(calls.rename('/p/sub', '/new')).rejects.toThrow('The disk is full.');
    expect(await calls.readdir('/')).toEqual(['p', 'q']);
    copy.mockRestore();
    await calls.rename('/p/sub', '/r');
    expect(await calls.readdir('/r')).toEqual(['b.md', 'c.md']);
  });

  it("gives the copy's own failure, where the removal of what it copied fails too", async () => {
    const { dir } = fsa({ mode: 'readwrite' });
    const calls = new FolderCalls(dir);
    await calls.mkdir('/p/sub', { recursive: true });
    await calls.writeFile('/p/sub/b.md', 'b');
    await calls.mkdir('/q');
    vi.spyOn(calls, 'copyFile').mockRejectedValue(new Error('The disk is full.'));
    vi.spyOn(dir, 'removeEntry').mockRejectedValue(new Error('The folder is locked.'));
    await expect(calls.rename('/p/sub', '/q')).rejects.toThrow('The disk is full.');
    expect(await calls.readdir('/p/sub')).toEqual(['b.md']);
  });

  it('leaves the copy whole and the folder, where a move fails in the removal', async () => {
    const calls = await made();
    vi.spyOn(calls, 'rm').mockRejectedValueOnce(new Error('The folder is locked.'));
    await expect(calls.rename('/p/sub', '/q')).rejects.toThrow('The folder is locked.');
    expect([await calls.readdir('/p/sub'), await calls.readdir('/q')]).toEqual([
      ['b.md'],
      ['b.md'],
    ]);
  });

  it('takes a path however it is written, where a browser refuses a name with no words or only dots', async () => {
    const { dir } = fsa({ mode: 'readwrite' });
    refuseNames(dir);
    const calls = new FolderCalls(dir);
    await calls.mkdir('//p//sub/', { recursive: true });
    await calls.writeFile('//p/a.md', 'a');
    await calls.appendFile('/p//a.md', 'b');
    expect(await calls.readFile('/p/sub/../a.md', 'utf8')).toBe('ab');
    expect([...(await calls.readFile('//p/a.md'))]).toEqual([...new TextEncoder().encode('ab')]);
    expect(await calls.readdir('//p/')).toEqual(['a.md', 'sub']);
    expect(await calls.readdir('/p/.', { withFileTypes: true })).toHaveLength(2);
    expect(await calls.realpath('//p/a.md')).toBe('/p/a.md');
    await calls.access('//p/./a.md');
    await calls.copyFile('//p/a.md', '/p//c.md');
    await calls.rename('//p/c.md', '/p/./d.md');
    const opened = await calls.open('/p//d.md', 'r');
    await opened.close();
    await calls.chmod('//p/d.md', FILE_MODE);
    await calls.unlink('//p/d.md');
    await calls.rm('/p//a.md');
    await calls.rmdir('/p//sub/');
    expect(await calls.readdir('/p')).toEqual([]);
  });

  it("throws any other refusal of the browser's, with its own error as the cause", async () => {
    const { dir } = fsa({ mode: 'readwrite' });
    const calls = new FolderCalls(dir);
    await calls.mkdir('/p');
    const lapsed = new DOMException('The permission lapsed.', 'NotAllowedError');
    vi.spyOn(dir, 'getDirectoryHandle').mockRejectedValue(lapsed);
    const refusal = { message: "stat '/p/a.md': The permission lapsed.", cause: lapsed };
    await expect(calls.stat('/p/a.md')).rejects.toMatchObject({ ...refusal, syscall: 'stat' });
    await expect(calls.mkdir('/p/a.md')).rejects.toMatchObject(refusal);
    vi.spyOn(dir, 'getFileHandle').mockRejectedValue('no');
    await expect(calls.stat('/a.md')).rejects.toMatchObject({
      message: "stat '/a.md': no",
      cause: 'no',
    });
  });

  it('refuses links with node codes, since the folder holds none', async () => {
    const calls = await made();
    await expect(calls.readlink('/p/a.md')).rejects.toMatchObject({
      code: 'EINVAL',
      syscall: 'readlink',
    });
    await expect(calls.readlink('/p/none', { encoding: 'buffer' })).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(calls.symlink('/p/a.md', '/p/l')).rejects.toMatchObject({
      message: "ENOSYS: function not implemented, symlink '/p/a.md' -> '/p/l'",
      code: 'ENOSYS',
    });
  });

  it('passes the other calls through to the edge over memfs', async () => {
    const calls = await made();
    await calls.appendFile('/p/a.md', '!');
    await calls.copyFile('/p/a.md', '/p/c.md', calls.constants.COPYFILE_EXCL);
    await calls.access('/p/c.md');
    await calls.chmod('/p/c.md', 0o600);
    expect(await calls.realpath('/p/c.md')).toBe('/p/c.md');
    const held = await calls.open('/p/c.md', 'r');
    await held.close();
    await calls.unlink('/p/c.md');
    await calls.rm('/p/sub', { recursive: true });
    await calls.mkdir('/p/empty');
    await calls.rmdir('/p/empty');
    expect(await calls.readdir('/p')).toEqual(['a.md']);
    expect(await calls.readFile('/p/a.md', 'utf8')).toBe('a!');
  });
});
