import { serve } from '@hono/node-server';
import { configService } from './services/config.js';
import { closeDatabase, initDatabase } from './db/index.js';
import { botGroupCoordinator } from './services/bot-group-coordinator.js';
import { realtimeServer } from './services/realtime.js';
import { pluginLoader } from './services/plugin-loader.js';

// Initialize the selected database and its schema before loading services/routes.
await initDatabase();

// Load non-secret settings from the selected database (environment values keep precedence).
await configService.loadFromDB();
configService.assertStartupConfiguration();

// Start the bot-group task coordinator.
await botGroupCoordinator.start();

// Start plugin loader BEFORE creating app so plugin routes are mounted
await pluginLoader.start();

// Import routes after database initialization so service singletons load persisted settings.
const { createApp } = await import('./app.js');
const app = createApp();

const PORT = configService.getServerPort();
const HOST = configService.get('HOST', '0.0.0.0');

const server = serve({
  fetch: app.fetch,
  port: PORT,
  hostname: HOST,
}, (info) => {
  console.log(`Server running on http://${HOST}:${info.port}`);
});

// Setup real-time WebSocket server
realtimeServer.setup(server);

// Close the selected persistence client after active work has stopped.
let shutdownPromise;
async function shutdown() {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    console.log('Shutting down...');
    botGroupCoordinator.stop();
    const results = await Promise.allSettled([pluginLoader.stop(), realtimeServer.close()]);
    for (const result of results) {
      if (result.status === 'rejected') console.error('Shutdown task failed:', result.reason?.message || result.reason);
    }
    await new Promise((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
    });
    await closeDatabase();
    process.exit(0);
  })().catch((error) => {
    console.error('Shutdown failed:', error);
    process.exit(1);
  });
  return shutdownPromise;
}

process.once('SIGINT', () => { void shutdown(); });
process.once('SIGTERM', () => { void shutdown(); });