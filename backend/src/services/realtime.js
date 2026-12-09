import { WebSocketServer, WebSocket } from 'ws';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { getSessionFromCookieHeader, isSessionActive, sessionEvents } from '../middleware/session.js';
import { botLifecycleManager } from './bot-lifecycle.js';
import { configService } from './config.js';
import { botGroupCoordinator } from './bot-group-coordinator.js';

const DEFAULT_WS_ORIGINS = ['http://localhost:5173', 'http://localhost:3000', 'http://localhost:8081'];

export function isAllowedWebSocketOrigin(req) {
  const origin = req?.headers?.origin;
  if (!origin) return true; // Native clients do not send Origin; browsers always do.
  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }
  if (!['http:', 'https:'].includes(parsedOrigin.protocol) || parsedOrigin.origin === 'null') return false;

  const configuredOrigins = String(configService.get('CORS_ORIGINS', DEFAULT_WS_ORIGINS.join(',')))
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (configuredOrigins.includes(parsedOrigin.origin)) return true;

  const trustProxy = String(configService.get('TRUST_PROXY', 'false')).toLowerCase() === 'true';
  const forwardedProtocol = trustProxy
    ? String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase()
    : '';
  const protocol = forwardedProtocol || (req.socket?.encrypted ? 'https' : 'http');
  return parsedOrigin.protocol === `${protocol}:`
    && parsedOrigin.host.toLowerCase() === String(req.headers.host || '').toLowerCase();
}

// ============================================================
// Real-time WebSocket Handler
// ============================================================
export class RealtimeServer {
  constructor() {
    this.wss = null;
    this.clients = new Map(); // userId -> Set<ws>
    this.botClients = new Map(); // botId -> Set<ws>
    this.heartbeatTimer = null;
    this.sessionRevocationHandler = null;
  }

  setup(server) {
    this.wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

    this.wss.on('connection', (ws, req) => {
      if (!isAllowedWebSocketOrigin(req)) {
        ws.close(1008, 'Origin not allowed');
        return;
      }
      this.handleConnection(ws, req);
    });
    this.sessionRevocationHandler = ({ sessionId }) => {
      for (const clients of this.clients.values()) {
        for (const ws of clients) {
          if (ws.sessionId === sessionId && ws.readyState === WebSocket.OPEN) {
            ws.close(1008, 'Session ended');
          }
        }
      }
    };
    sessionEvents.on('revoked', this.sessionRevocationHandler);

    this.setupBotEventForwarding();
    this.setupScanEventForwarding();
    this.setupGroupEventForwarding();
    this.startHeartbeat();
    
    console.log('Realtime server initialized');
  }

  handleConnection(ws, req) {
    ws.isAlive = true;
    ws.subscribedBots = new Set();
    ws.subscribedGroups = new Set();
    ws.subscribedSwarms = ws.subscribedGroups; // Deprecated realtime-client alias.
    ws.userId = null;
    ws.sessionId = null;
    ws.sessionExpiresAt = 0;

    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('close', () => this.removeClient(ws));
    ws.on('error', (err) => {
      console.error('WebSocket error:', err.message);
      this.removeClient(ws);
    });
    ws.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid message format' }));
        return;
      }
      void this.handleMessage(ws, msg).catch((error) => {
        console.error('[Realtime] Message handling failed:', error.message);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'error', message: 'Request could not be completed' }));
        }
      });
    });

    const session = getSessionFromCookieHeader(req?.headers?.cookie || '');
    if (!session) {
      ws.close(1008, 'Authentication required');
      return;
    }
    ws.userId = session.id;
    ws.role = session.role;
    ws.sessionId = session.sessionId;
    ws.sessionExpiresAt = session.expiresAt;
    this.addClient(session.id, ws);
  }

  isConnectionActive(ws) {
    if (ws.readyState === WebSocket.OPEN
      && ws.userId
      && isSessionActive(ws.sessionId, ws.userId)
      && ws.sessionExpiresAt > Date.now()) return true;
    if (ws.readyState === WebSocket.OPEN) ws.close(1008, 'Session expired or revoked');
    this.removeClient(ws);
    return false;
  }

  async handleMessage(ws, msg) {
    if (!this.isConnectionActive(ws) || !msg || typeof msg.type !== 'string') {
      if (ws.readyState === WebSocket.OPEN) ws.close(1008, 'Authentication required');
      return;
    }

    const sendError = (message) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'error', message }));
    };

    switch (msg.type) {
      case 'auth':
        sendError('Identity is established by the authenticated session cookie.');
        break;

      case 'subscribe_bot': {
        const botId = typeof msg.botId === 'string' ? msg.botId : '';
        if (!botId || botId.length > 128) {
          sendError('A valid bot ID is required.');
          break;
        }
        const ownedBot = await db.select({ id: schema.bots.id })
          .from(schema.bots)
          .where(and(eq(schema.bots.id, botId), eq(schema.bots.userId, ws.userId)))
          .limit(1);
        if (!this.isConnectionActive(ws)) break;
        if (ownedBot.length === 0) {
          sendError('Bot not found.');
          break;
        }
        ws.subscribedBots.add(botId);
        this.addBotClient(botId, ws);
        const instance = botLifecycleManager.getBot(botId);
        if (instance) {
          ws.send(JSON.stringify({ type: 'bot:status', botId, data: instance.getStatus() }));
        }
        break;
      }

      case 'unsubscribe_bot': {
        const botId = typeof msg.botId === 'string' ? msg.botId : '';
        ws.subscribedBots.delete(botId);
        this.removeBotClient(botId, ws);
        break;
      }

      case 'subscribe_group':
      case 'subscribe_swarm': {
        const groupId = typeof msg.groupId === 'string'
          ? msg.groupId
          : typeof msg.swarmId === 'string' ? msg.swarmId : '';
        if (!groupId || groupId.length > 128) {
          sendError('A valid bot-group ID is required.');
          break;
        }
        const ownedGroup = await db.select({ id: schema.botGroups.id })
          .from(schema.botGroups)
          .where(and(eq(schema.botGroups.id, groupId), eq(schema.botGroups.userId, ws.userId)))
          .limit(1);
        if (!this.isConnectionActive(ws)) break;
        if (ownedGroup.length === 0) {
          sendError('Bot group not found.');
          break;
        }
        const subscriptions = ws.subscribedGroups ?? ws.subscribedSwarms;
        subscriptions?.add(groupId);
        break;
      }

      case 'unsubscribe_group':
      case 'unsubscribe_swarm': {
        const groupId = typeof msg.groupId === 'string'
          ? msg.groupId
          : typeof msg.swarmId === 'string' ? msg.swarmId : '';
        const subscriptions = ws.subscribedGroups ?? ws.subscribedSwarms;
        subscriptions?.delete(groupId);
        break;
      }

      case 'bot:command': {
        if (!['admin', 'operator'].includes(ws.role)) {
          sendError('Operator access required.');
          break;
        }
        const botId = typeof msg.botId === 'string' ? msg.botId : '';
        const command = typeof msg.command === 'string' ? msg.command.trim() : '';
        if (!botId || command.length < 1 || command.length > 256 || /[\r\n\u0000]/.test(command)) {
          sendError('A bot ID and a command of 1–256 characters are required.');
          break;
        }
        const ownedBot = await db.select({ id: schema.bots.id })
          .from(schema.bots)
          .where(and(eq(schema.bots.id, botId), eq(schema.bots.userId, ws.userId)))
          .limit(1);
        if (!this.isConnectionActive(ws)) break;
        if (ownedBot.length === 0) {
          sendError('Bot not found.');
          break;
        }
        const botInstance = botLifecycleManager.getBot(botId);
        if (!botInstance) {
          sendError('Bot is not running.');
          break;
        }
        botInstance.sendCommand(command);
        break;
      }

      case 'ping':
        ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
        break;

      default:
        sendError('Unsupported realtime message.');
    }
  }

  addClient(userId, ws) {
    if (!this.clients.has(userId)) {
      this.clients.set(userId, new Set());
    }
    this.clients.get(userId).add(ws);
  }

  removeClient(ws) {
    if (ws.userId && this.clients.has(ws.userId)) {
      this.clients.get(ws.userId).delete(ws);
      if (this.clients.get(ws.userId).size === 0) {
        this.clients.delete(ws.userId);
      }
    }

    for (const botId of ws.subscribedBots) {
      this.removeBotClient(botId, ws);
    }
  }

  addBotClient(botId, ws) {
    if (!this.botClients.has(botId)) {
      this.botClients.set(botId, new Set());
    }
    this.botClients.get(botId).add(ws);
  }

  removeBotClient(botId, ws) {
    if (this.botClients.has(botId)) {
      this.botClients.get(botId).delete(ws);
      if (this.botClients.get(botId).size === 0) {
        this.botClients.delete(botId);
      }
    }
  }

  // ============================================================
  // Bot Event Forwarding
  // ============================================================
  setupBotEventForwarding() {
    botLifecycleManager.on('bot:status', (data) => {
      this.broadcastToBotSubscribers(data.botId, {
        type: 'bot:status',
        botId: data.botId,
        data: { status: data.status },
      });
      this.broadcastToUser(data.userId, {
        type: 'bot:status_update',
        botId: data.botId,
        data: { status: data.status },
      });
    });

    botLifecycleManager.on('bot:health', (data) => {
      this.broadcastToBotSubscribers(data.botId, {
        type: 'bot:health',
        botId: data.botId,
        data: { health: data.health, food: data.food, saturation: data.saturation },
      });
    });

    botLifecycleManager.on('bot:position', (data) => {
      this.broadcastToBotSubscribers(data.botId, {
        type: 'bot:position',
        botId: data.botId,
        data: { x: data.x, y: data.y, z: data.z },
      });
    });

    botLifecycleManager.on('bot:inventory', (data) => {
      this.broadcastToBotSubscribers(data.botId, {
        type: 'bot:inventory',
        botId: data.botId,
        data: { items: data.items },
      });
    });

    botLifecycleManager.on('bot:error', (data) => {
      this.broadcastToBotSubscribers(data.botId, {
        type: 'bot:error',
        botId: data.botId,
        data: { error: data.error },
      });
      this.broadcastToUser(data.userId, {
        type: 'bot:error_update',
        botId: data.botId,
        data: { error: data.error },
      });
    });

    botLifecycleManager.on('bot:death', (data) => {
      this.broadcastToBotSubscribers(data.botId, {
        type: 'bot:death',
        botId: data.botId,
      });
      this.broadcastToUser(data.userId, {
        type: 'bot:death_update',
        botId: data.botId,
      });
    });
  }

  // ============================================================
  // Scan Event Forwarding
  // ============================================================
  setupScanEventForwarding() {
    botLifecycleManager.on('bot:scan_progress', (data) => {
      const botId = data.botId;
      const payload = { ...data };
      delete payload.botId;
      delete payload.userId;
      this.broadcastToBotSubscribers(botId, {
        type: 'scan-progress',
        botId,
        data: payload,
      });
    });

    botLifecycleManager.on('bot:scan_complete', (data) => {
      const { botId, userId, ...payload } = data;
      const message = { type: 'scan-complete', botId, data: payload };
      this.broadcastToBotSubscribers(botId, message);
      this.broadcastToUser(userId, message);
    });

    botLifecycleManager.on('bot:scan_error', (data) => {
      const { botId, userId, ...payload } = data;
      const message = { type: 'scan-error', botId, data: payload };
      this.broadcastToBotSubscribers(botId, message);
      this.broadcastToUser(userId, message);
    });

    botLifecycleManager.on('bot:scan_aborted', (data) => {
      const { botId, userId, ...payload } = data;
      const message = { type: 'scan-aborted', botId, data: payload };
      this.broadcastToBotSubscribers(botId, message);
      this.broadcastToUser(userId, message);
    });
  }

  // ============================================================
  // Bot Group Event Forwarding
  // ============================================================
  setupGroupEventForwarding() {
    const forwardGroupEvent = (eventName, canonicalType, legacyType, extraPayload = () => ({})) => {
      botGroupCoordinator.on(eventName, (data) => {
        const groupId = data.groupId ?? data.swarmId;
        if (typeof groupId !== 'string' || !groupId) return;
        const payload = { taskId: data.taskId, ...extraPayload(data) };
        const common = { userId: data.userId, data: payload };
        this.broadcastToGroupSubscribers(groupId, {
          ...common,
          type: canonicalType,
          groupId,
        });
        this.broadcastToGroupSubscribers(groupId, {
          ...common,
          type: legacyType,
          swarmId: groupId,
        });
      });
    };

    forwardGroupEvent('task:created', 'group:task_created', 'swarm:task_created');
    forwardGroupEvent('task:locked', 'group:task_locked', 'swarm:task_locked', ({ botId }) => ({ botId }));
    forwardGroupEvent('task:started', 'group:task_started', 'swarm:task_started', ({ botId }) => ({ botId }));
    forwardGroupEvent('task:completed', 'group:task_completed', 'swarm:task_completed');
    forwardGroupEvent('task:failed', 'group:task_failed', 'swarm:task_failed', ({ errorMessage }) => ({ errorMessage }));
    forwardGroupEvent('task:cancelled', 'group:task_cancelled', 'swarm:task_cancelled');
    forwardGroupEvent('task:released', 'group:task_released', 'swarm:task_released', ({ retryCount }) => ({ retryCount }));
  }

  // ============================================================
  // Broadcasting
  // ============================================================
  broadcastToBotSubscribers(botId, message) {
    const clients = this.botClients.get(botId);
    if (clients) {
      const msg = JSON.stringify(message);
      for (const ws of clients) {
        if (ws.subscribedBots.has(botId) && this.isConnectionActive(ws)) {
          ws.send(msg);
        }
      }
    }
  }

  broadcastToUser(userId, message) {
    if (!userId) return;
    const clients = this.clients.get(userId);
    if (!clients) return;
    const serialized = JSON.stringify(message);
    for (const ws of clients) {
      if (ws.userId === userId && this.isConnectionActive(ws)) ws.send(serialized);
    }
  }

  broadcastToGroupSubscribers(groupId, message) {
    const { userId, ...payload } = message;
    if (!userId) return;
    const clients = this.clients.get(userId);
    if (!clients) return;
    const serialized = JSON.stringify(payload);
    for (const ws of clients) {
      const groupSubscriptions = ws.subscribedGroups ?? ws.subscribedSwarms;
      if (ws.userId === userId && groupSubscriptions?.has(groupId) && this.isConnectionActive(ws)) {
        ws.send(serialized);
      }
    }
  }

  // Compatibility alias for existing realtime consumers and integrations.
  broadcastToSwarmSubscribers(swarmId, message) {
    return this.broadcastToGroupSubscribers(swarmId, message);
  }

  // ============================================================
  // Heartbeat
  // ============================================================
  startHeartbeat() {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      for (const clients of this.clients.values()) {
        for (const ws of clients) {
          if (!this.isConnectionActive(ws)) continue;
          if (!ws.isAlive) {
            ws.terminate();
            continue;
          }
          ws.isAlive = false;
          ws.ping();
        }
      }
    }, 30000);
    this.heartbeatTimer.unref?.();
  }

  async close() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    if (this.sessionRevocationHandler) {
      sessionEvents.off('revoked', this.sessionRevocationHandler);
      this.sessionRevocationHandler = null;
    }

    const webSocketServer = this.wss;
    this.wss = null;
    if (!webSocketServer) return;
    for (const socket of webSocketServer.clients) socket.terminate();
    await new Promise((resolve, reject) => {
      webSocketServer.close((error) => error ? reject(error) : resolve());
    });
    this.clients.clear();
    this.botClients.clear();
  }

  getSubscribedGroupCount() {
    return new Set(
      Array.from(this.clients.values())
        .flatMap((clients) => Array.from(clients).flatMap((ws) => {
          const subscriptions = ws.subscribedGroups ?? ws.subscribedSwarms;
          return subscriptions ? Array.from(subscriptions) : [];
        })),
    ).size;
  }

  getStats() {
    let totalClients = 0;
    for (const clients of this.clients.values()) {
      totalClients += clients.size;
    }
    
    return {
      totalClients,
      subscribedBots: this.botClients.size,
      subscribedGroups: this.getSubscribedGroupCount(),
      // Retained response property for older realtime dashboards.
      subscribedSwarms: this.getSubscribedGroupCount(),
    };
  }
}

export const realtimeServer = new RealtimeServer();