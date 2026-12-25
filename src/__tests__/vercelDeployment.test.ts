import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';

async function withServer(
  handler: http.RequestListener,
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = await new Promise<http.Server>((resolve) => {
    const s = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address() as { port: number };
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Shared Express app (createApp) & Vercel serverless bundle', () => {
  it('serves GET /api/health as JSON 200 and returns JSON 404 for unknown /api routes', async () => {
    const app = createApp();
    await withServer(app, async (url) => {
      const healthRes = await fetch(`${url}/api/health`);
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers.get('content-type')).toMatch(/application\/json/i);
      expect(await healthRes.json()).toEqual({ status: 'ok' });

      const unknownGet = await fetch(`${url}/api/nonexistent-endpoint`);
      expect(unknownGet.status).toBe(404);
      expect(unknownGet.headers.get('content-type')).toMatch(/application\/json/i);
      expect(await unknownGet.json()).toEqual({ error: 'API route not found.' });

      const unknownPost = await fetch(`${url}/api/nonexistent-endpoint`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ test: true }),
      });
      expect(unknownPost.status).toBe(404);
      expect(unknownPost.headers.get('content-type')).toMatch(/application\/json/i);
      expect(await unknownPost.json()).toEqual({ error: 'API route not found.' });

      const bareApi = await fetch(`${url}/api`);
      expect(bareApi.status).toBe(404);
      expect(bareApi.headers.get('content-type')).toMatch(/application\/json/i);
      expect(await bareApi.json()).toEqual({ error: 'API route not found.' });

      const badJson = await fetch(`${url}/api/ai/suggest-category`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      });
      expect(badJson.status).toBe(400);
      expect(badJson.headers.get('content-type')).toMatch(/application\/json/i);
      expect(await badJson.json()).toEqual({ error: 'Invalid JSON request body.' });
    });
  });

  it('rejects unauthenticated requests with 401 across all protected routes on createApp()', async () => {
    const app = createApp({
      aiRoutes: {
        verifyCaller: async () => ({ ok: false, status: 401, error: 'Authentication required.' }),
      },
    });
    const protectedEndpoints: Array<{ method: string; path: string }> = [
      { method: 'POST', path: '/api/ai/suggest-category' },
      { method: 'POST', path: '/api/ai/attach-classification' },
      { method: 'GET', path: '/api/admin/ai/diagnostics' },
      { method: 'GET', path: '/api/admin/ai/pending' },
      { method: 'POST', path: '/api/admin/ai/smoke-test' },
      { method: 'GET', path: '/api/admin/tickets/ORB-2026-00001/classification' },
      { method: 'POST', path: '/api/admin/tickets/ORB-2026-00001/classification/retry' },
      { method: 'POST', path: '/api/admin/tickets/ORB-2026-00001/classification/reevaluate' },
      { method: 'POST', path: '/api/admin/tickets/ORB-2026-00001/classification/override' },
    ];

    await withServer(app, async (url) => {
      for (const ep of protectedEndpoints) {
        const res = await fetch(`${url}${ep.path}`, { method: ep.method });
        expect(res.status, `${ep.method} ${ep.path}`).toBe(401);
        expect(res.headers.get('content-type')).toMatch(/application\/json/i);
      }
    });
  });

  it('bundled api/index.js loads cleanly as ESM and serves /api/health, 401 auth guards, and JSON 404', async () => {
    const bundlePath = path.resolve(process.cwd(), 'api/index.js');
    expect(fs.existsSync(bundlePath)).toBe(true);

    const content = fs.readFileSync(bundlePath, 'utf8');
    expect(content).not.toMatch(/from\s+["']vite["']/);
    expect(content).not.toMatch(/from\s+["']dotenv/);
    expect(content).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
    expect(content).not.toMatch(/\.listen\(/);

    const mod = (await import('../../api/index.js')) as { default: http.RequestListener };
    expect(typeof mod.default).toBe('function');

    await withServer(mod.default, async (url) => {
      const healthRes = await fetch(`${url}/api/health`);
      expect(healthRes.status).toBe(200);
      expect(await healthRes.json()).toEqual({ status: 'ok' });

      const unauthRes = await fetch(`${url}/api/admin/ai/diagnostics`);
      expect(unauthRes.status).toBe(401);

      const unknownRes = await fetch(`${url}/api/unknown-vercel-route`);
      expect(unknownRes.status).toBe(404);
      expect(unknownRes.headers.get('content-type')).toMatch(/application\/json/i);
      expect(await unknownRes.json()).toEqual({ error: 'API route not found.' });
    });
  });

  it('vercel.json routes /api requests to /api/index before SPA fallback to /index.html', () => {
    const vercelConfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8')
    ) as {
      outputDirectory?: string;
      buildCommand?: string;
      rewrites?: Array<{ source: string; destination: string }>;
    };

    expect(vercelConfig.outputDirectory).toBe('dist');
    expect(vercelConfig.buildCommand).toBe('npm run build');
    expect(vercelConfig.rewrites).toBeDefined();

    const rewrites = vercelConfig.rewrites ?? [];
    const apiExactIdx = rewrites.findIndex((r) => r.source === '/api' && r.destination === '/api/index');
    const apiWildIdx = rewrites.findIndex(
      (r) => r.source === '/api/(.*)' && r.destination === '/api/index'
    );
    const spaIdx = rewrites.findIndex((r) => r.destination === '/index.html');

    expect(apiExactIdx).toBeGreaterThanOrEqual(0);
    expect(apiWildIdx).toBeGreaterThanOrEqual(0);
    expect(spaIdx).toBeGreaterThan(apiWildIdx);
    expect(rewrites[spaIdx].source).toContain('?!api/');
  });
});
