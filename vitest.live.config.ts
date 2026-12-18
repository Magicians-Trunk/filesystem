import { testGlobalSetup, testSetup } from '@magicians/config/vitest';
import { defineConfig } from 'vite-plus/test/config';

/**
 * The package's live checks (Testing Standards, Live checks), each a `*.live.ts` file in `live`. No
 * test run reads them, and CI runs none. `vp run live:check` in this folder runs them, and so does
 * `vp run live:check --project filesystem` at the root of The Trunk's repository, whose list names
 * this config. They run the sync worker in a thread of its own, on this computer's node.
 */
export default defineConfig({
  test: {
    name: 'filesystem',
    include: ['live/*.live.ts'],
    globalSetup: testGlobalSetup,
    setupFiles: testSetup,
  },
});
