/**
 * The core of memfs's file system in memory, with each of its faults corrected once, so that every
 * form of a call answers as node does. memfs's `Volume` takes it in place of its own core. It asks
 * nothing of the process that it runs in, so it is the same in a browser page: one owner has every
 * file, and a new one is made with the usual mask.
 *
 * macOS and Linux answer two calls apart, and this gives one answer on each: an `unlink` of a
 * folder refuses with `EISDIR`, as on Linux, and a hard link of a link names the file that the link
 * leads to, as on macOS.
 */
import {
  createEisdirError,
  createError,
  filenameToSteps,
  FsEvent,
  Superblock,
} from '@jsonjoy.com/fs-core';
import { ACCESS, ChangeClock, MemoryFile, MemoryLink, MemoryNode, OWNER } from './memory-inodes.ts';
import type { IProcess, Link, Node } from '@jsonjoy.com/fs-core';
import type { CaseRule } from './memory-inodes.ts';

/** The part of a mode that the usual mask takes from a mode asked for. */
const UMASK = 0o022;
/** memfs's flag of an open that empties the file, which is Linux's. */
const EMPTIES = 0o1000;
/** The mode of the top folder, before the mask. */
const TOP_MODE = 0o40777;
/** memfs's kind of the event of a rename. Its enum is for its own compiler alone. */
const MOVED = 4;

/** What memfs asks of a process: a path starts from the top folder, and one person makes each call. */
const PROCESS: IProcess = {
  cwd: () => '/',
  platform: 'linux',
  emitWarning: console.warn,
  env: {},
  getuid: () => OWNER,
  getgid: () => OWNER,
};

/** The path of steps from the top folder. */
const pathOf = (steps: string[]) => `/${steps.join('/')}`;

/** The name at the end of a path, wherever it is from. The top folder has none. */
const nameOf = (path: string) => filenameToSteps(path, '/').at(-1);

/** The code that a call refused with. */
const codeOf = (error: unknown) => String(Reflect.get(Object(error), 'code'));

/** What `find` gives. A refusal is thrown again as the refusal of `syscall`, with its paths. */
function asking<Found>(
  find: () => Found,
  syscall: string | undefined,
  path: string,
  to?: string,
): Found {
  try {
    return find();
  } catch (error) {
    throw createError(codeOf(error), syscall, path, to);
  }
}

/** Refuses a change of the names in a folder that is not writable. */
function refuseShut(folder: Link | undefined, syscall: string, path: string, to?: string) {
  const node = folder?.getNode();
  if (node !== undefined && !(node.canWrite() && node.canExecute())) {
    throw createError('EACCES', syscall, path, to);
  }
}

/** Whether `link` is `folder`, or is in it at any depth. */
const isWithin = (link: Link | undefined, folder: Link): boolean =>
  link !== undefined && (link === folder || isWithin(link.parent, folder));

/** The code that a rename over `there` refuses with, if it does. */
function refusalOver(moved: Link, there: Link) {
  const folder = moved.getNode().isDirectory();
  if (folder !== there.getNode().isDirectory()) {
    return folder ? 'ENOTDIR' : 'EISDIR';
  }
  return folder && there.length > 0 ? 'ENOTEMPTY' : undefined;
}

/** memfs's core, with the calls that the corrected ones make once nothing refuses them. */
class VendorCore extends Superblock {
  protected readonly unlinkName = this.unlink;
  protected readonly removeFolder = this.rmdir;
  protected readonly linkName = this.link;
}

/** memfs's core, answered as node answers. */
export class MemoryCore extends VendorCore {
  /** Whether names that differ only in case name one file. */
  readonly caseRule: CaseRule = { ignored: false };
  private readonly clock = new ChangeClock();

  constructor() {
    super({ process: PROCESS });
    // memfs makes its top folder before this class has its clock, so this makes it again. It
    // assigns the call that makes a node here for the same reason.
    this.createNode = (mode) => this.nodeOf(mode);
    this.deleteNode(this.root.getNode());
    this.root = new MemoryLink(this, undefined, '', this.caseRule);
    this.root.setNode(this.createNode(TOP_MODE));
  }

  /** The folder that a path is in, through any link, and its refusal with the whole path. */
  override getLinkParentAsDirOrThrow(path: string | string[], syscall?: string) {
    const steps = typeof path === 'string' ? filenameToSteps(path, '/') : path;
    const at = typeof path === 'string' ? path : pathOf(steps);
    if (steps.length === 0) {
      // Only a call that makes a name asks this, and the top folder is there already.
      throw createError('EEXIST', syscall, at);
    }
    const folder = asking(
      () => this.getResolvedLinkOrThrow(pathOf(steps.slice(0, -1)), syscall),
      syscall,
      at,
    );
    if (!folder.getNode().isDirectory()) {
      throw createError('ENOTDIR', syscall, at);
    }
    return folder;
  }

  /**
   * Opens a file with one that keeps to its flags. It empties only a file that can be written. The
   * open that makes a file ends here, and from then on the file's mode counts.
   */
  override openLink(link: Link, flags: number, follows?: boolean, path = link.getPath()) {
    if ((flags & EMPTIES) !== 0) {
      const node = link.getNode();
      if (node.isDirectory()) {
        throw createError('EISDIR', 'open', path);
      }
      if (!node.canWrite()) {
        throw createError('EACCES', 'open', path);
      }
    }
    const { node, fd, link: opened } = super.openLink(link, flags, follows, path);
    const file = new MemoryFile(opened, node, flags, fd);
    this.fds[fd] = file;
    Object.assign(node, { isNew: false });
    return file;
  }

  /** Refuses flags that ask to write only and to do both. */
  protected override openFile(...asked: Parameters<Superblock['openFile']>) {
    const [path, flags] = asked;
    if ((flags & ACCESS.mask) === ACCESS.mask) {
      throw createError('EINVAL', 'open', path);
    }
    return super.openFile(...asked);
  }

  /** Takes a file's name or a link away, in a folder that is writable. */
  override readonly unlink = (path: string) => {
    const link = this.getLinkOrThrow(path, 'unlink');
    if (link.getNode().isDirectory()) {
      throw createError('EISDIR', 'unlink', path);
    }
    refuseShut(link.parent, 'unlink', path);
    this.unlinkName(path);
  };

  /** Removes an empty folder, in a folder that is writable. */
  override readonly rmdir = (path: string, recursive = false) => {
    const link = this.getLinkAsDirOrThrow(path, 'rmdir');
    this.refuseTop(link, 'rmdir', path);
    if (recursive) {
      this.removeWhole(path);
      return;
    }
    refuseShut(link.parent, 'rmdir', path);
    this.removeFolder(path);
    this.deleteNode(link.getNode());
  };

  /** Removes what is at a path: a link itself, and not where it leads. */
  override readonly rm = (path: string, force = false, recursive = false) => {
    let link: Link;
    try {
      link = this.getLinkOrThrow(path, 'lstat');
    } catch (error) {
      if (force && codeOf(error) === 'ENOENT') {
        return;
      }
      throw error;
    }
    if (!recursive && link.getNode().isDirectory()) {
      throw createEisdirError('rm', path);
    }
    this.refuseTop(link, 'rm', path);
    this.removeWhole(path);
  };

  /** Gives a file another name. A folder has only one. */
  override readonly link = (from: string, to: string) => {
    const source = asking(() => this.getResolvedLinkOrThrow(from), 'link', from, to);
    if (source.getNode().isDirectory()) {
      throw createError('EPERM', 'link', from, to);
    }
    const folder = asking(() => this.getLinkParentAsDirOrThrow(to), 'link', from, to);
    refuseShut(folder, 'link', from, to);
    asking(
      () => this.linkName(source.getPath(), `${folder.getPath()}/${nameOf(to)}`),
      'link',
      from,
      to,
    );
  };

  /**
   * Moves what is at a path, a link itself, over a file or an empty folder. Two names of one file
   * both stay. Where case is ignored, a name moved to itself in another case takes the new case.
   */
  override readonly rename = (from: string, to: string) => {
    const moved = asking(() => this.getLinkOrThrow(from), 'rename', from, to);
    const name = nameOf(to);
    if (name === undefined) {
      throw createError('EBUSY', 'rename', from, to);
    }
    const folder = asking(() => this.getLinkParentAsDirOrThrow(to), 'rename', from, to);
    const there = folder.getChild(name);
    const isSameNode = there?.getNode() === moved.getNode();
    if (isSameNode && (there !== moved || moved.getName() === name)) {
      return;
    }
    if (moved.parent === undefined || isWithin(folder, moved)) {
      throw createError('EINVAL', 'rename', from, to);
    }
    refuseShut(moved.parent, 'rename', from, to);
    refuseShut(folder, 'rename', from, to);
    if (there !== undefined && !isSameNode) {
      this.replace(moved, there, from, to);
    }
    const old = moved.steps;
    moved.parent.deleteChild(moved);
    moved.name = name;
    moved.steps = [...folder.steps, name];
    folder.setChild(name, moved);
    const node = moved.getNode();
    node.ctime = new Date();
    const event: FsEvent = Reflect.construct(FsEvent, [MOVED, moved.steps, node, moved, old]);
    this.emit(event);
  };

  /** Lets a node go once its last name went. A file that is open keeps its own hold of the node. */
  override deleteNode(node: Node) {
    super.deleteNode(node);
    // memfs keeps each number to give it again, and here no node gets the number of another.
    this.releasedInos.pop();
  }

  /** Makes a folder and those on the way, and gives the first that it made, as the call named it. */
  override readonly mkdirp = (path: string, mode: number) => {
    const steps = filenameToSteps(path, '/');
    const missing = steps
      .map((_step, index) => pathOf(steps.slice(0, index + 1)))
      .filter((at) => !this.isFolder(at, path, at === pathOf(steps)));
    for (const at of missing) {
      // What is at a path that leads to nothing is a link to a place that is not there.
      if (this.getLink(filenameToSteps(at, '/')) !== null) {
        throw createError('ENOENT', 'mkdir', path);
      }
      asking(() => this.mkdir(at, mode), 'mkdir', path);
    }
    const pieces = path.split('/');
    return pieces
      .map((_piece, index) => pieces.slice(0, index + 1).join('/'))
      .find((named) => pathOf(filenameToSteps(named, '/')) === missing[0]);
  };

  /** Gives a file that is there an array itself as what it holds, with no copy, and leaves its times. */
  holdBytes(path: string, bytes: Uint8Array) {
    this.fileAt(path).hold(bytes);
  }

  /** What a file holds, as a new array over the same memory. */
  heldBytes(path: string): Uint8Array {
    return this.fileAt(path).held();
  }

  /** The node of a file, through any link. */
  private fileAt(path: string): MemoryNode {
    // memfs types each node as its own, and this core makes each one a `MemoryNode`.
    const node: MemoryNode = Object(this.getResolvedLinkOrThrow(path, 'open').getNode());
    if (node.isDirectory()) {
      throw createError('EISDIR', 'open', path);
    }
    return node;
  }

  /** Whether a folder is at a path on the way of a `mkdir`, or nothing. A file refuses the call. */
  private isFolder(at: string, path: string, isLast: boolean) {
    const found = this.getResolvedLinkResult(at);
    if (found.ok && !found.value.getNode().isDirectory()) {
      throw createError(isLast ? 'EEXIST' : 'ENOTDIR', 'mkdir', path);
    }
    if (!found.ok && found.err.code !== 'ENOENT') {
      throw createError(found.err.code, 'mkdir', path);
    }
    return found.ok;
  }

  /** Refuses to remove the top folder, before anything in it goes. */
  private refuseTop(link: Link, syscall: string, path: string) {
    if (link === this.root) {
      throw createError('EBUSY', syscall, path);
    }
  }

  /** Takes what a rename goes over away, or refuses the rename. */
  private replace(moved: Link, there: Link, from: string, to: string) {
    const refusal = refusalOver(moved, there);
    if (refusal !== undefined) {
      throw createError(refusal, 'rename', from, to);
    }
    this.deleteLink(there);
    const node = there.getNode();
    node.nlink -= 1;
    if (node.isDirectory() || node.nlink === 0) {
      this.deleteNode(node);
    }
  }

  /** Removes a file, or a folder and all in it, one name after another as node does. */
  private removeWhole(path: string) {
    const link = this.getLinkOrThrow(path, 'lstat');
    if (!link.getNode().isDirectory()) {
      this.unlink(path);
      return;
    }
    const names = [...link.children.keys()].filter((name) => name !== '.' && name !== '..');
    for (const name of names.toSorted()) {
      this.removeWhole(`${path}/${name}`);
    }
    this.rmdir(path);
  }

  /** A new node, with a number that no node had before, and the usual mask off its mode. */
  private nodeOf(mode: number) {
    this.ino += 1;
    const node = new MemoryNode(this.ino, mode & ~UMASK, this.clock);
    this.inodes[node.ino] = node;
    return node;
  }
}
