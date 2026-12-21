/** An open file's handle in memory, as node's: each call on a closed one refuses with `EBADF`. */
import { FileHandle } from '@jsonjoy.com/fs-node';

/** The descriptor of a handle that is closed. */
const CLOSED = -1;

/** memfs's handle of an open file, which passes a closed descriptor on for most of its calls. */
export class MemoryHandle extends FileHandle {
  override appendFile(...asked: Parameters<FileHandle['appendFile']>) {
    return this.whileOpen('writeFile', () => super.appendFile(...asked));
  }

  override chmod(...asked: Parameters<FileHandle['chmod']>) {
    return this.whileOpen('fchmod', () => super.chmod(...asked));
  }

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
      _writev: null,
      _destroy: (failed: Error | null, done: (error: Error | null) => void) => {
        void this.close().then(() => done(failed), done);
      },
    });
    return stream;
  }

  override datasync() {
    return this.whileOpen('fdatasync', () => super.datasync());
  }

  override readFile(
    ...asked: Parameters<FileHandle['readFile']>
  ): ReturnType<FileHandle['readFile']> {
    return this.whileOpen('readFile', () => super.readFile(...asked));
  }

  override stat(...asked: Parameters<FileHandle['stat']>): ReturnType<FileHandle['stat']> {
    return this.whileOpen('fstat', () => super.stat(...asked));
  }

  override sync() {
    return this.whileOpen('fsync', () => super.sync());
  }

  override truncate(...asked: Parameters<FileHandle['truncate']>) {
    return this.whileOpen('ftruncate', () => super.truncate(...asked));
  }

  override utimes(...asked: Parameters<FileHandle['utimes']>) {
    return this.whileOpen('futimes', () => super.utimes(...asked));
  }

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
