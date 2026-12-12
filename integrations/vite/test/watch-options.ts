// Rollup's Chokidar suppresses changes to the same file within 50 ms. Keep the
// default 100 ms polling interval so a quick edit after a rebuild is delivered.
export const watchOptions = {
  buildDelay: 20,
  chokidar: { usePolling: process.platform === 'linux' }
};
