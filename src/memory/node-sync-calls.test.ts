import { describe, expect, it } from 'vite-plus/test';
import { createFsFromVolume } from 'memfs';
import { MemoryVolume } from './memory-volume.ts';
import { NodeSyncCalls } from './node-sync-calls.ts';

/** A disk in memory with a project's folder, a file and a link to the folder. */
function made() {
  const volume = new MemoryVolume();
  const tree = { '/work/p/a.md': 'a', '/work/p/sub/b.md': 'b', '/work/empty': null };
  volume.fromNestedJSON(tree, '/');
  const fs = createFsFromVolume(volume);
  fs.symlinkSync('/work/p', '/work/link');
  return { fs, calls: new NodeSyncCalls(fs) };
}

describe("memfs's sync calls as the layer's sync form", () => {
  it('gives names, and entries with their folder, as text', () => {
    const { calls } = made();
    expect(calls.readdirSync('/work/p')).toEqual(['a.md', 'sub']);
    const entries = calls.readdirSync('/work/p', { withFileTypes: true, recursive: true });
    expect(entries.map((entry) => [entry.parentPath, entry.name, entry.isDirectory()])).toEqual([
      ['/work/p', 'a.md', false],
      ['/work/p', 'sub', true],
      ['/work/p/sub', 'b.md', false],
    ]);
  });

  it('reads bytes, or text, and what a link leads to', () => {
    const { calls } = made();
    expect(calls.readFileSync('/work/p/a.md')).toEqual(Buffer.from('a'));
    expect(calls.readFileSync('/work/p/a.md', 'utf8')).toBe('a');
    expect(calls.realpathSync('/work/link/sub')).toBe('/work/p/sub');
    expect(calls.readlinkSync('/work/link')).toBe('/work/p');
  });

  it("gives a file's stats, and a link's own", () => {
    const { calls } = made();
    expect(calls.statSync('/work/p/a.md').size).toBe(1);
    expect(calls.statSync('/work/link').isDirectory()).toBe(true);
    expect(calls.lstatSync('/work/link').isSymbolicLink()).toBe(true);
  });

  it('makes folders, and gives the first it made, as node does', () => {
    const { calls } = made();
    expect(calls.mkdirSync('/work/p/new/deeper', { recursive: true })).toBe('/work/p/new');
    expect(calls.mkdirSync('/work/p/new', { recursive: true })).toBeUndefined();
    expect(calls.mkdirSync('/work/one')).toBeUndefined();
    expect(() => calls.mkdirSync('/work/one')).toThrow(expect.objectContaining({ code: 'EEXIST' }));
    expect(() => calls.mkdirSync('/work/p/a.md', { recursive: true })).toThrow(
      expect.objectContaining({ code: 'EEXIST', syscall: 'mkdir', path: '/work/p/a.md' }),
    );
  });

  it('renames into the real place of a folder reached through a link', () => {
    const { fs, calls } = made();
    calls.renameSync('/work/p/a.md', '/work/link/c.md');
    expect(fs.readFileSync('/work/p/c.md', 'utf8')).toBe('a');
    expect(() => calls.renameSync('/work/p/c.md', '/work/nowhere/c.md')).toThrow(
      expect.objectContaining({ code: 'ENOENT' }),
    );
  });

  it('refuses a rename over something of the other kind, or over a folder that holds something', () => {
    const { fs, calls } = made();
    expect(() => calls.renameSync('/work/p/a.md', '/work/p/sub')).toThrow(
      expect.objectContaining({
        message: "EISDIR: illegal operation on a directory, rename '/work/p/a.md' -> '/work/p/sub'",
        dest: '/work/p/sub',
      }),
    );
    expect(() => calls.renameSync('/work/p/sub', '/work/p/a.md')).toThrow(
      expect.objectContaining({ code: 'ENOTDIR' }),
    );
    expect(() => calls.renameSync('/work/empty', '/work/p')).toThrow(
      expect.objectContaining({ code: 'ENOTEMPTY' }),
    );
    calls.renameSync('/work/p/sub', '/work/empty');
    expect(fs.readFileSync('/work/empty/b.md', 'utf8')).toBe('b');
  });

  it('takes each form of a call that isomorphic-git makes', () => {
    const { calls } = made();
    expect(calls.readFileSync('/work/p/a.md', { encoding: 'utf8' })).toBe('a');
    expect(calls.readFileSync('/work/p/a.md', {})).toEqual(Buffer.from('a'));
    calls.writeFileSync('/work/p/c.md', 'c', 'utf8');
    expect(calls.readFileSync('/work/p/c.md', 'utf8')).toBe('c');
    expect(calls.readlinkSync('/work/link', { encoding: 'buffer' })).toEqual(
      Buffer.from('/work/p'),
    );
    calls.rmSync('/work/p/sub', { recursive: true });
    expect(calls.readdirSync('/work/p')).toEqual(['a.md', 'c.md']);
  });

  it('passes the other calls through to memfs', () => {
    const { fs, calls } = made();
    calls.writeFileSync('/work/p/w.md', 'w', { mode: 0o755 });
    calls.appendFileSync('/work/p/w.md', '!');
    calls.copyFileSync('/work/p/w.md', '/work/p/x.md');
    calls.accessSync('/work/p/x.md');
    calls.chmodSync('/work/p/x.md', 0o600);
    calls.symlinkSync('/work/p/x.md', '/work/p/y.md');
    calls.unlinkSync('/work/p/y.md');
    calls.rmSync('/work/p/x.md');
    calls.rmSync('/work/p/x.md', { force: true });
    calls.rmdirSync('/work/empty');
    expect(fs.readFileSync('/work/p/w.md', 'utf8')).toBe('w!');
    expect(fs.statSync('/work/p/w.md').mode & 0o777).toBe(0o755);
    expect(fs.existsSync('/work/p/x.md') || fs.existsSync('/work/empty')).toBe(false);
  });
});
