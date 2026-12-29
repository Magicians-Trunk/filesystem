/**
 * The volume in memory that stands in for `node:fs`. It takes the flags of an open as node does on
 * this computer: by name, by number, or `null` for the default.
 */
import { fs } from 'memfs';
import { MemoryVolume } from '../memory/memory-volume.ts';

/** A call of the volume, in any of its forms. */
type VolumeCall = (...asked: never[]) => unknown;

/**
 * The numbers of `node:fs`, which differ from one system to another. A test may put this in the
 * place of `node:fs`, so they come from node itself and not from an import.
 */
export const { constants: hostConstants } = process.getBuiltinModule('node:fs');

/** The flags that say more of an open than whether it reads or writes, which memory follows. */
const FLAGS = ['O_CREAT', 'O_EXCL', 'O_TRUNC', 'O_APPEND', 'O_DIRECTORY', 'O_NOFOLLOW'] as const;

/**
 * Node's names of flags that memfs lacks: an append whose each write reaches the disk before it ends.
 * Memory holds each write at once, so each is a plain append.
 */
const SYNC_APPENDS = new Map<unknown, string>([
  ['as', 'a'],
  ['sa', 'a'],
  ['as+', 'a+'],
  ['sa+', 'a+'],
]);

/** Flags as memfs takes them: a number of this computer's in memfs's own numbers, which are Linux's. */
function memoryFlags(flags: unknown): unknown {
  if (typeof flags !== 'number') {
    return SYNC_APPENDS.get(flags) ?? flags ?? 'r';
  }
  const access = flags & (hostConstants.O_WRONLY | hostConstants.O_RDWR);
  return FLAGS.filter((name) => (flags & hostConstants[name]) !== 0)
    .map((name) => fs.constants[name])
    .reduce((bits, bit) => bits | bit, access);
}

/** The options of a read or a write whole, with its flag as memfs takes it. None is the default. */
function withMemoryFlag(options: unknown): unknown {
  if (typeof options !== 'object' || options === null || !('flag' in options)) {
    return options;
  }
  const { flag, ...others } = options;
  return flag === null || flag === undefined ? others : { ...others, flag: memoryFlags(flag) };
}

/** `call` with `change` made to what it is asked at `index`. */
const changing = <Call extends VolumeCall>(
  call: Call,
  index: number,
  change: (asked: unknown) => unknown,
): Call =>
  new Proxy(call, {
    apply: (own, self, asked) =>
      Reflect.apply(own, self, [
        ...asked.slice(0, index),
        change(asked[index]),
        ...asked.slice(index + 1),
      ]),
  });

/** memfs's volume, as `node:fs` on this computer. */
export class HostVolume extends MemoryVolume {
  constructor() {
    super();
    // memfs takes a mode of 0 as none given, and one in text as it is.
    this.open = changing(changing(this.open, 1, memoryFlags), 2, (mode) =>
      mode === 0 ? '0' : mode,
    );
    this.openSync = changing(this.openSync, 1, memoryFlags);
    this.readFile = changing(this.readFile, 1, withMemoryFlag);
    this.readFileSync = changing(this.readFileSync, 1, withMemoryFlag);
    this.writeFile = changing(this.writeFile, 2, withMemoryFlag);
    this.writeFileSync = changing(this.writeFileSync, 2, withMemoryFlag);
    this.appendFile = changing(this.appendFile, 2, withMemoryFlag);
    this.appendFileSync = changing(this.appendFileSync, 2, withMemoryFlag);
    const { openAsBlob } = this;
    this.openAsBlob = (path, options) => {
      // Node throws at once for a path that is not there, and memfs rejects later.
      this.statSync(path);
      return openAsBlob(path, options);
    };
  }
}
