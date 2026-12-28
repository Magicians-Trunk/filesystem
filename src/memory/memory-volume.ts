/**
 * memfs's `Volume` over the corrected core, with the faults that are the volume's own corrected:
 * the time of change in its stats, a closed handle, the order and the folders of a `readdir`, the
 * errors of a write stream, and what `mkdtemp` and `realpath` give and refuse.
 */
import {
  Dirent,
  FsPromises,
  getReaddirOptions,
  pathToFilename,
  Volume,
} from '@jsonjoy.com/fs-node';
import { MemoryCore } from './memory-core.ts';
import { MemoryHandle } from './memory-handle.ts';
import { NS_IN_MS } from './memory-inodes.ts';
import { correctRealpath, correctTemp } from './memory-paths.ts';
import { writeStreamOf } from './memory-write-stream.ts';
import type { Stats } from '@jsonjoy.com/fs-node';
import type { Node } from '@jsonjoy.com/fs-core';
import type { MemoryNode } from './memory-inodes.ts';

/** A path, as memfs takes one. */
type PathLike = Parameters<Volume['existsSync']>[0];
/** Node's options of a `readdir`, or the encoding alone. */
type ReaddirOptions = Parameters<Volume['readdirSync']>[1];
/** What a `readdir` gives: names, or entries. */
type Listed = ReturnType<Volume['readdirSync']>;
/** The callback of `readdir`. */
type NamesDone = Parameters<Volume['readdir']>[2];

/** Which folder a recursive `readdir` lists next, and whether it goes into a linked folder. */
interface Walk {
  /** Whether it lists the folder that it found last, before the ones that it found earlier. */
  lastFirst: boolean;
  /** Whether it goes into a folder through a link. */
  followsLinks: boolean;
}

/** Gives stats the time of change of their node to the nanosecond, where memfs has the millisecond. */
function toTheNanosecond(stats: Stats, node: Node) {
  // memfs types the node as its own, and the corrected core makes each one a `MemoryNode`.
  const changedNs: MemoryNode['changedNs'] = Reflect.get(node, 'changedNs');
  const wholeMs = changedNs / NS_IN_MS;
  // A count of nanoseconds is past what a number holds, so only its rest under a millisecond is one.
  const ms = Number(wholeMs) + Number(changedNs % NS_IN_MS) / Number(NS_IN_MS);
  const isBig = typeof stats.ctimeMs === 'bigint';
  Object.assign(stats, isBig ? { ctimeMs: wholeMs, ctimeNs: changedNs } : { ctimeMs: ms });
  stats.ctime = new Date(Math.round(ms));
}

/** The order of node's sync form, and of its callback form: each level before the next. */
const LEVEL_BY_LEVEL: Walk = { lastFirst: false, followsLinks: true };

/** The start of each path in a folder. A backslash is part of a name, so nothing reads it as `/`. */
const insideOf = (folder: string) => (folder.endsWith('/') ? folder : `${folder}/`);

/** The path of an entry, as the call named its folder. */
const pathOfEntry = (entry: Dirent) => `${insideOf(entry.parentPath)}${entry.name.toString()}`;

/** Makes a sync call of the volume give stats with their exact time of change. */
function exactAtOnce<Name extends 'statSync' | 'lstatSync' | 'fstatSync'>(
  volume: Volume,
  name: Name,
  nodeOf: (at: Parameters<Volume[Name]>[0]) => Node,
) {
  volume[name] = new Proxy(volume[name], {
    apply(stat, _self, asked) {
      const stats = Reflect.apply(stat, volume, asked);
      if (stats !== undefined) {
        toTheNanosecond(stats, nodeOf(asked[0]));
      }
      return stats;
    },
  });
}

/** Makes a call of the volume with a callback give it stats with their exact time of change. */
function exactLater<Name extends 'stat' | 'lstat' | 'fstat'>(
  volume: Volume,
  name: Name,
  nodeOf: (at: Parameters<Volume[Name]>[0]) => Node,
) {
  volume[name] = new Proxy(volume[name], {
    apply(stat, _self, asked) {
      const done = asked.at(-1);
      const given = (error: unknown, stats?: Stats) => {
        if (stats !== undefined) {
          toTheNanosecond(stats, nodeOf(asked[0]));
        }
        done(error, stats);
      };
      return Reflect.apply(stat, volume, [...asked.slice(0, -1), given]);
    },
  });
}

/** memfs's promise calls, with node's handle of an open file and the order of its `readdir`. */
class MemoryPromises extends FsPromises {
  readonly #volume: MemoryVolume;

  constructor(volume: MemoryVolume) {
    // memfs makes a handle from the volume and a descriptor, and types them as unknown.
    super(volume, Object(MemoryHandle));
    this.#volume = volume;
  }

  /** Node goes into a linked folder for the names alone, and not for the entries. */
  override readonly readdir = async (path: PathLike, options?: ReaddirOptions): Promise<Listed> =>
    this.#volume.listed(path, options, {
      lastFirst: true,
      followsLinks: typeof options !== 'object' || options.withFileTypes !== true,
    });

  /** The system's own, as node's promise form asks for it. */
  override readonly realpath: FsPromises['realpath'] = (path, options) =>
    new Promise((done, fail) => {
      this.#volume.realpath.native(path, options ?? {}, (error, real) =>
        error ? fail(error) : done(real!),
      );
    });
}

/** memfs's volume, answered as node answers. */
export class MemoryVolume extends Volume {
  /** The core that holds the files, as this volume's own class. */
  readonly core: MemoryCore;
  private readonly calls: MemoryPromises;
  private readonly readNames: Volume['readdirSync'];

  constructor() {
    const core = new MemoryCore();
    super(core);
    this.core = core;
    this.calls = new MemoryPromises(this);
    const nodeAt = (path: PathLike) => core.getResolvedLinkOrThrow(pathToFilename(path)).getNode();
    const nodeItself = (path: PathLike) => core.getLinkOrThrow(pathToFilename(path)).getNode();
    const nodeOpen = (descriptor: number) => core.getFileByFdOrThrow(descriptor, 'fstat').node;
    exactAtOnce(this, 'statSync', nodeAt);
    exactAtOnce(this, 'lstatSync', nodeItself);
    exactAtOnce(this, 'fstatSync', nodeOpen);
    exactLater(this, 'stat', nodeAt);
    exactLater(this, 'lstat', nodeItself);
    exactLater(this, 'fstat', nodeOpen);
    correctTemp(this, core);
    correctRealpath(this, core);
    this.WriteStream = writeStreamOf(this);
    const { readdirSync } = this;
    this.readNames = readdirSync;
    this.readdirSync = (path, options) => this.listed(path, options, LEVEL_BY_LEVEL);
    this.readdir = (path: PathLike, options: ReaddirOptions | NamesDone, done?: NamesDone) =>
      this.readdirBack(path, options, done);
  }

  override get promises() {
    return this.calls;
  }

  /** What `readdir` gives: names, paths from the folder with `recursive`, or entries. */
  listed(path: PathLike, options: ReaddirOptions, walk: Walk): Listed {
    const asked = getReaddirOptions(options);
    if (asked.recursive !== true && asked.withFileTypes !== true) {
      return this.readNames(path, options);
    }
    const top = pathToFilename(path);
    const found: Dirent[] = [];
    const folders = [top];
    while (folders.length > 0) {
      const folder = walk.lastFirst ? folders.pop()! : folders.shift()!;
      const inside = this.entriesIn(folder, asked);
      found.push(...inside);
      if (asked.recursive === true) {
        folders.push(...inside.filter((each) => this.goesInto(each, walk)).map(pathOfEntry));
      }
    }
    return asked.withFileTypes === true
      ? found
      : found.map((each) => pathOfEntry(each).slice(insideOf(top).length));
  }

  /** The entries of one folder, each with the folder as the call named it. */
  private entriesIn(folder: string, { encoding }: ReturnType<typeof getReaddirOptions>) {
    const entries = this.readNames(folder, { encoding, withFileTypes: true });
    return entries
      .filter((each) => each instanceof Dirent)
      .map((each) => Object.assign(each, { parentPath: folder, path: folder }));
  }

  /** Whether a recursive `readdir` lists an entry's folder too. A link that leads nowhere has none. */
  private goesInto(entry: Dirent, { followsLinks }: Walk) {
    if (!followsLinks || !entry.isSymbolicLink()) {
      return entry.isDirectory();
    }
    const found = this.core.getResolvedLinkResult(pathOfEntry(entry));
    return found.ok && found.value.getNode().isDirectory();
  }

  /** `readdir` with a callback, which comes last, and gets what the sync form gives. */
  private readdirBack(path: PathLike, options: ReaddirOptions | NamesDone, done?: NamesDone) {
    if (typeof options === 'function') {
      this.readdirBack(path, undefined, options);
      return;
    }
    queueMicrotask(() => this.giveNames(path, options, done!));
  }

  /** Gives `done` the names in a folder, or why they can't be read. */
  private giveNames(path: PathLike, options: ReaddirOptions, done: NamesDone) {
    let names: Listed;
    try {
      names = this.readdirSync(path, options);
    } catch (error) {
      done(Object(error));
      return;
    }
    done(null, names);
  }
}
