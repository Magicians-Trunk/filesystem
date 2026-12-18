import { constants } from 'node:os';
import { describe, expect, it } from 'vite-plus/test';
import { EISDIR_ERRNO } from './node-refusals.ts';

describe("the layer's refusals in node's form", () => {
  it("names the system's number for EISDIR as node gives it", () => {
    expect(EISDIR_ERRNO).toBe(constants.errno.EISDIR);
  });
});
