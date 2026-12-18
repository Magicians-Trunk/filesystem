import { fsa } from 'memfs/lib/fsa/index.js';
import { describe, expect, it, vi } from 'vite-plus/test';
import { FolderCalls } from '../folder-calls/folder-calls.ts';
import { stepped } from './folder-steps.ts';

/** A browser's folder in memory, with a file and a folder in it, which counts its steps. */
async function made() {
  const { dir } = fsa({ mode: 'readwrite' });
  await (
    await dir.getDirectoryHandle('sub', { create: true })
  ).getFileHandle('b.md', { create: true });
  const step = vi.fn<() => void>();
  return { dir, step, counted: stepped(dir, step) };
}

describe("a folder's steps", () => {
  it('moves on at each call to the browser, and at each answer', async () => {
    const { step, counted } = await made();
    const sub = await counted.getDirectoryHandle('sub');
    expect(step).toHaveBeenCalledTimes(2);
    await sub.getFileHandle('b.md');
    expect(step).toHaveBeenCalledTimes(4);
    expect(counted.kind).toBe('directory');
  });

  it('counts the steps through each handle of an entry, and each entry', async () => {
    const { step, counted } = await made();
    const names: string[] = [];
    for await (const [name, handle] of counted.entries()) {
      names.push(name);
      expect(handle.isSameEntry(handle)).toBe(true);
    }
    expect(names).toEqual(['sub']);
    const before = step.mock.calls.length;
    for await (const handle of counted.values()) {
      expect(handle.isSameEntry(handle)).toBe(true);
    }
    expect(step.mock.calls.length).toBeGreaterThan(before);
  });

  it('gives the browser the handles it holds, and passes on what is not a handle', async () => {
    const { dir, counted } = await made();
    const sub = await counted.getDirectoryHandle('sub');
    const file = await (await sub.getFileHandle('b.md')).getFile();
    expect(await file.text()).toBe('');
    const own = await dir.resolve(await dir.getDirectoryHandle('sub'));
    expect(own).not.toBeNull();
    expect(await counted.resolve(sub)).toEqual(own);
  });

  it('carries a whole move of a folder through FolderCalls, step by step', async () => {
    const { step, counted } = await made();
    const calls = new FolderCalls(counted);
    await calls.rename('/sub', '/moved');
    expect(await calls.readdir('/moved')).toEqual(['b.md']);
    expect(step.mock.calls.length).toBeGreaterThan(10);
  });

  it('gives the browser itself each handle that counts its steps, never the counting one', () => {
    const file = { kind: 'file', isSameEntry: (other: unknown) => other === file };
    const counted = stepped(file, () => undefined);
    expect(counted.isSameEntry(counted)).toBe(true);
    expect(counted.isSameEntry(1)).toBe(false);
  });
});
