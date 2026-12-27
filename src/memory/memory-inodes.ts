/**
 * What the corrected core of memfs is made of: its inodes, its names and its open files, each
 * answered as node answers where memfs does not (see: `MemoryCore`).
 */
import { Buffer } from 'node:buffer';
import { createError, File, Link, Node } from '@jsonjoy.com/fs-core';

/** The nanoseconds in a millisecond. */
export const NS_IN_MS = 1_000_000n;
/** The nanoseconds in a microsecond. */
const NS_IN_US = 1000n;

/** The person and the group that own each file in memory, and that make each call. */
export const OWNER = 0;

/** The part of a mode that says what is at a path: a file, a folder or a link. */
const KIND_BITS = 0o170000;
/** What those bits are for a file. */
const FILE_KIND = 0o100000;
/** The mode of a new file, before the mask. */
const FILE_MODE = 0o100666;
/** The mode of a link: anyone may follow it. */
const LINK_MODE = 0o120777;

/** The bits of a mode that let someone read, write, or run a file and look inside a folder. */
const MAY = { read: 0o4, write: 0o2, search: 0o1 } as const;
/** How far left the bits of the owner and of the group are in a mode. The others' are not moved. */
const CLASS_SHIFT = { owner: 6, group: 3, others: 0 } as const;

/** The flags of an open file that say whether it reads, writes or does both. */
export const ACCESS = { mask: 0o3, write: 0o1 } as const;

/** Gives each change a later time than the change before it, also in one millisecond. */
export class ChangeClock {
  private lastMs = 0;
  private lastNs = 0n;

  /** The time now, in nanoseconds: a microsecond on where a change has it. It follows a clock set back. */
  next(): bigint {
    const ms = Date.now();
    const now = BigInt(ms) * NS_IN_MS;
    const later = this.lastNs + NS_IN_US;
    this.lastNs = ms < this.lastMs || now > later ? now : later;
    this.lastMs = ms;
    return this.lastNs;
  }
}

/** A file, a folder or a link in memory. */
export class MemoryNode extends Node {
  /**
   * Whether the open that makes the file is not done. The file's mode binds only the opens after
   * that one, so that one can write a file that it makes read-only.
   */
  isNew: boolean;
  /** The time of its last change, in nanoseconds. */
  changedNs: bigint;
  private readonly clock: ChangeClock;
  /** Whether its bytes are in an array that `hold` was given or `held` gave, which stays as it is. */
  private isHeld = false;

  constructor(ino: number, mode: number, clock: ChangeClock) {
    super(ino, mode, OWNER, OWNER);
    this.clock = clock;
    this.changedNs = clock.next();
    this.isNew = (mode & KIND_BITS) === FILE_KIND;
  }

  /** memfs sets it on each change, to the millisecond. */
  override set ctime(when: Date) {
    super.ctime = when;
    this.changedNs = this.clock.next();
  }

  override get ctime() {
    return super.ctime;
  }

  /** Sets who may do what. memfs moves the time of last write too, which node leaves. */
  override chmod(perm: number) {
    this.perm = perm;
  }

  /** Takes an array itself as what the file holds, with no copy, and leaves its times. */
  hold({ buffer, byteOffset, byteLength }: Uint8Array) {
    const buf = Buffer.from(buffer, byteOffset, byteLength);
    // memfs types its two counts of the bytes as its own.
    Object.assign(this, { buf, size: byteLength, capacity: byteLength });
    this.isHeld = true;
  }

  /** What the file holds, as a new array over the same memory. */
  held(): Uint8Array {
    this.isHeld = true;
    return new Uint8Array(this.buf.buffer, this.buf.byteOffset, this.getSize());
  }

  override write(...asked: Parameters<Node['write']>) {
    this.letGo();
    return super.write(...asked);
  }

  override truncate(length = 0) {
    if (length > 0) {
      this.letGo();
    }
    // memfs gives an emptied file an array of its own.
    this.isHeld = false;
    super.truncate(length);
  }

  /** Copies bytes that an array outside the file has too, before a change writes in them. */
  private letGo() {
    if (this.isHeld) {
      this.buf = Buffer.from(this.buf);
      this.isHeld = false;
    }
  }

  override makeSymlink(target: string) {
    super.makeSymlink(target);
    this.mode = LINK_MODE;
    this.isNew = false;
  }

  /** The bytes that a file holds, or those of where a link leads, which memfs leaves at none. */
  override getSize() {
    return this.isSymlink() ? new TextEncoder().encode(this.symlink).length : super.getSize();
  }

  override canRead(uid = OWNER, gid = OWNER) {
    return this.allows(MAY.read, uid, gid);
  }

  override canWrite(uid = OWNER, gid = OWNER) {
    return this.allows(MAY.write, uid, gid);
  }

  override canExecute(uid = OWNER, gid = OWNER) {
    return this.allows(MAY.search, uid, gid);
  }

  /**
   * Whether the mode allows it. Only the bits of the first class that someone is in count, as the
   * system has it. memfs lets the owner in by the bits of the others.
   */
  private allows(bit: number, uid: number, gid: number) {
    const inGroup = gid === this.gid ? CLASS_SHIFT.group : CLASS_SHIFT.others;
    const shift = uid === this.uid ? CLASS_SHIFT.owner : inGroup;
    return this.isNew || (this.mode & ~KIND_BITS & (bit << shift)) !== 0;
  }
}

/** Whether names that differ only in case name one file, which a test can change at any time. */
export interface CaseRule {
  /** Whether they do. */
  ignored: boolean;
}

/** A name in a folder, which can find a name in the folder that it names in any case. */
export class MemoryLink extends Link {
  private readonly rule: CaseRule;

  constructor(
    vol: ConstructorParameters<typeof Link>[0],
    parent: Link | undefined,
    name: string,
    rule: CaseRule,
  ) {
    super(vol, parent, name);
    this.rule = rule;
  }

  /** As memfs's own, which makes its own kind of name. */
  override createChild(name: string, node = this.vol.createNode(FILE_MODE)) {
    const link = new MemoryLink(this.vol, this, name, this.rule);
    link.setNode(node);
    if (node.isDirectory()) {
      link.children.set('.', link);
      node.nlink += 1;
    }
    this.setChild(name, link);
    return link;
  }

  override getChild(name: string) {
    const exact = super.getChild(name);
    if (exact !== undefined || !this.rule.ignored) {
      return exact;
    }
    const folded = name.toLowerCase();
    const kept = [...this.children.keys()].find((each) => each.toLowerCase() === folded);
    return kept === undefined ? undefined : this.children.get(kept);
  }
}

/** An open file, which refuses what the flags it was opened with do not allow. */
export class MemoryFile extends File {
  override read(...asked: Parameters<File['read']>) {
    this.refuseRead();
    return super.read(...asked);
  }

  /** What it holds whole, as memfs reads it for `readFile`. */
  override getBuffer() {
    this.refuseRead();
    return super.getBuffer();
  }

  override write(...asked: Parameters<File['write']>) {
    if (!this.writes()) {
      throw createError('EBADF', 'write');
    }
    return super.write(...asked);
  }

  override truncate(length?: number) {
    if (!this.writes()) {
      throw createError('EINVAL', 'ftruncate');
    }
    super.truncate(length);
  }

  private writes() {
    return (this.flags & ACCESS.mask) !== 0;
  }

  private refuseRead() {
    if ((this.flags & ACCESS.mask) === ACCESS.write) {
      throw createError('EBADF', 'read');
    }
    if (this.node.isDirectory()) {
      throw createError('EISDIR', 'read');
    }
  }
}
