import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { createAiRouter, type AiRoutesDependencies } from './aiRoutes.ts';

export interface CreateAppOptions {
  aiRoutes?: AiRoutesDependencies;
}

/**
 * Shared Express application factory for both local/AI Studio server execution
 * (server.ts) and Vercel Serverless Function execution (api/index.js built from
 * server/vercelEntry.ts).
 *
 * Intentionally excludes Vite dev middleware, static file serving, dotenv, and
 * app.listen() so serverless environments stay lean and side-effect free.
 */
export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');

  // Parse JSON payloads only for API routes with a strict size limit
  app.use('/api', express.json({ limit: '64kb' }));

  // Lightweight liveness probe
  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
  });

  // Mount server-side Gemini AI, classification, override, and admin routes
  app.use('/api', createAiRouter(options.aiRoutes));

  // Return structured JSON 404 for unknown /api routes so they never fall through to SPA index.html
  app.all('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.' });
  });
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Ensure API middleware errors (e.g., invalid JSON or oversized body) return JSON, never HTML
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err && typeof err === 'object') {
      const errorObj = err as { type?: string; status?: number; statusCode?: number };
      if (errorObj.type === 'entity.parse.failed' || errorObj.status === 400) {
        res.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }
      if (errorObj.type === 'entity.too.large' || errorObj.status === 413) {
        res.status(413).json({ error: 'Request payload exceeds allowed size.' });
        return;
      }
    }
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
