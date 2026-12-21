import { constants } from 'node:fs';
import { Readable } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import { describe, expect, it } from 'vite-plus/test';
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

  it('gives the error of a write that fails after others that wait with it', async () => {
    const { fs, promises } = memoryNodeModules();
    const file = await promises.open('/f', 'w');
    const stream = file.createWriteStream();
    const failed = finished(stream);
    stream.write('one', () => fs.closeSync(file.fd));
    stream.write('two');
    stream.write('three');
    await expect(failed).rejects.toEqual(refusal('EBADF', { syscall: 'write' }));
    expect(fs.readFileSync('/f', 'utf8')).toBe('one');
  });

  it('gives the error of a close that fails at the end of a stream', async () => {
    const { fs, promises } = memoryNodeModules();
    const file = await promises.open('/f', 'w');
    const stream = file.createWriteStream();
    const failed = finished(stream);
    stream.write('one', () => fs.closeSync(file.fd));
    stream.end();
    await expect(failed).rejects.toEqual(refusal('EBADF', { syscall: 'close' }));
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
