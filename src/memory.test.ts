import { add, init, statusMatrix } from 'isomorphic-git';
import { describe, expect, it } from 'vite-plus/test';
import { memfs } from 'memfs';
import { fileSystemOf, memoryFileSystem } from './memory.ts';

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
