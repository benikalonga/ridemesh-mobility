import { createApp } from './app';
import { config } from './config';
import { pool } from './db/pool';

const server = createApp().listen(config.PORT, () => {
  console.log(`Ridemesh API listening on http://localhost:${config.PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => {
      void pool.end().finally(() => process.exit(0));
    });
  });
}
