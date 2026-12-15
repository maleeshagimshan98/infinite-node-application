/* eslint-env node */
// Development ecosystem (`npm run dev:all`) — runs the TypeScript sources with tsx (`node --import tsx`), the same
// loader `npm run dev` / `npm run worker:dev` use: no build step, and no type check (run `npx tsc --noEmit` yourself).
// tsx resolves the `@/` aliases from tsconfig.json, found from the working directory, so start pm2 from the
// repository root. Each process loads .env.development itself (src/app/core/config/load-env.ts).
//
// TS_NODE_IGNORE: for a .ts entry, pm2 7 also registers ts-node when Node.js can't strip types itself (< 22.18), and
// ts-node would type-check tsx's output and stop the process. '.' makes ts-node skip every file and hand it back to
// tsx. (tsx's own CLI as the pm2 script avoids ts-node too, but on Windows its child process gets stopped by console
// Ctrl+C events.)
//
// pm2 restarts a process when a file under src/ changes. Only src/ is watched: the app writes to logs/ and storage/,
// and `npm run build` writes dist/, and none of them must restart the processes. A change to .env.development
// needs `npx pm2 restart ecosystem.dev.config.js`.
module.exports = {
  apps: [
    {
      name: 'infinite-node-application',
      script: './src/index.ts',
      interpreter: 'node',
      interpreter_args: '--import tsx',
      watch: ['src'],
      env: {
        NODE_ENV: 'development',
        TS_NODE_IGNORE: '.',
      },
    },
    {
      name: 'infinite-node-application-worker',
      script: './src/worker.ts',
      interpreter: 'node',
      interpreter_args: '--import tsx',
      watch: ['src'],
      env: {
        NODE_ENV: 'development',
        OTEL_SERVICE_NAME: 'infinite-node-application-worker',
        TS_NODE_IGNORE: '.',
      },
    },
  ],
};
