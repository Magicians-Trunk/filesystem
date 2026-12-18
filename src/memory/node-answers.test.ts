import { describe, expect, it } from 'vite-plus/test';
import { bytesOf } from './node-answers.ts';

describe("memfs's answers in node's form", () => {
  it('gives a name as bytes, whichever form memfs gives it in', () => {
    expect(bytesOf('/a')).toEqual(new TextEncoder().encode('/a'));
    expect(bytesOf(Buffer.from('/a'))).toEqual(Buffer.from('/a'));
  });
});
