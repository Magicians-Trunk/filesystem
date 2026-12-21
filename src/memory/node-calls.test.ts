import { add, init, statusMatrix } from 'isomorphic-git';
import { describe, expect, it } from 'vite-plus/test';
import { createFsFromVolume } from 'memfs';
import { MemoryVolume } from './memory-volume.ts';
import { NodeCalls } from './node-calls.ts';

/** A disk in memory with a project's folder, a file and a link to the folder. */
function made() {
  const volume = new MemoryVolume();
  const tree = { '/work/p/a.md': 'a', '/work/p/sub/b.md': 'b', '/work/empty': null };
  volume.fromNestedJSON(tree, '/');
  const fs = createFsFromVolume(volume);
  fs.symlinkSync('/work/p', '/work/link');
  return { fs, calls: new NodeCalls(fs.promises) };
}

describe("memfs's promise calls as the layer's promise form", () => {
  it('gives names, and entries with their folder, as text', async () => {
    const { calls } = made();
    expect(await calls.readdir('/work/p')).toEqual(['a.md', 'sub']);
    const entries = await calls.readdir('/work/p', { withFileTypes: true, recursive: true });
    expect(entries.map((entry) => [entry.parentPath, entry.name, entry.isFile()])).toEqual([
      ['/work/p', 'a.md', true],
      ['/work/p', 'sub', false],
      ['/work/p/sub', 'b.md', true],
    ]);
    expect(entries.find(({ name }) => name === 'sub')!.isDirectory()).toBe(true);
  });

  it('reads bytes, or text, and what a link leads to', async () => {
    const { calls } = made();
    expect(await calls.readFile('/work/p/a.md')).toEqual(Buffer.from('a'));
    expect(await calls.readFile('/work/p/a.md', 'utf8')).toBe('a');
    expect(await calls.realpath('/work/link/sub')).toBe('/work/p/sub');
    expect(await calls.readlink('/work/link')).toBe('/work/p');
  });

  it("gives a file's stats as numbers, and a link's own", async () => {
    const { calls } = made();
    const stats = await calls.stat('/work/link');
    expect([stats.isDirectory(), stats.isFile()]).toEqual([true, false]);
    const file = await calls.stat('/work/p/a.md');
    expect(file.size).toBe(1);
    const numbers = [file.mtimeMs, file.birthtimeMs, file.ctimeMs, file.ino, file.dev, file.uid];
    expect([...numbers, file.gid, file.mode].map((each) => typeof each)).toEqual(
      Array.from({ length: 8 }, () => 'number'),
    );
    expect(file.isSymbolicLink()).toBe(false);
    const link = await calls.lstat('/work/link');
    expect([link.isDirectory(), link.isSymbolicLink()]).toEqual([false, true]);
  });

  it('makes folders, and gives the first it made, as node does', async () => {
    const { calls } = made();
    expect(await calls.mkdir('/work/p/new/deeper/deepest', { recursive: true })).toBe(
      '/work/p/new',
    );
    expect(await calls.mkdir('/work/p/new', { recursive: true })).toBeUndefined();
    expect(await calls.mkdir('/work/link/through', { recursive: true })).toBe('/work/link/through');
    expect(await calls.mkdir('/work/one')).toBeUndefined();
    await expect(calls.mkdir('/work/one')).rejects.toMatchObject({ code: 'EEXIST' });
  });

  it('refuses to make a folder where a file stands, as node does', async () => {
    const { calls } = made();
    await expect(calls.mkdir('/work/p/a.md', { recursive: true })).rejects.toMatchObject({
      code: 'EEXIST',
      syscall: 'mkdir',
      path: '/work/p/a.md',
    });
  });

  it('renames into the real place of a folder reached through a link', async () => {
    const { fs, calls } = made();
    await calls.rename('/work/p/a.md', '/work/link/c.md');
    expect(fs.readFileSync('/work/p/c.md', 'utf8')).toBe('a');
    await expect(calls.rename('/work/p/c.md', '/work/nowhere/c.md')).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(fs.existsSync('/work/p/c.md')).toBe(true);
  });

  it('refuses a rename over something of the other kind, or over a folder that holds something', async () => {
    const { fs, calls } = made();
    await expect(calls.rename('/work/p/a.md', '/work/p/sub')).rejects.toMatchObject({
      message: "EISDIR: illegal operation on a directory, rename '/work/p/a.md' -> '/work/p/sub'",
      code: 'EISDIR',
      syscall: 'rename',
      path: '/work/p/a.md',
      dest: '/work/p/sub',
    });
    await expect(calls.rename('/work/p/sub', '/work/p/a.md')).rejects.toMatchObject({
      code: 'ENOTDIR',
    });
    await expect(calls.rename('/work/empty', '/work/p')).rejects.toMatchObject({
      code: 'ENOTEMPTY',
    });
    expect(fs.readFileSync('/work/p/sub/b.md', 'utf8')).toBe('b');
    await calls.rename('/work/p/sub', '/work/empty');
    expect(fs.readFileSync('/work/empty/b.md', 'utf8')).toBe('b');
  });

  it('holds a file open, writes, reads, syncs and closes it', async () => {
    const { fs, calls } = made();
    const written = await calls.open('/work/p/new.md', 'w');
    await written.writeFile('held');
    await written.sync();
    await written.close();
    const held = await calls.open('/work/p/new.md', 'r');
    const piece = new Uint8Array(4);
    expect((await held.read(piece, 0, 4, 0)).bytesRead).toBe(4);
    await held.close();
    expect(new TextDecoder().decode(piece)).toBe('held');
    expect(fs.readFileSync('/work/p/new.md', 'utf8')).toBe('held');
  });

  it('passes the other calls through to memfs', async () => {
    const { fs, calls } = made();
    await calls.writeFile('/work/p/w.md', 'w');
    await calls.appendFile('/work/p/w.md', '!');
    await calls.copyFile('/work/p/w.md', '/work/p/x.md', calls.constants.COPYFILE_EXCL);
    await expect(
      calls.copyFile('/work/p/w.md', '/work/p/x.md', calls.constants.COPYFILE_EXCL),
    ).rejects.toMatchObject({ code: 'EEXIST' });
    await calls.access('/work/p/x.md');
    await calls.chmod('/work/p/x.md', 0o600);
    await calls.symlink('/work/p/x.md', '/work/p/y.md');
    await calls.unlink('/work/p/y.md');
    await calls.rm('/work/p/x.md');
    await calls.rm('/work/p/x.md', { force: true });
    await calls.rmdir('/work/empty');
    expect(fs.readFileSync('/work/p/w.md', 'utf8')).toBe('w!');
    expect(fs.existsSync('/work/p/x.md') || fs.existsSync('/work/empty')).toBe(false);
  });

  it('writes a file with the mode it is given', async () => {
    const { calls } = made();
    await calls.writeFile('/work/p/run.sh', 'echo', { mode: 0o755 });
    expect((await calls.stat('/work/p/run.sh')).mode & 0o777).toBe(0o755);
  });

  it('takes each form of a call that isomorphic-git makes', async () => {
    const { calls } = made();
    expect(await calls.readFile('/work/p/a.md', { encoding: 'utf8' })).toBe('a');
    expect(await calls.readFile('/work/p/a.md', {})).toEqual(Buffer.from('a'));
    await calls.writeFile('/work/p/c.md', 'c', 'utf8');
    await calls.writeFile('/work/p/d.md', 'd', { encoding: 'utf8', mode: 0o644 });
    expect(await calls.readFile('/work/p/c.md', 'utf8')).toBe('c');
    expect(await calls.readlink('/work/link', { encoding: 'buffer' })).toEqual(
      Buffer.from('/work/p'),
    );
    await calls.rm('/work/p/sub', { recursive: true });
    expect(await calls.readdir('/work/p')).toEqual(['a.md', 'c.md', 'd.md']);
  });

  it("is a file system isomorphic-git adds to and reads a project's status through", async () => {
    const { calls } = made();
    const git = { fs: { promises: calls }, dir: '/work/p' };
    await init(git);
    await add({ ...git, filepath: 'a.md' });
    expect(await statusMatrix(git)).toEqual([
      ['a.md', 0, 2, 2],
      ['sub/b.md', 0, 2, 0],
    ]);
  });
});
