import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { serveStatic } from '@hono/node-server/serve-static';
import { requireAdmin, requireAuth, sessionMiddleware } from './middleware/session.js';
import { authRoutes } from './routes/auth.js';
import { storageScanRoutes } from './routes/storage-scans.js';
import { managementRoutes } from './routes/management.js';
import { pluginRoutes } from './routes/plugins.js';
import { pluginUIRoutes } from './routes/plugin-ui.js';
import { pluginStoreRoutes } from './routes/plugin-store.js';
import { analyticsRoutes } from './routes/analytics.js';
import { pluginAPI } from './services/plugin-api.js';
import { configService } from './services/config.js';
import { securityHeaders } from './middleware/security-headers.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DIST_PATH = join(__dirname, '../../frontend/dist');

export function rewriteFrontendRequestPath(requestPath) {
  if (
    requestPath === '/api'
    || requestPath.startsWith('/api/')
    || requestPath === '/ws'
    || requestPath.startsWith('/ws/')
  ) {
    return requestPath;
  }
  if (requestPath === '/' || !/\/[^/]*\.[^/]+$/.test(requestPath)) {
    return '/index.html';
  }
  return requestPath;
}

export function createApp() {
  const app = new Hono();
  
  const corsOrigins = String(configService.get('CORS_ORIGINS', 'http://localhost:5173,http://localhost:3000,http://localhost:8081'))
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  
  app.onError((error, c) => {
    console.error(`[HTTP] ${c.req.method} ${c.req.path} failed:`, error);
    return c.json({ error: 'Internal server error' }, 500);
  });

  app.use('*', logger());
  app.use('*', securityHeaders);
  app.use('*', cors({
    origin: corsOrigins,
    credentials: true,
  }));
  
  app.use('*', sessionMiddleware);
  
  app.get('/api/health', (c) => c.json({ status: 'ok', timestamp: Date.now() }));
  
  app.route('/api/auth', authRoutes);
  app.route('/api/analytics', analyticsRoutes);
  app.route('/api/storage', storageScanRoutes);
  // Deprecated public alias retained for clients deployed before the storage
  // routes received a product-level name.
  app.route('/api/chests', storageScanRoutes);
  app.route('/api/management', managementRoutes);
  // Preserve the original API prefix for existing clients and bookmarks.
  app.route('/api/fleet', managementRoutes);
  
  // Plugin management routes
  app.route('/api/plugins', pluginRoutes);

  // Plugin UI registry routes
  app.route('/api/plugin-ui', pluginUIRoutes);

  // Plugin store routes
  app.route('/api/plugin-store', pluginStoreRoutes);
  
  // Plugin API reads are available to signed-in users; writes are restricted
  // to administrators, including routes supplied by third-party plugins.
  const requirePluginWriteAdmin = async (c, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return next();
    return requireAdmin(c, next);
  };
  for (const [pluginId, ctx] of pluginAPI.contexts) {
    const pluginPath = `/api/plugins/${pluginId}`;
    app.use(pluginPath, requireAuth, requirePluginWriteAdmin);
    app.use(`${pluginPath}/*`, requireAuth, requirePluginWriteAdmin);
    app.route(pluginPath, ctx.app);
    console.log(`[App] Mounted routes for plugin: ${pluginId}`);
  }
  
  app.get('*', serveStatic({
    root: DIST_PATH,
    rewriteRequestPath: rewriteFrontendRequestPath,
  }));
  
  return app;
}