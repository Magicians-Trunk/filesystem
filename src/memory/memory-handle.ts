/** An open file's handle in memory, as node's: each call on a closed one refuses with `EBADF`. */
import { FileHandle } from '@jsonjoy.com/fs-node';

/** The descriptor of a handle that is closed. */
const CLOSED = -1;

/** memfs's handle of an open file, which passes a closed descriptor on for most of its calls. */
export class MemoryHandle extends FileHandle {
  /** Adds to the end of the file. */
  override appendFile(...asked: Parameters<FileHandle['appendFile']>) {
    return this.whileOpen('writeFile', () => super.appendFile(...asked));
  }

  /** Sets who may read, write and run the file. */
  override chmod(...asked: Parameters<FileHandle['chmod']>) {
    return this.whileOpen('fchmod', () => super.chmod(...asked));
  }

  /** Sets the person and the group that own the file. */
  override chown(...asked: Parameters<FileHandle['chown']>) {
    return this.whileOpen('fchown', () => super.chown(...asked));
  }

  /**
   * A stream that writes to the file. It gives the error of a failed write, which memfs's own
   * loses, since it closes itself first. Node's stream does the rest: it closes the file at the end
   * or at an error, unless `autoClose` is `false`.
   */
  override createWriteStream(
    options?: Parameters<FileHandle['createWriteStream']>[0],
  ): ReturnType<FileHandle['createWriteStream']> {
    const closing = { ...options, autoClose: false, autoDestroy: options?.autoClose !== false };
    const stream = super.createWriteStream(closing);
    Object.assign(stream, {
      // memfs writes the chunks that wait as one, and loses the error of that write.
      _writev: null,
      _destroy: (failed: Error | null, done: (error: Error | null) => void) => {
        void this.close().then(
          () => done(failed),
          (error: Error) => done(failed ?? error),
        );
      },
    });
    return stream;
  }

  /** Done at once, since memory holds each write. */
  override datasync() {
    return this.whileOpen('fdatasync', () => super.datasync());
  }

  /** Reads the file from where the last read or write ended. */
  override readFile(
    ...asked: Parameters<FileHandle['readFile']>
  ): ReturnType<FileHandle['readFile']> {
    return this.whileOpen('readFile', () => super.readFile(...asked));
  }

  /** What the system keeps of the file. */
  override stat(...asked: Parameters<FileHandle['stat']>): ReturnType<FileHandle['stat']> {
    return this.whileOpen('fstat', () => super.stat(...asked));
  }

  /** Done at once, since memory holds each write. */
  override sync() {
    return this.whileOpen('fsync', () => super.sync());
  }

  /** Cuts the file to a length, or fills it up to one with zeros. */
  override truncate(...asked: Parameters<FileHandle['truncate']>) {
    return this.whileOpen('ftruncate', () => super.truncate(...asked));
  }

  /** Sets the times of the last read and the last write. */
  override utimes(...asked: Parameters<FileHandle['utimes']>) {
    return this.whileOpen('futimes', () => super.utimes(...asked));
  }

  /** Writes from where the last read or write ended. */
  override writeFile(...asked: Parameters<FileHandle['writeFile']>) {
    return this.whileOpen('writeFile', () => super.writeFile(...asked));
  }

  /** What a call gives while the file is open. After that it refuses, in node's words. */
  private async whileOpen<Given>(syscall: string, call: () => Promise<Given>) {
    if (this.fd === CLOSED) {
      throw Object.assign(new Error('file closed'), { code: 'EBADF', syscall });
    }
    return call();
  }
}
