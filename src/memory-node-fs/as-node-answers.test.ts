import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vite-plus/test';
import { memoryFileSystem } from '../memory/memory.ts';
import { memoryNodeFs } from './memory-node-fs.ts';

const refusal = (code: string, more: object = {}) => expect.objectContaining({ code, ...more });

/** A file, a folder, a link to that folder, one that leads nowhere, and one that leads to itself. */
function linked() {
  const disk = memoryNodeFs({ '/d/f': 'one' });
  disk.fs.symlinkSync('d', '/l');
  disk.fs.symlinkSync('gone', '/nowhere');
  disk.fs.symlinkSync('loop', '/loop');
  return disk;
}

/** Closes a stream as node's `close` with a callback does, which memfs types without one. */
const closing = (stream: object) =>
  new Promise<void>((done) => {
    Reflect.apply(Reflect.get(stream, 'close'), stream, [done]);
  });

describe('a write that makes a read-only file in memory', () => {
  it('writes the file, whose mode then counts for the next open', async () => {
    const { fs, promises } = memoryNodeFs();
    fs.writeFileSync('/a', 'one', { mode: 0o444 });
    await promises.writeFile('/b', 'two', { mode: 0o400 });
    expect([fs.readFileSync('/a', 'utf8'), fs.readFileSync('/b', 'utf8')]).toEqual(['one', 'two']);
    expect(fs.statSync('/a').mode).toBe(0o100444);
    expect(() => fs.writeFileSync('/a', 'more')).toThrow(refusal('EACCES', { syscall: 'open' }));
    expect(fs.readFileSync('/a', 'utf8')).toBe('one');
  });

  it('reads and writes through the open that made it, whatever its mode', async () => {
    const { fs, promises } = memoryNodeFs();
    const file = await promises.open('/f', 'w+', 0o000);
    await file.writeFile('one');
    expect((await file.read(Buffer.alloc(3), 0, 3, 0)).bytesRead).toBe(3);
    await file.close();
    expect(() => fs.openSync('/f', 'r')).toThrow(refusal('EACCES'));
  });

  it('goes through both forms of the layer too', async () => {
    const { promises, sync } = memoryFileSystem();
    sync.writeFileSync('/a', 'one', { mode: 0o444 });
    await promises.writeFile('/b', 'two', { mode: 0o444 });
    await promises.copyFile('/b', '/c');
    expect(['/a', '/b', '/c'].map((path) => sync.readFileSync(path, 'utf8'))).toEqual([
      'one',
      'two',
      'two',
    ]);
    await expect(promises.writeFile('/c', 'more')).rejects.toEqual(refusal('EACCES'));
  });
});

describe('mkdtemp in memory', () => {
  it('makes a folder that only its owner may use, in each form', async () => {
    const { fs, promises } = memoryNodeFs();
    const back = promisify((prefix: string, done: (error?: Error | null, path?: string) => void) =>
      fs.mkdtemp(prefix, done),
    );
    for (const made of [fs.mkdtempSync('/t-'), await promises.mkdtemp('/t-'), await back('/t-')]) {
      expect(fs.statSync(String(made)).mode).toBe(0o40700);
    }
  });

  it('gives its path in the encoding asked for', async () => {
    const { fs, promises } = memoryNodeFs();
    const encoding = 'buffer';
    for (const made of [
      fs.mkdtempSync('/t-', { encoding }),
      await promises.mkdtemp('/t-', { encoding }),
    ]) {
      expect(made).toBeInstanceOf(Buffer);
      expect(fs.existsSync(made)).toBe(true);
    }
  });

  it('refuses by its own name, and refuses a prefix that is no text as before', async () => {
    const { fs, promises } = memoryNodeFs();
    const refused = refusal('ENOENT', {
      syscall: 'mkdtemp',
      message: "ENOENT: no such file or directory, mkdtemp '/none/t-XXXXXX'",
    });
    expect(() => fs.mkdtempSync('/none/t-')).toThrow(refused);
    await expect(promises.mkdtemp('/none/t-')).rejects.toEqual(refused);
    expect(() => fs.mkdtempSync('')).toThrow(TypeError);
  });
});

describe('the flags of a synchronous append in memory', () => {
  it.each(['as', 'sa'])('%s adds to the end, and reads nothing', (flags) => {
    const { fs } = memoryNodeFs({ '/f': 'one' });
    const file = fs.openSync('/f', flags);
    fs.writeSync(file, 'two');
    expect(() => fs.readFileSync(file)).toThrow(refusal('EBADF'));
    expect(fs.readFileSync('/f', 'utf8')).toBe('onetwo');
  });

  it.each(['as+', 'sa+'])('%s adds to the end, and reads', async (flags) => {
    const { fs, promises } = memoryNodeFs();
    const file = await promises.open('/new', flags);
    await file.writeFile('one');
    const bytes = Buffer.alloc(3);
    await file.read(bytes, 0, bytes.length, 0);
    expect(bytes.toString()).toBe('one');
    fs.writeFileSync('/new', 'two', { flag: flags });
    expect(fs.readFileSync('/new', 'utf8')).toBe('onetwo');
  });
});

describe('a realpath in memory', () => {
  it.each([
    ['/l/none/x', 'ENOENT', 'lstat', '/d/none'],
    ['/d/f/x', 'ENOTDIR', 'lstat', '/d/f/x'],
    ['/nowhere', 'ENOENT', 'stat', '/nowhere'],
    ['/loop/x', 'ELOOP', 'stat', '/loop'],
  ])('refuses %s with %s of %s, which names %s', async (path, code, syscall, named) => {
    const { fs } = linked();
    const refused = refusal(code, { syscall, path: named });
    expect(() => fs.realpathSync(path)).toThrow(refused);
    await expect(promisify(fs.realpath)(path)).rejects.toEqual(refused);
  });

  it("names itself in the refusal of the system's own and of the promise form", async () => {
    const { fs, promises } = linked();
    const refused = refusal('ENOENT', { syscall: 'realpath', path: '/l/none' });
    expect(() => fs.realpathSync.native('/l/none')).toThrow(refused);
    await expect(promisify(fs.realpath.native)('/l/none')).rejects.toEqual(refused);
    await expect(promises.realpath('/l/none')).rejects.toEqual(refused);
  });

  it('gives the path that links lead to, in the encoding asked for', async () => {
    const { fs, promises } = linked();
    const encoding = 'buffer';
    expect([fs.realpathSync('/l/f'), fs.realpathSync('/')]).toEqual(['/d/f', '/']);
    expect(await promises.realpath('/l/f')).toBe('/d/f');
    expect(await promises.realpath('/l/f', { encoding })).toEqual(Buffer.from('/d/f'));
    expect(await promisify(fs.realpath)('/l/f')).toBe('/d/f');
    const bytes = new Promise((done) => {
      fs.realpath('/l/f', { encoding }, (_error, path) => done(path));
    });
    expect(await bytes).toEqual(Buffer.from('/d/f'));
  });
});

describe('a write stream of a path in memory', () => {
  it('writes the file from the start or from a place in it, and closes it', async () => {
    const { fs } = memoryNodeFs();
    const stream = fs.createWriteStream('/f', 'utf8');
    await pipeline(Readable.from([Buffer.from('one '), Buffer.from('two')]), stream);
    expect(fs.readFileSync('/f', 'utf8')).toBe('one two');
    expect(stream).toMatchObject({ closed: true, pending: false, bytesWritten: 7 });
    await finished(fs.createWriteStream('/f', { flags: 'r+', start: 4 }).end('TWO'));
    expect(fs.readFileSync('/f', 'utf8')).toBe('one TWO');
  });

  it('gives the error of an open that fails, and then closes', async () => {
    const { fs } = memoryNodeFs();
    const stream = fs.createWriteStream('/none/f');
    const closed = new Promise<void>((done) => {
      stream.once('close', done);
    });
    await expect(finished(stream.end('lost'))).rejects.toEqual(
      refusal('ENOENT', { syscall: 'open', path: '/none/f' }),
    );
    await closed;
  });

  it('gives the error of a write that fails, alone and after others that wait with it', async () => {
    const { fs } = memoryNodeFs({ '/f': 'kept' });
    await expect(
      pipeline(
        Readable.from([Buffer.from('lost')]),
        fs.createWriteStream('/f', { fd: fs.openSync('/f', 'r') }),
      ),
    ).rejects.toEqual(refusal('EBADF', { syscall: 'write' }));
    expect(fs.readFileSync('/f', 'utf8')).toBe('kept');
    const stream = fs.createWriteStream('/g');
    const failed = finished(stream);
    stream.once('open', (fd: number) => stream.write('one', () => fs.closeSync(fd)));
    stream.once('open', () => stream.write('two'));
    await expect(failed).rejects.toEqual(refusal('EBADF', { syscall: 'write' }));
    expect(fs.readFileSync('/g', 'utf8')).toBe('one');
  });

  it('gives the error of the close of its file', async () => {
    const { fs } = memoryNodeFs();
    const stream = fs.createWriteStream('/f');
    stream.once('open', (fd: number) => {
      fs.closeSync(fd);
      stream.end();
    });
    await expect(finished(stream)).rejects.toEqual(refusal('EBADF', { syscall: 'close' }));
  });

  it('leaves the file open with autoClose false, until a close', async () => {
    const { fs } = memoryNodeFs();
    const fd = fs.openSync('/f', 'w');
    const stream = fs.createWriteStream('/f', { fd, autoClose: false });
    stream.write('one');
    fs.writeSync(fd, '');
    await closing(stream);
    expect(fs.readFileSync('/f', 'utf8')).toBe('one');
    expect(() => fs.writeSync(fd, 'more')).toThrow(refusal('EBADF'));
    await closing(stream);
    fs.createWriteStream('/g').close();
  });
});
