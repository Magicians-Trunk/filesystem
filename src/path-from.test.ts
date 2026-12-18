import { fsa } from 'memfs/lib/fsa/index.js';
import { describe, expect, it } from 'vite-plus/test';
import { pathFrom } from './path-from.ts';

/** A folder in memory, as a browser hands one over, with a folder and a file inside it. */
async function pickedFolders() {
  const { dir } = fsa({ mode: 'readwrite' });
  const top: FileSystemDirectoryHandle = Object(dir);
  const guide = await (
    await top.getDirectoryHandle('docs', { create: true })
  ).getDirectoryHandle('guide', { create: true });
  const note = await guide.getFileHandle('a.md', { create: true });
  const other: FileSystemDirectoryHandle = Object(fsa({ mode: 'readwrite' }).dir);
  return { top, guide, note, other };
}

describe('the path of a picked handle', () => {
  it('is its path in the folder, as the browser resolves it', async () => {
    const { top, guide, note } = await pickedFolders();
    expect(await pathFrom(top, guide)).toBe('/docs/guide');
    expect(await pathFrom(top, note)).toBe('/docs/guide/a.md');
    expect(await pathFrom(top, top)).toBe('/');
  });

  it('is none for a handle outside the folder', async () => {
    const { guide, top, other } = await pickedFolders();
    expect(await pathFrom(guide, top)).toBeUndefined();
    expect(await pathFrom(top, other)).toBeUndefined();
  });
});
