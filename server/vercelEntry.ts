import { createApp } from './app.ts';

/**
 * Source entry point bundled via esbuild into api/index.js for Vercel Functions.
 * Exports the shared Express app directly without calling app.listen().
 */
const app = createApp();

export default app;
