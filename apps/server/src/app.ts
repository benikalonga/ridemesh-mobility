import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config';
import { pool } from './db/pool';
import { requestContext } from './http/context';
import { errorHandler } from './http/errorHandler';
import { domainRouter } from './routes';
import { syncRouter } from './sync/routes';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: config.CORS_ORIGIN.split(',').map((s) => s.trim()) }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'db_unavailable' });
    }
  });

  app.use('/api', requestContext);
  app.use('/api/sync', syncRouter);
  app.use('/api', domainRouter);
  app.use(errorHandler);
  return app;
}
