/**
 * A browser's folder that counts its steps: each call to the browser, on the folder's handle and on
 * each handle that it gives, such as a file's or a folder's in it. The sync worker shows the page
 * each step, so the page waits on as long as the worker is at work.
 */

/** What a handle that counts its steps holds, so a call to the browser takes the handle itself. */
const unstepped = new WeakMap<object, object>();

/** Whether a value is a handle of a browser's folder or file. */
const isHandle = (value: object) =>
  Reflect.get(value, 'kind') === 'directory' || Reflect.get(value, 'kind') === 'file';

/** Whether a value gives its items one at a time, as a folder's entries do. */
const isIterator = (value: object) => typeof Reflect.get(value, 'next') === 'function';

/** Whether a value is one item of an iterator: whether it is done, and the item. */
const isItem = (value: object) => 'done' in value && 'value' in value;

/** A value that the browser gave, with each handle in it counting its steps. */
function steppedValue(value: unknown, step: () => void): unknown {
  if (value instanceof Promise) {
    return value.then((settled: unknown) => {
      step();
      return steppedValue(settled, step);
    });
  }
  if (Array.isArray(value)) {
    return value.map((each: unknown) => steppedValue(each, step));
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (isItem(value)) {
    return { ...value, value: steppedValue(Reflect.get(value, 'value'), step) };
  }
  return isHandle(value) || isIterator(value) ? stepped(value, step) : value;
}

/** A value as the browser takes it: a handle that counts its steps is the handle it holds. */
const browserValue = (value: unknown) =>
  typeof value === 'object' && value !== null ? (unstepped.get(value) ?? value) : value;

/**
 * A handle, or an iterator of a folder's entries, that calls `step` at each call to the browser and
 * as each answer comes back. Each handle that it gives counts its steps too.
 */
export function stepped<Handle extends object>(handle: Handle, step: () => void): Handle {
  const counted = new Proxy(handle, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== 'function') {
        return value;
      }
      return (...args: unknown[]) => {
        step();
        return steppedValue(Reflect.apply(value, target, args.map(browserValue)), step);
      };
    },
  });
  unstepped.set(counted, handle);
  return counted;
}
