/** The write stream of a file system in memory, which gives each error and closes its file as node's does. */
import type { FileHandle, Volume } from '@jsonjoy.com/fs-node';

/** Node's options of a write stream, or the encoding alone. */
type StreamOptions = Parameters<Volume['createWriteStream']>[1];
/** Those options, as an object. */
type WholeOptions = Exclude<StreamOptions, string>;
/** What a stream calls once a step of it ends, with the step's error. */
type StepDone = (error?: Error | null) => void;

/**
 * The class of `volume`'s write streams, over memfs's own. memfs's closes itself before it gives the
 * error of an open or a write, and so loses it. Here node's stream does the rest: it closes the file
 * at the end or at an error, unless `autoClose` is `false`.
 */
export function writeStreamOf(volume: Volume): Volume['WriteStream'] {
  const Vendor = volume.WriteStream;
  return class MemoryWriteStream extends Vendor {
    declare fd: number | null;
    declare flags: string | number;
    declare mode: number;
    /** The open file that the stream is of, or `null` for a stream of a path. */
    declare _fileHandle: FileHandle | null;

    constructor(path: Parameters<Volume['createWriteStream']>[0], options?: StreamOptions) {
      const asked: WholeOptions = typeof options === 'string' ? { encoding: options } : options;
      super(path, { ...asked, autoClose: false, autoDestroy: asked?.autoClose !== false });
      // memfs writes the chunks that wait as one, and loses the error of that write.
      Object.assign(this, { _writev: null });
    }

    /** Nothing: memfs asks for it as it makes the stream, and `_construct` opens the file. */
    override open() {}

    /** Opens the file, before the first write. */
    override _construct(done: StepDone) {
      if (this.fd !== null) {
        done();
        return;
      }
      volume.open(this.path, this.flags, this.mode, (error, fd) => {
        if (error) {
          done(error);
          return;
        }
        this.fd = fd!;
        this.pending = false;
        done();
        this.emit('open', fd);
      });
    }

    /** Closes the file, and gives the error that the stream failed with, or that of the close. */
    override _destroy(failed: Error | null, done: StepDone) {
      const { fd, _fileHandle: handle } = this;
      this.fd = null;
      const closing = handle === null ? closed(volume, fd) : handle.close();
      void closing.then(
        () => done(failed),
        (error: Error) => done(failed ?? error),
      );
    }

    /** Ends the stream, and closes its file once each write is done. */
    override close(done?: StepDone) {
      if (done !== undefined) {
        if (this.closed) {
          queueMicrotask(done);
          return;
        }
        this.once('close', done);
      }
      this.once('finish', () => this.destroy());
      this.end();
    }
  };
}

/** Closes a file by its number. A stream whose open failed has none. */
async function closed(volume: Volume, fd: number | null) {
  if (fd !== null) {
    volume.closeSync(fd);
  }
}
