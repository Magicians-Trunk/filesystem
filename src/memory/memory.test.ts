import { add, init, statusMatrix } from 'isomorphic-git';
import { describe, expect, it } from 'vite-plus/test';
import { memfs } from 'memfs';
import { fileSystemOf, memoryFileSystem } from './memory.ts';
import type { MemorySyncCalls } from './memory-sync-calls.ts';

describe('the memory file system', () => {
  it('holds the files it is made with, in both forms, for git too', async () => {
    const files = memoryFileSystem({ '/work/p/a.md': 'a', '/work/empty': null });
    expect(files.sync.readdirSync('/work')).toEqual(['empty', 'p']);
    files.sync.writeFileSync('/work/p/b.md', 'b');
    expect(await files.promises.readFile('/work/p/b.md', 'utf8')).toBe('b');
    const git = { fs: files, dir: '/work/p' };
    await init(git);
    await add({ ...git, filepath: 'a.md' });
    expect(await statusMatrix(git)).toEqual([
      ['a.md', 0, 2, 2],
      ['b.md', 0, 2, 0],
    ]);
  });

  it('starts empty, and each is its own', () => {
    const one = memoryFileSystem();
    one.sync.writeFileSync('/a.md', 'a');
    expect(memoryFileSystem().sync.readdirSync('/')).toEqual([]);
  });
});

/** Four bytes, from the middle of six. */
const bytes = () => new TextEncoder().encode('-held-').subarray(1, 5);

describe('bytes that a file in memory holds with no copy', () => {
  it('are those of each other call too, in both forms, and leave the times and the mode as they are', async () => {
    const files = memoryFileSystem({ '/work/a.md': 'a longer text' });
    files.sync.chmodSync('/work/a.md', 0o600);
    const { size: _size, ...was } = files.sync.statSync('/work/a.md');
    const given = bytes();
    files.sync.holdBytesSync('/work/a.md', given);
    expect(files.sync.readFileSync('/work/a.md', 'utf8')).toBe('held');
    expect(await files.promises.readFile('/work/a.md', 'utf8')).toBe('held');
    const { size, ...now } = files.sync.statSync('/work/a.md');
    expect(size).toBe(4);
    expect(JSON.stringify(now)).toBe(JSON.stringify(was));
    const held = files.sync.heldBytesSync('/work/a.md');
    expect(held).toEqual(given);
    expect(held.buffer).toBe(given.buffer);
  });

  it('gives those of a file that another call wrote', () => {
    const files = memoryFileSystem();
    files.sync.writeFileSync('/a.md', 'text');
    expect(files.sync.heldBytesSync('/a.md')).toEqual(new TextEncoder().encode('text'));
  });

  it.each<[string, (sync: MemorySyncCalls) => void, string]>([
    ['a write', (sync) => sync.writeFileSync('/a.md', 'new'), 'new'],
    ['text added', (sync) => sync.appendFileSync('/a.md', '!'), 'held!'],
  ])('stay as they were at %s, which changes the file alone', (_, change, text) => {
    const files = memoryFileSystem({ '/a.md': '' });
    const given = bytes();
    files.sync.holdBytesSync('/a.md', given);
    change(files.sync);
    expect(files.sync.readFileSync('/a.md', 'utf8')).toBe(text);
    expect(new TextDecoder().decode(given.buffer)).toBe('-held-');
  });

  it('refuse a path where no file is', () => {
    const { sync } = memoryFileSystem({ '/work': null });
    expect(() => sync.holdBytesSync('/gone.md', bytes())).toThrow(/^ENOENT: .*'\/gone\.md'/);
    expect(() => sync.heldBytesSync('/gone.md')).toThrow(/^ENOENT: .*'\/gone\.md'/);
    expect(() => sync.holdBytesSync('/work', bytes())).toThrow(/^EISDIR/);
    expect(() => sync.heldBytesSync('/work')).toThrow(/^EISDIR/);
  });
});

describe("the memory file system's watch", () => {
  it('hears each change in a folder and below it, by its path from the folder', () => {
    const files = memoryFileSystem({ '/work/p/a.md': 'a', '/work/p/sub': null });
    const heard: [string, string | null][] = [];
    const watcher = files.watch('/work/p', { recursive: true }, (event, file) =>
      heard.push([event, file]),
    );
    files.sync.writeFileSync('/work/p/a.md', 'changed');
    files.sync.writeFileSync('/work/p/sub/b.md', 'new');
    watcher.close();
    files.sync.writeFileSync('/work/p/a.md', 'after the close');
    // A write over a file changes it twice, as it empties it and then fills it. Nothing comes
    // after the close.
    expect(heard).toEqual([
      ['change', 'a.md'],
      ['change', 'a.md'],
      ['rename', 'sub/b.md'],
      ['change', 'sub/b.md'],
    ]);
  });
});

describe('a memfs file system in the layer', () => {
  it("gives the files that memfs holds, in the layer's forms", async () => {
    const { fs } = memfs({ '/work/a.md': 'a' });
    const files = fileSystemOf(fs);
    files.sync.writeFileSync('/work/b.md', 'b');
    expect(await files.promises.readFile('/work/a.md', 'utf8')).toBe('a');
    expect(fs.readFileSync('/work/b.md', 'utf8')).toBe('b');
  });
});
