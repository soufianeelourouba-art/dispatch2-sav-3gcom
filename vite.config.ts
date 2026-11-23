import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {loadEnv, type Plugin} from 'vite';
import {defineConfig, configDefaults} from 'vitest/config';

/**
 * Local development only: serves the Vercel functions of api/ from the Vite dev server, with the
 * variables of .env.local (test project). Refuses to start them unless VITE_FIREBASE_ENV=test, so a
 * local run can never reach the production database.
 */
function localApi(env: Record<string, string>): Plugin {
  return {
    name: 'local-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const match = /^\/api\/([a-z0-9-]+)(?:\?|$)/.exec(req.url || '');
        if (!match) return next();
        try {
          if (env.VITE_FIREBASE_ENV !== 'test') throw new Error('API locale désactivée : VITE_FIREBASE_ENV=test requis dans .env.local');
          for (const [k, v] of Object.entries(env)) if (!(k in process.env)) process.env[k] = v;
          const mod = await server.ssrLoadModule(path.resolve(import.meta.dirname, `api/${match[1]}.ts`));
          const handler = mod[req.method || 'GET'];
          if (typeof handler !== 'function') {
            res.statusCode = 405;
            return res.end();
          }
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(chunk as Buffer);
          const request = new Request(`http://localhost${req.url}`, {
            method: req.method,
            headers: req.headers as Record<string, string>,
            body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
          });
          const response: Response = await handler(request);
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ error: (err as Error).message }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, '');
  return {
    plugins: [react(), tailwindcss(), localApi(env)],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    // The integration kit (reference prototypes, business data) is not part of the app
    test: {
      exclude: [...configDefaults.exclude, 'integration-kit/**'],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
