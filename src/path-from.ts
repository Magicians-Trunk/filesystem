/**
 * Where a handle that the person picked is in a folder: its path in the file system of that folder,
 * as the browser resolves it.
 *
 * @param top - The folder whose file system the path is in.
 * @param picked - A file or folder that the person picked.
 * @returns The path, such as `/docs/guide`, and `/` for the folder itself. None where the handle is
 *   not inside the folder.
 */
export async function pathFrom(
  top: FileSystemDirectoryHandle,
  picked: FileSystemHandle,
): Promise<string | undefined> {
  const names = await top.resolve(picked);
  // memfs's handles end a folder's names with an empty one, where a browser's give none.
  return names === null ? undefined : `/${names.filter((name) => name !== '').join('/')}`;
}
