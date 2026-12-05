import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { ConflictError, DomainError, NotFoundError } from '../errors';

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: 'Validation failed', issues: err.issues });
  } else if (err instanceof DomainError) {
    res.status(422).json({ error: err.message, code: err.code });
  } else if (err instanceof ConflictError) {
    res.status(409).json({ error: err.message, server: err.serverState });
  } else if (err instanceof NotFoundError) {
    res.status(404).json({ error: err.message });
  } else {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
};
