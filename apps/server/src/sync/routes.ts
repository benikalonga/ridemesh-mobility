import { Router } from 'express';
import { z } from 'zod';
import { pushRequestSchema } from '@ridemesh/shared';
import { ah, ctxOf } from '../http/context';
import { pull, push } from './engine';
import { registry } from './registry';

export const syncRouter = Router();

syncRouter.post(
  '/push',
  ah(async (req, res) => {
    const { mutations } = pushRequestSchema.parse(req.body);
    res.json({ results: await push(registry, mutations, ctxOf(res)) });
  }),
);

syncRouter.get(
  '/pull',
  ah(async (req, res) => {
    const { since, limit } = z
      .object({ since: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(1000).default(500) })
      .parse(req.query);
    res.json(await pull(since, ctxOf(res), limit));
  }),
);
