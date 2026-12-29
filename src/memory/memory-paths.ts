/** The calls of the volume in memory that give a path, `mkdtemp` and `realpath`, answered as node answers. */
import { Buffer } from 'node:buffer';
import { createError, filenameToSteps } from '@jsonjoy.com/fs-core';
import { bufferToEncoding, getDefaultOpts, pathToFilename } from '@jsonjoy.com/fs-node';
import type { Volume } from '@jsonjoy.com/fs-node';
import type { MemoryCore } from './memory-core.ts';

/** Who may use the folder of a `mkdtemp`: its owner alone. */
const TEMP_PERM = 0o700;
/** What node's refusal of a `mkdtemp` has in the place of the random end of the name. */
const TEMP_END = 'XXXXXX';

/** The options of a `mkdtemp`, or none. */
type TempOptions = Parameters<Volume['mkdtempSync']>[1];
/** What a `mkdtemp` with a callback calls. */
type TempDone = Parameters<Volume['mkdtemp']>[2];
/** The options of a `realpath`, or none. */
type RealOptions = Parameters<Volume['realpathSync']>[1];
/** What a `realpath` with a callback calls. */
type RealDone = Parameters<Volume['realpath']>[2];

/** A refusal of the folder that `mkdtemp` makes, by the call's own name. Any other error is as it is. */
function tempRefusal(error: unknown, prefix: string): unknown {
  const { code, syscall } = Object(error);
  return syscall === 'mkdir' ? createError(code, 'mkdtemp', `${prefix}${TEMP_END}`) : error;
}

/** Makes the folder of a `mkdtemp` its owner's alone, and gives its refusals by the call's name. */
export function correctTemp(volume: Volume, core: MemoryCore) {
  const { mkdtemp, mkdtempSync } = volume;
  const made = (path: string, options: TempOptions) => {
    core.getLinkOrThrow(path).getNode().perm = TEMP_PERM;
    return bufferToEncoding(Buffer.from(path), getDefaultOpts(options).encoding);
  };
  volume.mkdtempSync = (prefix, options) => {
    let path: string;
    try {
      path = mkdtempSync(prefix).toString();
    } catch (error) {
      throw tempRefusal(error, prefix);
    }
    return made(path, options);
  };
  volume.mkdtemp = (prefix: string, options: TempOptions | TempDone, done?: TempDone) => {
    const [asked, given] = typeof options === 'function' ? [undefined, options] : [options, done!];
    mkdtemp(prefix, (error, path) => {
      if (error) {
        given(Object(tempRefusal(error, prefix)));
        return;
      }
      // memfs types the path as text alone, and gives it as bytes where the options ask.
      given(null, Object(made(path!, asked)).valueOf());
    });
  };
}

/**
 * Refuses a path as node's own `realpath` does, which asks for each name on the way with `lstat`,
 * and where a link leads with `stat`. Does nothing where the path is there.
 */
function refuseUnreal(core: MemoryCore, path: string) {
  let real = '';
  for (const name of filenameToSteps(path, '/')) {
    const at = `${real}/${name}`;
    core.getLinkOrThrow(at, 'lstat');
    real = core.getResolvedLinkOrThrow(at, 'stat').getPath();
  }
}

/** Gives the refusals of `realpath` as node's. The system's own, `native`, names itself, as here. */
export function correctRealpath(volume: Volume, core: MemoryCore) {
  const { realpath, realpathSync } = volume;
  const sync = (path: Parameters<Volume['realpathSync']>[0], options?: RealOptions) => {
    refuseUnreal(core, pathToFilename(path));
    return realpathSync(path, options);
  };
  volume.realpathSync = Object.assign(sync, { native: realpathSync.native });
  const back = (
    path: Parameters<Volume['realpath']>[0],
    options: NonNullable<RealOptions> | RealDone,
    done?: RealDone,
  ) => {
    const [asked, given] = typeof options === 'function' ? [{}, options] : [options, done!];
    realpath(path, asked, (error, real) => {
      if (!error) {
        given(null, real);
        return;
      }
      try {
        refuseUnreal(core, pathToFilename(path));
      } catch (refused) {
        given(Object(refused));
      }
    });
  };
  volume.realpath = Object.assign(back, { native: realpath.native });
}
