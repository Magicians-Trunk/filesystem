# @magicians/filesystem

One file layer for the disk, memory and a browser's own file systems. Code reads and writes files through it with the calls of node's file system, by node's names and in node's forms. So the same code runs on the desktop, in a command line and in a browser. isomorphic-git takes the layer as its file system. GrimSpec reads and writes its files through it.

## Concepts

This page uses these terms:

* File layer - the calls of node's file system that the package gives in each place, with node's arguments, results and errors.
* Promise form - the calls of `node:fs/promises`. Each place gives it.
* Sync form - the calls of `node:fs` that answer at once, one twin for each call of the promise form. A file held open has no twin, since node's sync form holds a file by its number.
* Watch - node's `fs.watch`: it tells each change in a folder, and with `recursive` in everything in it. Each change gives its kind, `rename` or `change`, and its path from the folder.
* File system - the layer in one place: its promise form, and its sync form and its watch where the place gives them. A browser's folder gives no watch.
* Origin private file system - the storage that a browser keeps for one site, which only that site reaches.
* Picked folder - a folder on the person's disk that the person picks in a browser, through the File System Access API.
* Cross-origin isolated - a page that its server sends with the headers that let it share memory with a worker.
* Sync worker - the package's worker, which answers each call of the sync form in a browser while the page waits for it. The page and the worker share a block of memory, and each call and its answer cross it.

## What it holds

Each part is an export of the package. The [reference](https://magicianstrunk.org/filesystem/reference/api) gives each export, from its TSDoc.

* `@magicians/filesystem/file-calls` - the layer's types: `FileCalls`, the promise form, `FileSyncCalls`, the sync form, `Watch`, the watch, and `FileSystem`, which holds them. The promise form has each call that isomorphic-git makes, so isomorphic-git takes a `FileSystem` as its `fs`.
* `@magicians/filesystem/disk` - the disk, for the desktop and for a command line: `disk`, node's own promise calls, `diskSync`, its sync calls, and `diskWatch`, node's watch. `diskFileSystem` holds all three.
* `@magicians/filesystem/memory` - `memoryFileSystem`, a new file system in memory with the files and folders that it is given, in both forms, with memfs's watch. memfs holds it. Where memfs answers a call in another way than node, the package corrects memfs's core, so each form answers as node does. A recursive `readdir` lists in node's order. The sync form goes into linked folders. The promise form goes into them for names alone, and not for entries, which `withFileTypes` gives. Each file has the same owner and the usual mask, 022, in a browser page too. `fileSystemOf` gives a memfs file system that the code holds already in the same forms. One that `memoryNodeFs` makes answers as node does. One that memfs itself makes answers as memfs does, with its faults. The sync form of `memoryFileSystem` has two more calls, which copy no bytes. `holdBytesSync` gives a file that is there an array of bytes as its content. It leaves the mode and the times of the file as they are, and a watch hears nothing. `heldBytesSync` gives the content of a file, as an array over the same memory. So two file systems can share one copy of the bytes. Code must not change the bytes in either array. A later write to the file does not change them. Tests use this export, and so does scriv-tools' `memoryFiles`, which holds a project in memory.
* `@magicians/filesystem/memory-node-fs` - `memoryNodeFs`, a new file system in memory in the place of `node:fs` and `node:fs/promises`, for a test of code that calls them itself. `fs` and `promises` stand in for the two modules, and hold the calls that memfs has, such as `link`, `mkdtemp` and `cp`. The shared forms leave those out, since a browser's folder can't give each of them. `ignoreCase(true)` makes names that differ only in case name one file, as on the disk of most Macs, and `ignoreCase(false)` keeps them apart again. A rename that changes only the case then gives the file its new name. Flags given as a number take the numbers of this computer's `node:fs`, which `fs.constants` holds. This export needs node.
* `@magicians/filesystem/browser` - `browserFileSystem`, the file system of a browser page. It is the picked folder, or else the origin private file system, each a `FolderCalls`. Where the browser gives neither, it is a file system in memory, which nothing outlasts the page in. Its result says where it keeps the files in `kept`: `picked folder`, `origin private file system` or `memory`. For memory, `why` holds the browser's error. It has its sync form only on a page that is cross-origin isolated, names its sync worker, and whose worker starts. Otherwise, it has its promise form alone, and `whyNoSync` says why. Its `stop` ends the sync worker. Each call makes a new file system, so a page makes one, and gives that one to git and to the rest of its code.
* `@magicians/filesystem/folder-calls` - `FolderCalls`, a browser's folder in the promise form, through memfs's `FsaNodeFs`. It takes the browser's own handle of a folder, such as one that the person picked, or one that memfs makes in memory. Where `FsaNodeFs` answers a call in another way than node, it answers as node does. A file's stats give its real size and time of last write, so git sees a change that keeps the size. A `mkdir` of a folder that is there refuses with `EEXIST`. A rename moves a folder, never into itself, and does nothing where both paths name one place. A rename into a folder that is not there refuses with `ENOENT`, and makes nothing. Where a move fails while it copies, it removes what it copied and leaves the folder as it was. Where it fails while it removes the folder, the copy is whole and the folder keeps what the removal had not reached, so a retry refuses with `ENOTEMPTY`. An `rm` of a folder without `recursive` refuses with `ERR_FS_EISDIR`. A folder holds no links, so `readlink` refuses with `EINVAL`, and `symlink` with `ENOSYS`. `ENOENT` means only that nothing is there. Any other refusal of the browser's, such as a permission that lapsed, is thrown with the browser's own error as its cause. A browser's folder keeps no modes, so `chmod` sets nothing there. The stats give each file the mode `0o100644` and each folder `0o40755`, so git sees no change of mode.
* `@magicians/filesystem/sync-worker` - the script of the sync worker. A page builds it as a module worker, and gives its address to `browserFileSystem`, which starts it as one. The page waits up to 10 seconds for the worker to start. While the worker answers a call, it shows the page each step of its work, so a long call such as a move of a large folder goes on. A call whose worker shows no step for 10 seconds refuses with `ETIMEDOUT`, and a call made while the worker is still on one before it refuses with `EBUSY`. A refusal gives each field that the promise form's does, such as `name`, `errno` and `info`. A file larger than 64 MiB does not cross the shared memory, and refuses with `EFBIG`. After `stop`, each call refuses with `EPIPE`. Where the worker fails outside a call, each call refuses with `EPIPE`, with the failure as its cause.
* `@magicians/filesystem/path-from` - `pathFrom`, the path of a handle from a folder that holds it, a browser's or one that memfs makes, such as `/docs/guide` for a folder two levels down, or `/` for the folder itself. Where the folder doesn't hold the handle, it gives nothing. `folderAt` is the way back: the handle of the folder at a path in a folder.

## Use git on a file system in memory

Install the package and isomorphic-git from npm, in a folder whose `package.json` has `"type": "module"`:

```
npm install @magicians/filesystem isomorphic-git
```

The file `notes-status.ts`, in that folder, makes two notes in memory. Then it stages one of them, and prints the status of each:

```
import { add, init, statusMatrix } from 'isomorphic-git';
import { memoryFileSystem } from '@magicians/filesystem/memory';

const fs = memoryFileSystem({ '/notes/a.md': 'A note.', '/notes/b.md': 'Another note.' });
await init({ fs, dir: '/notes' });
await add({ fs, dir: '/notes', filepath: 'a.md' });
for (const [filepath, , , stage] of await statusMatrix({ fs, dir: '/notes' })) {
  process.stdout.write(`${filepath} ${stage === 2 ? 'staged' : 'not staged'}\n`);
}
```

The command `node notes-status.ts` prints `a.md staged`, then `b.md not staged`. Code on the desktop gives `diskFileSystem` in place of `fs`, and changes files on the disk.

## Test code that calls `node:fs`

A test puts a file system in memory in the place of `node:fs` and `node:fs/promises`, and the code under test calls node's modules as before. Install the package and Vitest from npm, in a folder whose `package.json` has `"type": "module"`:

```
npm install @magicians/filesystem vitest
```

The file `save-note.ts`, in that folder, saves a note through a second file, as an app does:

```
import { rename, writeFile } from 'node:fs/promises';

export async function saveNote(path: string, text: string) {
  await writeFile(`${path}.tmp`, text);
  await rename(`${path}.tmp`, path);
}
```

The file `save-note.test.ts` tests it on a file system in memory:

```
import { expect, test, vi } from 'vitest';
import { saveNote } from './save-note.ts';

const disk = await vi.hoisted(async () => {
  const { memoryNodeFs } = await import('@magicians/filesystem/memory-node-fs');
  return memoryNodeFs({ '/notes/a.md': 'A note.' });
});
vi.mock('node:fs/promises', () => ({ ...disk.promises, default: disk.promises }));

test('saves a note in the place of the one before it', async () => {
  await saveNote('/notes/a.md', 'Another note.');
  expect(disk.fs.readFileSync('/notes/a.md', 'utf8')).toBe('Another note.');
  expect(disk.fs.readdirSync('/notes')).toEqual(['a.md']);
});
```

The command `npx vitest run` runs the test. It writes nothing on the disk.

macOS and Linux answer a few calls in different ways. A file system in memory gives one answer on every computer, so a test has one result:

* `unlink` of a folder - refuses with `EISDIR`, as on Linux. macOS gives `EPERM`.
* `link` of a link - gives a second name to the file that the link leads to, as on macOS. Linux gives one to the link itself.
* `copyFile` of a folder - refuses with `EISDIR`, as on Linux. macOS gives `ENOTSUP`.
* `rename` of a folder onto a file in it - refuses with `EINVAL`, as on Linux. macOS gives `ENOTDIR`.
* The mode of a link - `0o120777`, as on Linux. macOS gives `0o120755`.

## Read and write a file on the disk

Install the package as "Use git on a file system in memory" says. The file `note-on-disk.ts`, in that folder, writes a note on the disk, and prints what it reads back:

```
import { diskFileSystem } from '@magicians/filesystem/disk';

const { promises } = diskFileSystem;
await promises.writeFile('note.md', 'A note on the disk.');
process.stdout.write(`${await promises.readFile('note.md', 'utf8')}\n`);
```

`note.md` is the path of the note, from the folder where node runs. The command `node note-on-disk.ts` writes `note.md`, and prints `A note on the disk.`

## Write code that runs on each file system

A function that takes a `FileSystem` runs on the disk, in memory and in a browser page. The file `note-count.ts` counts the notes in a folder in memory, and in a folder on the disk:

```
import { diskFileSystem } from '@magicians/filesystem/disk';
import { memoryFileSystem } from '@magicians/filesystem/memory';
import type { FileSystem } from '@magicians/filesystem/file-calls';

async function noteCount({ promises }: FileSystem, folder: string) {
  const names = await promises.readdir(folder);
  return names.filter((name) => name.endsWith('.md')).length;
}

const memory = memoryFileSystem({ '/notes/a.md': 'A note.', '/notes/b.md': 'Another note.' });
process.stdout.write(`memory: ${await noteCount(memory, '/notes')}\n`);
process.stdout.write(`disk: ${await noteCount(diskFileSystem, '.')}\n`);
```

`/notes` is the folder in memory. `.` is the folder on the disk where node runs. The command `node note-count.ts` prints `memory: 2`, then the number of `.md` files in the folder where node runs.

## Use the file system of a browser page

1. Have the page's bundler give a stand-in for each of node's built-ins that memfs reads as it loads, in the page and in its workers. memfs reads `node:buffer`, `node:events`, `node:path`, `node:stream` and `node:url`, and its docs leave them to the bundler. Vite gives a page an empty module for each, so a file system in memory, `FolderCalls` and `browserFileSystem` each fail to load without them. memfs's demos give the `buffer` package for buffer, `events` for events, `path-browserify` for path and `readable-stream` for stream. For url, give unenv's `unenv/node/url`. memfs reads only `URL` from url, and the `url` package that the demos name has no `URL`. In Vite, map each built-in's `node:` name and bare name to its stand-in in `resolve.alias`. Match the whole name, so a subpath such as `stream/web` stays as it is.
2. Build `@magicians/filesystem/sync-worker` as a module worker script of the page.
3. Serve the page cross-origin isolated, if the code needs the sync form.
4. Call `browserFileSystem` once, with the address of the worker script as `syncWorker`. To use a folder that the person picked, give its handle as `folder`.
5. If `kept` is `memory`, tell the person that the files last only as long as the page, and why. If the code needs the sync form and there is none, `whyNoSync` says why.
6. Read and write files through the `promises` of the result. Use its `sync` only where it is there. Give the same result to git and to the rest of the page's code.
7. Call `stop` when the page is done with the files.

Install the package, Vite and the stand-ins from npm, in a folder whose `package.json` has `"type": "module"`. unenv gives `node/url` in its version 2, which npm tags `rc`:

```
npm install @magicians/filesystem vite buffer events path-browserify readable-stream unenv@rc
```

The file `vite.config.ts` gives the stand-ins, builds the sync worker as a module, and serves the page cross-origin isolated:

```
import { defineConfig } from 'vite';

const standIns = {
  buffer: 'buffer',
  events: 'events',
  path: 'path-browserify',
  stream: 'readable-stream',
  url: 'unenv/node/url',
};
const isolated = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  resolve: {
    alias: Object.entries(standIns).map(([name, standIn]) => ({
      find: new RegExp(`^(node:)?${name}$`),
      replacement: standIn,
    })),
  },
  optimizeDeps: { include: ['@magicians/filesystem > @jsonjoy.com/fs-fsa-to-node'] },
  worker: { format: 'es' },
  server: { headers: isolated },
  preview: { headers: isolated },
});
```

Each alias matches a built-in's whole name, with `node:` or without it. `optimizeDeps.include` makes Vite's dev server turn `@jsonjoy.com/fs-fsa-to-node`, a CommonJS package that the sync worker reads, into a module. Without it, the sync worker fails to load in the dev server. `worker.format` builds each worker as a module.

The page `index.html`, in that folder, makes the page's file system, writes a note, and reads it back in each form:

```
<!doctype html>
<html lang="en">
  <body>
    <output></output>
    <script type="module">
      import { browserFileSystem } from '@magicians/filesystem/browser';
      import syncWorker from '@magicians/filesystem/sync-worker?worker&url';

      const fs = await browserFileSystem({ syncWorker });
      const lines = [`The files are in: ${fs.kept}.`];
      if (fs.why) {
        lines.push(`They last only as long as the page: ${fs.why.message}`);
      }
      await fs.promises.writeFile('/note.md', 'A note in the browser.');
      lines.push(await fs.promises.readFile('/note.md', 'utf8'));
      if (fs.sync) {
        lines.push(`The sync form reads: ${fs.sync.readFileSync('/note.md', 'utf8')}`);
      } else {
        lines.push(`No sync form: ${fs.whyNoSync?.message}`);
      }
      document.querySelector('output').textContent = lines.join(' ');
      fs.stop();
    </script>
  </body>
</html>
```

`?worker&url` makes Vite build `@magicians/filesystem/sync-worker` as a worker script, and gives the script's address. `/note.md` is the path of the note, from the top of the folder where the browser keeps the files. To serve the page, run this command in the folder:

```
npx vite
```

In a Chromium browser, the page at the address that Vite prints shows `The files are in: origin private file system.` Then it shows the note, and the note as the sync form reads it.

## Use a folder that the person picked

Make the page `folder.html` in the folder of "Use the file system of a browser page". When the person clicks its button and picks a folder, the page shows the names in that folder:

```
<!doctype html>
<html lang="en">
  <body>
    <button>List a folder</button>
    <output></output>
    <script type="module">
      import { FolderCalls } from '@magicians/filesystem/folder-calls';

      async function listFolder() {
        const folder = await window.showDirectoryPicker();
        const names = await new FolderCalls(folder).readdir('/');
        document.querySelector('output').textContent = names.join(', ');
      }

      document.querySelector('button').addEventListener('click', listFolder);
    </script>
  </body>
</html>
```

`/` is the top of the picked folder. The page is at `/folder.html` on Vite's address. Only a browser that gives the File System Access API, such as Chromium, gives `showDirectoryPicker`.

## Find the path of a picked file

Make the page `path.html` in the folder of "Use the file system of a browser page". The person picks a folder with its first button. With its second button, they pick a file, and the page shows the file's path from the folder:

```
<!doctype html>
<html lang="en">
  <body>
    <button id="folder">Pick a folder</button>
    <button id="file">Show the path of a file</button>
    <output></output>
    <script type="module">
      import { pathFrom } from '@magicians/filesystem/path-from';

      let folder;

      async function pickFolder() {
        folder = await window.showDirectoryPicker();
      }

      async function showPath() {
        const [file] = await window.showOpenFilePicker({ startIn: folder });
        const path = await pathFrom(folder, file);
        document.querySelector('output').textContent = path ?? 'The file is not in the folder.';
      }

      document.querySelector('#folder').addEventListener('click', pickFolder);
      document.querySelector('#file').addEventListener('click', showPath);
    </script>
  </body>
</html>
```

A browser opens a picker only right after a click, so each picker has a button of its own. `startIn` opens the file picker in the picked folder. The page is at `/path.html` on Vite's address. For a file `guide.md` in the folder `docs` of the picked folder, the page shows `/docs/guide.md`. For a file outside the picked folder, it shows `The file is not in the folder.`

## Find the folder at a path

A page keeps a folder's handle to open the folder again on a later visit, or to open a picker in it. `folderAt` gives the handle of a folder inside a picked folder, by its path.

Make the page `inside.html` in the folder of "Use the file system of a browser page". The person picks a folder that holds a folder `docs`. The second button then opens the file picker in `docs`:

```
<!doctype html>
<html lang="en">
  <body>
    <button id="folder">Pick a folder</button>
    <button id="file">Pick a file in docs</button>
    <output></output>
    <script type="module">
      import { folderAt } from '@magicians/filesystem/path-from';

      let docs;

      async function pickFolder() {
        const folder = await window.showDirectoryPicker();
        docs = await folderAt(folder, '/docs');
      }

      async function pickFile() {
        const [file] = await window.showOpenFilePicker({ startIn: docs });
        document.querySelector('output').textContent = file.name;
      }

      document.querySelector('#folder').addEventListener('click', pickFolder);
      document.querySelector('#file').addEventListener('click', pickFile);
    </script>
  </body>
</html>
```

`/` gives the picked folder itself. The page is at `/inside.html` on Vite's address, and shows the name of the file that the person picks. `folderAt` refuses as the browser does: with a `NotFoundError` where nothing is at the path, and with a `TypeMismatchError` where a file is.

## Develop @magicians/filesystem

Run each check in the package folder. To lint the code, run this command:

```
vp run lint
```

To check the types, run this command. It also checks the layer against isomorphic-git's file system and node's own calls.

```
vp run typecheck
```

To run the tests, run this command. The tests hold their files in memory, and need 100% coverage.

```
vp run test
```

To run the live check of the sync worker, run this command. It runs the worker in a thread of its own, on this computer's node. CI runs no live check.

```
vp run live:check
```

To build the package, run this command. The build writes the JavaScript and the types of each export into `dist`, which the npm package holds.

```
vp run build
```

To make the reference in the package, run `vp run docs:reference`. It writes the reference from the TSDoc of each export into `docs/reference/api`.

## License

Apache-2.0.
