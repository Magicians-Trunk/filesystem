import { describe, expect, it } from 'vite-plus/test';
import { memoryFileSystem } from './memory.ts';

const refusal = (code: string, more: object = {}) => expect.objectContaining({ code, ...more });

/** The names in the tree at `/`, by their paths from it. */
const namesOf = ({ sync }: ReturnType<typeof memoryFileSystem>) =>
  sync
    .readdirSync('/', { withFileTypes: true, recursive: true })
    .map(({ parentPath, name }) => `${parentPath}/${name}`.replace('//', '/'));

/** Each entry as its folder and its name. */
const paths = (listed: { parentPath: string; name: string }[]) =>
  listed.map(({ parentPath, name }) => `${parentPath}:${name}`);

/** Files, a link to a file, a link to a folder, and a link that leads nowhere. */
function made() {
  const files = memoryFileSystem({ '/d/f': 'abc', '/d/sub/x': 'x', '/g': 'gg', '/empty': null });
  files.sync.symlinkSync('/d', '/to-d');
  files.sync.symlinkSync('g', '/to-g');
  files.sync.symlinkSync('gone', '/nowhere');
  return files;
}

describe('a rename in memory', () => {
  it.each(['/d/b', '/d/sub', '/d/f', '/to-d/b'])(
    'refuses to move a folder into itself, to %s, and moves nothing',
    async (to) => {
      const files = made();
      const before = namesOf(files);
      const refused = refusal('EINVAL', {
        message: `EINVAL: invalid argument, rename '/d' -> '${to}'`,
        path: '/d',
        dest: to,
      });
      await expect(files.promises.rename('/d', to)).rejects.toEqual(refused);
      expect(() => files.sync.renameSync('/d', to)).toThrow(refused);
      expect(namesOf(files)).toEqual(before);
    },
  );

  it('changes nothing from a path to itself', async () => {
    const files = made();
    const before = files.sync.lstatSync('/g').ctimeMs;
    const names = namesOf(files);
    for (const path of ['/d', '/g', '/to-d']) {
      await files.promises.rename(path, path);
      files.sync.renameSync(path, path);
    }
    expect(namesOf(files)).toEqual(names);
    expect(files.sync.lstatSync('/g').ctimeMs).toBe(before);
    expect(() => files.sync.renameSync('/none', '/none')).toThrow(refusal('ENOENT'));
  });

  it('moves the time of change of what it moves', () => {
    const { sync } = made();
    const { ctimeMs, mtimeMs } = sync.statSync('/g');
    sync.renameSync('/g', '/h');
    expect(sync.statSync('/h').ctimeMs).toBeGreaterThan(ctimeMs);
    expect(sync.statSync('/h').mtimeMs).toBe(mtimeMs);
  });

  it('is heard by a watch as a rename of the old name and of the new', () => {
    const files = made();
    const heard: [string, string | null][] = [];
    const watcher = files.watch('/', { recursive: true }, (event, file) =>
      heard.push([event, file]),
    );
    files.sync.renameSync('/g', '/d/h');
    watcher.close();
    expect(heard).toEqual([
      ['rename', 'g'],
      ['rename', 'd/h'],
    ]);
  });

  it('moves a link, and not what it leads to', () => {
    const { sync } = made();
    sync.renameSync('/to-g', '/moved');
    expect(sync.readlinkSync('/moved')).toBe('g');
    expect(sync.readFileSync('/g', 'utf8')).toBe('gg');
    sync.renameSync('/moved', '/d/f');
    expect(sync.readlinkSync('/d/f')).toBe('g');
  });

  it('refuses to move the top folder, and to move or link anything over it', () => {
    const files = made();
    const before = namesOf(files);
    expect(() => files.sync.renameSync('/', '/d/top')).toThrow(refusal('EINVAL'));
    expect(() => files.sync.renameSync('/g', '/')).toThrow(refusal('EBUSY'));
    expect(() => files.sync.renameSync('/d', '/d/..')).toThrow(refusal('EBUSY'));
    expect(() => files.sync.symlinkSync('/g', '/')).toThrow(refusal('EEXIST'));
    expect(namesOf(files)).toEqual(before);
  });

  it('takes a folder by a path that ends in a slash', () => {
    const { sync } = made();
    sync.renameSync('/d', '/e/');
    expect(sync.readdirSync('/e')).toEqual(['f', 'sub']);
  });
});

describe('a folder in memory that is not writable', () => {
  it('keeps each name in it, and takes no new one', async () => {
    const files = made();
    files.sync.mkdirSync('/d/none');
    files.sync.chmodSync('/d', 0o555);
    // A removal of the folder in it takes what that folder holds first, as in node.
    const kept = () => namesOf(files).filter((name) => !name.endsWith('/sub/x'));
    const before = kept();
    const calls = {
      unlink: () => files.promises.unlink('/d/f'),
      rm: () => files.promises.rm('/d/f'),
      'rm of a folder': () => files.promises.rm('/d/sub', { recursive: true }),
      rmdir: () => files.promises.rmdir('/d/none'),
      'rename out': () => files.promises.rename('/d/f', '/out'),
      'rename in': () => files.promises.rename('/g', '/d/in'),
      mkdir: () => files.promises.mkdir('/d/new'),
      'mkdir of more': () => files.promises.mkdir('/d/new/more', { recursive: true }),
      symlink: () => files.promises.symlink('f', '/d/new'),
      write: () => files.promises.writeFile('/d/new', ''),
    };
    for (const call of Object.values(calls)) {
      await expect(call()).rejects.toEqual(refusal('EACCES'));
    }
    expect(() => files.sync.unlinkSync('/d/f')).toThrow(
      refusal('EACCES', { message: "EACCES: permission denied, unlink '/d/f'" }),
    );
    expect(kept()).toEqual(before);
  });

  it.each([0o600, 0o200])('refuses a change of its names with the mode %o too', (mode) => {
    const files = made();
    const before = namesOf(files);
    files.sync.chmodSync('/d', mode);
    expect(() => files.sync.unlinkSync('/d/f')).toThrow(refusal('EACCES'));
    expect(() => files.sync.renameSync('/d/f', '/out')).toThrow(refusal('EACCES'));
    expect(() => files.sync.renameSync('/g', '/d/in')).toThrow(refusal('EACCES'));
    files.sync.chmodSync('/d', 0o755);
    expect(namesOf(files)).toEqual(before);
  });

  it('counts only the bits of the owner for the owner', () => {
    const { sync } = made();
    sync.chmodSync('/g', 0o077);
    expect(() => sync.readFileSync('/g')).toThrow(refusal('EACCES'));
    expect(() => sync.writeFileSync('/g', 'x')).toThrow(refusal('EACCES'));
    sync.chmodSync('/d', 0o600);
    expect(() => sync.readFileSync('/d/f')).toThrow(refusal('EACCES'));
  });
});

describe('an open file in memory', () => {
  it('refuses a write that was opened to read, and a read that was opened to write', async () => {
    const { promises, sync } = made();
    const read = await promises.open('/g', 'r');
    await expect(read.writeFile('new')).rejects.toEqual(
      refusal('EBADF', { message: 'EBADF: bad file descriptor, write', syscall: 'write' }),
    );
    await read.writeFile('');
    expect(sync.readFileSync('/g', 'utf8')).toBe('gg');
    const written = await promises.open('/g', 'w');
    await expect(written.read(new Uint8Array(1), 0, 1, 0)).rejects.toEqual(
      refusal('EBADF', { syscall: 'read' }),
    );
    const folder = await promises.open('/d', 'r');
    await expect(folder.read(new Uint8Array(1), 0, 1, 0)).rejects.toEqual(refusal('EISDIR'));
  });

  it('refuses each call once it is closed, but for another close', async () => {
    const { promises, sync } = made();
    const file = await promises.open('/g', 'w');
    await file.close();
    await file.close();
    for (const call of [
      () => file.writeFile('new'),
      () => file.writeFile(''),
      () => file.read(new Uint8Array(1), 0, 1, 0),
      () => file.sync(),
    ]) {
      await expect(call()).rejects.toEqual(refusal('EBADF', { message: 'file closed' }));
    }
    expect(sync.readFileSync('/g', 'utf8')).toBe('');
  });
});

describe('a link in memory', () => {
  it('has the size in bytes of where it leads, and lets anyone follow it', () => {
    const { sync } = made();
    sync.symlinkSync('café', '/l');
    expect(sync.lstatSync('/l')).toMatchObject({ size: 5, mode: 0o120777 });
  });

  it('goes by rm, and what it leads to stays', async () => {
    const { promises, sync } = made();
    await promises.rm('/to-g');
    sync.rmSync('/to-d', { recursive: true });
    sync.rmSync('/nowhere');
    expect(sync.readdirSync('/')).toEqual(['d', 'empty', 'g']);
    expect(sync.readFileSync('/d/f', 'utf8')).toBe('abc');
  });
});

describe('a removal in memory', () => {
  it('refuses a folder by unlink and by rm, and what is not there without force', async () => {
    const { promises, sync } = made();
    expect(() => sync.unlinkSync('/d')).toThrow(refusal('EISDIR'));
    await expect(promises.rm('/d')).rejects.toEqual(refusal('ERR_FS_EISDIR'));
    expect(() => sync.rmSync('/none')).toThrow(refusal('ENOENT', { syscall: 'lstat' }));
    sync.rmSync('/none/deeper', { force: true });
    expect(() => sync.rmSync('/g/x', { force: true })).toThrow(refusal('ENOTDIR'));
    expect(sync.readdirSync('/d')).toEqual(['f', 'sub']);
  });
});

describe('the top folder in memory', () => {
  it.each(['/', '/.', '//', '/d/..'])(
    'refuses to go, by the path %s, and keeps its files',
    async (top) => {
      const files = made();
      const before = namesOf(files);
      const recursive = { recursive: true, force: true };
      await expect(files.promises.rm(top, recursive)).rejects.toEqual(refusal('EBUSY'));
      expect(() => files.sync.rmSync(top, recursive)).toThrow(refusal('EBUSY', { path: top }));
      expect(() => files.sync.rmdirSync(top)).toThrow(refusal('EBUSY'));
      await expect(files.promises.rmdir(top)).rejects.toEqual(refusal('EBUSY'));
      expect(namesOf(files)).toEqual(before);
    },
  );

  it('stays when a link to it goes', () => {
    const files = memoryFileSystem({ '/d/f': 'abc' });
    files.sync.symlinkSync('/', '/d/top');
    files.sync.rmSync('/d/top', { recursive: true });
    expect(namesOf(files)).toEqual(['/d', '/d/f']);
  });
});

describe('a mkdir in memory', () => {
  it.each([
    ['a/b/c', 'a'],
    ['./a/b', './a'],
    ['d/new/deeper/', 'd/new'],
    ['/d/new/deeper', '/d/new'],
  ])('gives the first folder of %s as the call named it', (path, first) => {
    expect(made().sync.mkdirSync(path, { recursive: true })).toBe(first);
  });

  it('gives the first folder that a recursive one makes, through a link too', () => {
    const { sync } = made();
    expect(sync.mkdirSync('/to-d/new/deeper', { recursive: true })).toBe('/to-d/new');
    expect(sync.mkdirSync('/to-d/new/deeper', { recursive: true })).toBeUndefined();
    expect(sync.readdirSync('/d/new')).toEqual(['deeper']);
  });

  it('refuses a file or a link to nowhere in the way, and names the whole path', () => {
    const { sync } = made();
    const recursive = { recursive: true };
    expect(() => sync.mkdirSync('/g', recursive)).toThrow(refusal('EEXIST', { path: '/g' }));
    expect(() => sync.mkdirSync('/g/a/b', recursive)).toThrow(
      refusal('ENOTDIR', { message: "ENOTDIR: not a directory, mkdir '/g/a/b'" }),
    );
    expect(() => sync.mkdirSync('/nowhere', recursive)).toThrow(refusal('ENOENT'));
    expect(() => sync.mkdirSync('/nowhere')).toThrow(refusal('EEXIST'));
    expect(() => sync.mkdirSync('/g/a')).toThrow(refusal('ENOTDIR', { path: '/g/a' }));
    expect(() => sync.mkdirSync('/none/a')).toThrow(refusal('ENOENT', { path: '/none/a' }));
    expect(sync.readlinkSync('/nowhere')).toBe('gone');
    sync.symlinkSync('/loop', '/loop');
    expect(() => sync.mkdirSync('/loop/a', recursive)).toThrow(refusal('ELOOP'));
  });
});

describe('what stat and readdir give in memory', () => {
  it('has the usual mask off the mode of what is made', () => {
    const { sync } = made();
    sync.writeFileSync('/all', '', { mode: 0o777 });
    expect(['/g', '/d', '/all'].map((path) => sync.statSync(path).mode)).toEqual([
      0o100644, 0o40755, 0o100755,
    ]);
  });

  it('gives each change its own later time, and leaves the time of last write to a write', () => {
    const { sync } = made();
    const written = sync.statSync('/g').mtimeMs;
    const times = [0o600, 0o644, 0o600].map((mode) => {
      sync.chmodSync('/g', mode);
      return sync.statSync('/g').ctimeMs;
    });
    expect(times).toEqual([...new Set(times)].toSorted((a, b) => a - b));
    expect(sync.statSync('/g').mtimeMs).toBe(written);
  });

  it('keeps a backslash in a name, which is no sign between folders', async () => {
    const { promises, sync } = memoryFileSystem({ '/d': null });
    sync.mkdirSync('/d/x\\y');
    sync.writeFileSync('/d/x\\y/f', '');
    sync.writeFileSync('/d/p\\q', '');
    const asked = { withFileTypes: true, recursive: true } as const;
    const listed = ['/:d', '/d:p\\q', '/d:x\\y', '/d/x\\y:f'];
    expect(paths(sync.readdirSync('/', asked))).toEqual(listed);
    expect(paths(await promises.readdir('/', asked))).toEqual(listed);
  });

  it('lists in the order of node: by levels at once, and the last folder first by promise', async () => {
    const { promises, sync } = memoryFileSystem({ '/a/q/r': '', '/a/z': '', '/b/x': '', '/c': '' });
    sync.symlinkSync('/b', '/l');
    const asked = { withFileTypes: true, recursive: true } as const;
    expect(paths(sync.readdirSync('/', asked))).toEqual([
      '/:a',
      '/:b',
      '/:c',
      '/:l',
      '/a:q',
      '/a:z',
      '/b:x',
      '/l:x',
      '/a/q:r',
    ]);
    expect(paths(await promises.readdir('/', asked))).toEqual([
      '/:a',
      '/:b',
      '/:c',
      '/:l',
      '/b:x',
      '/a:q',
      '/a:z',
      '/a/q:r',
    ]);
  });
});
