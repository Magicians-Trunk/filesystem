import { fsa } from 'memfs/lib/fsa/index.js';
import { describe, expect, it } from 'vite-plus/test';
import { FolderCalls } from '../folder-calls/folder-calls.ts';
import { answerOf, errorOf, refusalOf, tooLarge } from './sync-answers.ts';
import { EISDIR_ERRNO } from '../file-calls/node-refusals.ts';
import type { Call } from './sync-answers.ts';

/** The worker's answers on a browser's folder in memory, with a file and a folder. */
async function made() {
  const files = new FolderCalls(fsa({ mode: 'readwrite' }).dir);
  await files.mkdir('/p');
  await files.writeFile('/p/a.md', 'a');
  const answer = answerOf(files);
  return (value: Call, bytes?: Uint8Array) =>
    answer(bytes === undefined ? { value } : { value, bytes });
}

describe("the worker's answers", () => {
  it('reads as text, or as bytes beside the answer', async () => {
    const ask = await made();
    expect(await ask({ call: 'readFile', args: ['/p/a.md', true] })).toEqual({
      value: { answer: 'a' },
    });
    expect(await ask({ call: 'readFile', args: ['/p/a.md', false] })).toEqual({
      value: { answer: null },
      bytes: Buffer.from('a'),
    });
  });

  it('writes text, or the bytes beside the call, with a mode where one is given', async () => {
    const ask = await made();
    await ask({ call: 'writeFile', args: ['/p/b.md', null, 0o644] }, new Uint8Array([98]));
    await ask({ call: 'writeFile', args: ['/p/c.md', 'c', null] });
    await ask({ call: 'writeFile', args: ['/p/e.md', null, null] });
    await ask({ call: 'appendFile', args: ['/p/c.md', '!'] });
    expect(await ask({ call: 'readdir', args: ['/p', false, false] })).toEqual({
      value: { answer: ['a.md', 'b.md', 'c.md', 'e.md'] },
    });
    expect(await ask({ call: 'readFile', args: ['/p/c.md', true] })).toEqual({
      value: { answer: 'c!' },
    });
  });

  it('gives stats and entries as they cross', async () => {
    const ask = await made();
    const { value } = await ask({ call: 'stat', args: ['/p/a.md'] });
    expect(value).toMatchObject({ answer: { size: 1, file: true, folder: false, link: false } });
    expect(await ask({ call: 'lstat', args: ['/p'] })).toMatchObject({
      value: { answer: { folder: true } },
    });
    expect(await ask({ call: 'readdir', args: ['/p', true, false] })).toEqual({
      value: { answer: [{ name: 'a.md', parentPath: '/p', file: true, folder: false }] },
    });
    expect(await ask({ call: 'realpath', args: ['/p/a.md'] })).toEqual({
      value: { answer: '/p/a.md' },
    });
  });

  it('makes the calls that give nothing back', async () => {
    const ask = await made();
    expect(await ask({ call: 'mkdir', args: ['/q/r', true] })).toEqual({ value: { answer: '/q' } });
    expect(await ask({ call: 'mkdir', args: ['/s', false] })).toEqual({ value: { answer: null } });
    for (const value of [
      { call: 'rename', args: ['/s', '/t'] },
      { call: 'copyFile', args: ['/p/a.md', '/t/a.md', null] },
      { call: 'copyFile', args: ['/p/a.md', '/t/b.md', 0] },
      { call: 'access', args: ['/t/a.md'] },
      { call: 'chmod', args: ['/t/a.md', 0o600] },
      { call: 'unlink', args: ['/t/a.md'] },
      { call: 'rm', args: ['/t/b.md', false, false] },
      { call: 'rmdir', args: ['/t'] },
      { call: 'rm', args: ['/q', false, true] },
    ] satisfies Call[]) {
      expect(await ask(value)).toEqual({ value: { answer: null } });
    }
    expect(await ask({ call: 'readdir', args: ['/', false, false] })).toEqual({
      value: { answer: ['p'] },
    });
  });

  it("gives each refusal as it crosses, with node's fields", async () => {
    const ask = await made();
    expect(await ask({ call: 'readlink', args: ['/p/a.md', false] })).toEqual({
      value: {
        refusal: {
          name: 'Error',
          message: "EINVAL: invalid argument, readlink '/p/a.md'",
          code: 'EINVAL',
          errno: null,
          syscall: 'readlink',
          path: '/p/a.md',
          dest: null,
          info: null,
        },
      },
    });
    expect(await ask({ call: 'readlink', args: ['/p/none', true] })).toMatchObject({
      value: { refusal: { code: 'ENOENT' } },
    });
    expect(await ask({ call: 'symlink', args: ['/p/a.md', '/p/l'] })).toMatchObject({
      value: { refusal: { code: 'ENOSYS', dest: '/p/l' } },
    });
    expect(await ask({ call: 'rm', args: ['/p', false, false] })).toEqual({
      value: {
        refusal: {
          name: 'SystemError',
          message: 'Path is a directory: rm returned EISDIR (is a directory) /p',
          code: 'ERR_FS_EISDIR',
          errno: EISDIR_ERRNO,
          syscall: 'rm',
          path: '/p',
          dest: null,
          info: { code: 'EISDIR', message: 'is a directory', path: '/p', syscall: 'rm', errno: 21 },
        },
      },
    });
  });

  it('refuses an answer too large for the channel', () => {
    expect(tooLarge({ value: { call: 'readFile', args: ['/p/a.md', false] } })).toMatchObject({
      value: { refusal: { code: 'EFBIG', syscall: 'readFile', path: '/p/a.md' } },
    });
  });

  it('carries what is thrown that is not node’s, and makes an error of what crossed', () => {
    expect(refusalOf('no')).toEqual({
      name: 'Error',
      message: 'no',
      code: null,
      errno: null,
      syscall: null,
      path: null,
      dest: null,
      info: null,
    });
    expect(refusalOf(new TypeError('bad'))).toMatchObject({ name: 'TypeError', code: null });
    expect(refusalOf(Object.assign(new Error('odd'), { info: 'text' })).info).toBeNull();
    expect(refusalOf(Object.assign(new Error('odd'), { info: { a: 1, b: {} } })).info).toEqual({
      a: 1,
    });
    const error = errorOf({
      name: 'SystemError',
      message: 'gone',
      code: 'ENOENT',
      errno: 2,
      syscall: null,
      path: '/a',
      dest: null,
      info: null,
    });
    expect(error).toMatchObject({
      name: 'SystemError',
      message: 'gone',
      code: 'ENOENT',
      path: '/a',
    });
    expect(Object.keys(error)).toEqual(['name', 'code', 'errno', 'path']);
  });
});
