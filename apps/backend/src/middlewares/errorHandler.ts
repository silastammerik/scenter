import type { ErrorRequestHandler } from 'express';
import { HttpError, localizeDetails } from '@/lib/errors';

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: err.message,
      // Mensagens de schema Zod são keys de tradução (ver localizeDetails).
      details: err.details == null ? null : localizeDetails(err.details),
    });
    return;
  }
  console.error('[unhandled]', err);
  res.status(500).json({ error: 'Internal server error' });
};
