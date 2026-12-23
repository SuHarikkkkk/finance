import express from 'express';
import { pool } from './db.js';
import { toHttpError } from './errors.js';
import { wrap } from './wrap.js';
import { operationsRouter } from './modules/operations.js';
import { transfersRouter } from './modules/transfers.js';
import { creditCardsRouter } from './modules/creditCards.js';
import { depositsRouter } from './modules/deposits.js';
import { accountsRouter, articlesRouter } from './modules/accounts.js';
import { budgetRouter } from './modules/budget.js';
import { loansRouter } from './modules/loans.js';


export function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const origin = process.env.CORS_ORIGIN ?? '*';
  app.use((req, res, next) => {
    res.set({
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  app.get('/health', wrap(async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  }));

  app.use('/api/operations', operationsRouter);
  app.use('/api/transfers', transfersRouter);
  app.use('/api/credit-cards', creditCardsRouter);
  app.use('/api/deposits', depositsRouter);
  app.use('/api/accounts', accountsRouter);
  app.use('/api/articles', articlesRouter);
  app.use('/api/budget', budgetRouter);
  app.use('/api/loans', loansRouter);


  app.use((_req, res) => res.status(404).json({ error: 'Маршрут не найден' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Некорректный JSON' });
    }
    const e = toHttpError(err);
    if (e.status === 500) console.error(err);
    res.status(e.status).json({ error: e.message, details: e.details });
  });
  return app;
}
