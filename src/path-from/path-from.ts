import type { IFileSystemDirectoryHandle, IFileSystemHandle } from 'memfs/lib/fsa/index.js';

/**
 * Where a handle that the person picked is in a folder: its path in the file system of that folder,
 * as the browser resolves it.
 *
 * @param top - The folder whose file system the path is in.
 * @param picked - A file or folder that the person picked.
 * @returns The path, such as `/docs/guide`, and `/` for the folder itself. None where the handle is
 *   not inside the folder.
 */
export function pathFrom(
  top: FileSystemDirectoryHandle,
  picked: FileSystemHandle,
): Promise<string | undefined>;
/**
 * Where a handle is in a folder that memfs makes in memory, as memfs resolves it.
 *
 * @param top - The folder whose file system the path is in.
 * @param picked - A file or folder in memfs's memory.
 * @returns The path, such as `/docs/guide`, and `/` for the folder itself. None where the handle is
 *   not inside the folder.
 */
export function pathFrom(
  top: IFileSystemDirectoryHandle,
  picked: IFileSystemHandle,
): Promise<string | undefined>;
// The implementation, which only the overloads call: each folder resolves the handles of its own
// kind, a browser's or memfs's.
export async function pathFrom<Handle>(
  top: { resolve(picked: Handle): Promise<string[] | null> },
  picked: Handle,
): Promise<string | undefined> {
  const names = await top.resolve(picked);
  // memfs's handles end a folder's names with an empty one, where a browser's give none.
  return names === null ? undefined : `/${names.filter((name) => name !== '').join('/')}`;
}
