import { Hono } from 'hono';
import { requireAuth, requireOperator } from '../middleware/session.js';
import { db, schema } from '../db/index.js';
import { eq, and, or, isNull } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { normalizeItemName, validatePlayerName, validateTargetCoordinates } from '../services/delivery-logic.js';
import { botLifecycleManager } from '../services/bot-lifecycle.js';
import { botGroupCoordinator } from '../services/bot-group-coordinator.js';
import { TradingService } from '../services/trading-service.js';
import { deliveryEngine } from '../services/delivery-engine.js';
import { configService } from '../services/config.js';
import { credentialVault } from '../security/credential-vault.js';
import mc from 'minecraft-protocol';

const LEGACY_CHEST_OWNER_ID = 'legacy-admin';

const requireAdmin = async (c, next) => {
  const session = c.get('session');
  if (!session?.authenticated || session.role !== 'admin') {
    return c.json({ error: 'Admin access required' }, 403);
  }
  return next();
};

async function findOwnedBot(userId, botId) {
  const rows = await db.select().from(schema.bots).where(and(
    eq(schema.bots.id, botId),
    eq(schema.bots.userId, userId),
  ));
  return rows[0] || null;
}

async function findOwnedServer(userId, serverId) {
  const rows = await db.select().from(schema.servers).where(and(
    eq(schema.servers.id, serverId),
    eq(schema.servers.userId, userId),
  ));
  return rows[0] || null;
}

async function findOwnedGroup(userId, groupId) {
  const rows = await db.select().from(schema.botGroups).where(and(
    eq(schema.botGroups.id, groupId),
    eq(schema.botGroups.userId, userId),
  ));
  return rows[0] || null;
}

function botServerBindingError(bot, serverId) {
  if (!bot) return null;
  if ((bot.serverId || null) !== (serverId || null)) {
    return 'A bot-specific chest must use the bot\'s assigned server. Assign a server to this bot first.';
  }
  return null;
}

function publicBotRecord(bot) {
  const { passwordEncrypted, authPassword, ...safeBot } = bot;
  const groupId = safeBot.groupId ?? safeBot.swarmId ?? null;
  return { ...safeBot, groupId, swarmId: groupId };
}

function publicTaskRecord(task) {
  const groupId = task.groupId ?? task.swarmId ?? null;
  return { ...task, groupId, swarmId: groupId };
}

function parseBoundedInteger(value, label, minimum, maximum) {
  const text = typeof value === 'string' ? value.trim() : null;
  const number = typeof value === 'number'
    ? value
    : text && /^-?\d+$/.test(text) ? Number(text) : NaN;
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) {
    throw new Error(`${label} must be a whole number from ${minimum} to ${maximum}.`);
  }
  return number;
}

export const managementRoutes = new Hono();
const groupRoutes = new Hono();

// Wire up trade request handling for all bots
const tradingService = new TradingService(botLifecycleManager);

function wireBotEvents(bot) {
  if (bot._eventsWired) return;
  bot._eventsWired = true;
  const getDeliveryConfig = () => bot.deliveryConfig || deliveryEngine.getConfig();

  bot.on('item_taken', async (data) => {
    if (!data?.chestId || !data?.playerName) return;
    try {
      const { chestRuleEngine } = await import('../services/chest-rule-engine.js');
      await chestRuleEngine.recordClaim(bot.id, data.playerName, data.chestId);
    } catch (error) {
      console.error('[Trade] Could not record successful kit claim:', error.message);
    }
  });

  bot.on('chat_command_error', (data) => {
    if (data?.username && data?.error) bot.sendCommand(`/w ${data.username} ${data.error}`);
  });

  bot.on('chat_command_help', async (data) => {
    try {
      const { whitelistService } = await import('../services/whitelist-service.js');
      const userRole = await whitelistService.getRole(bot.id, data.username);
      const deliveryCfg = getDeliveryConfig();

      bot.sendCommand(`/w ${data.username} === MDB KIT BOT HELP ===`);
      bot.sendCommand(`/w ${data.username} Your Role: [${userRole.toUpperCase()}] | Mode: ${deliveryCfg.DELIVERY_MODE || 'TPA'}`);
      bot.sendCommand(`/w ${data.username} Commands:`);
      bot.sendCommand(`/w ${data.username} • !help - Show command menu`);
      bot.sendCommand(`/w ${data.username} • !list - View available kits`);
      bot.sendCommand(`/w ${data.username} • !kit <name> [X Z] - Order kit delivery`);
      bot.sendCommand(`/w ${data.username} • !role - Check your whitelist role`);
      bot.sendCommand(`/w ${data.username} • !mode - Show delivery status & settings`);
      if (userRole === 'admin') {
        bot.sendCommand(`/w ${data.username} Admin Cmds: !wlist add/remove/list <player> [role] | !resetcd <player> [kit]`);
      }
    } catch (err) {
      console.error('[ChatCommand] Error sending help:', err.message);
    }
  });

  bot.on('chat_command_role', async (data) => {
    try {
      const { whitelistService } = await import('../services/whitelist-service.js');
      const userRole = await whitelistService.getRole(bot.id, data.username);
      const isWlisted = await whitelistService.isWhitelisted(bot.id, data.username);
      bot.sendCommand(`/w ${data.username} Role: ${userRole.toUpperCase()} | Whitelisted: ${isWlisted ? 'YES' : 'NO'}`);
    } catch (err) {
      console.error('[ChatCommand] Error checking role:', err.message);
    }
  });

  bot.on('chat_command_mode', async (data) => {
    try {
      const deliveryCfg = getDeliveryConfig();
      bot.sendCommand(`/w ${data.username} DeliveryMode: ${deliveryCfg.DELIVERY_MODE || 'TPA'} | CoordMode: ${deliveryCfg.TARGET_COORD_MODE || 'USER'} | Action: ${deliveryCfg.POST_DELIVERY_ACTION || 'FLY_HOME'} | Whitelist: ${deliveryCfg.WHITELIST_ENABLED ? 'ENABLED' : 'DISABLED'}`);
    } catch (err) {
      console.error('[ChatCommand] Error checking mode:', err.message);
    }
  });

  bot.on('chat_command_wlist', async (data) => {
    try {
      const { whitelistService } = await import('../services/whitelist-service.js');
      const senderRole = await whitelistService.getRole(bot.id, data.username);
      if (senderRole !== 'admin') {
        bot.sendCommand(`/w ${data.username} Permission Denied: Admin role required to manage whitelist.`);
        return;
      }

      if (data.subcmd === 'list') {
        const all = await whitelistService.listForBot(bot.id);
        const listStr = all.map(p => `${p.playerName} (${p.role})`).join(', ');
        bot.sendCommand(`/w ${data.username} Whitelist (${all.length}): ${listStr || 'Empty'}`);
      } else if (data.subcmd === 'add' && data.targetPlayer) {
        const role = data.role === 'admin' || data.role === 'vip' ? data.role : 'normal';
        await whitelistService.addPlayer(bot.id, data.targetPlayer, role, data.username);
        bot.sendCommand(`/w ${data.username} Added ${data.targetPlayer} to whitelist as [${role.toUpperCase()}].`);
      } else if (data.subcmd === 'remove' && data.targetPlayer) {
        await whitelistService.removePlayer(bot.id, data.targetPlayer);
        bot.sendCommand(`/w ${data.username} Removed ${data.targetPlayer} from whitelist.`);
      } else {
        bot.sendCommand(`/w ${data.username} Usage: !wlist add <player> [admin|vip|normal] OR !wlist remove <player> OR !wlist list`);
      }
    } catch (err) {
      console.error('[ChatCommand] Error in !wlist:', err.message);
    }
  });

  bot.on('chat_command_resetcd', async (data) => {
    try {
      const { whitelistService } = await import('../services/whitelist-service.js');
      const { chestRuleEngine } = await import('../services/chest-rule-engine.js');
      const senderRole = await whitelistService.getRole(bot.id, data.username);
      if (senderRole !== 'admin') {
        bot.sendCommand(`/w ${data.username} Permission Denied: Admin role required to reset cooldowns.`);
        return;
      }

      let chestId = null;
      if (data.kitName) {
        const chest = await db.query.chestLocations.findFirst({
          where: and(
            eq(schema.chestLocations.botId, bot.id),
            eq(schema.chestLocations.name, data.kitName)
          ),
        });
        if (chest) {
          chestId = chest.id;
        }
      }

      await chestRuleEngine.resetCooldowns(bot.id, data.targetPlayer, chestId);
      bot.sendCommand(`/w ${data.username} Reset cooldowns for ${data.targetPlayer}${data.kitName ? ' on kit ' + data.kitName : ''}.`);
    } catch (err) {
      console.error('[ChatCommand] Error in !resetcd:', err.message);
    }
  });

  bot.on('chat_command_list', async (data) => {
    try {
      const { whitelistService } = await import('../services/whitelist-service.js');
      const deliveryCfg = getDeliveryConfig();
      if (deliveryCfg.WHITELIST_ENABLED) {
        const isWlisted = await whitelistService.isWhitelisted(bot.id, data.username);
        if (!isWlisted) {
          bot.sendCommand(`/w ${data.username} Permission Denied: You are not whitelisted on this bot.`);
          return;
        }
      }

      const items = await tradingService.getAvailableItems(bot.id);
      const names = items.map(i => i.name).filter(Boolean).join(', ');
      const msg = 'Available kits: ' + (names || 'None');
      if (data.username) {
        bot.sendCommand('/w ' + data.username + ' ' + msg);
      } else {
        bot.sendCommand(msg);
      }
    } catch (err) {
      console.error('[ChatCommand] Error listing kits:', err.message);
    }
  });

  bot.on('trade_request', async (tradeData) => {
    const targetChestName = tradeData.chestName || tradeData.itemName;
    const playerName = tradeData.playerName;
    console.log(`[Trade] ${bot.name}: ${playerName || 'unknown player'} requested ${targetChestName || 'an unnamed kit'}`);
    try {
      if (!playerName) throw new Error('A valid Minecraft username is required.');
      validatePlayerName(playerName);
      const { whitelistService } = await import('../services/whitelist-service.js');
      const { chestRuleEngine } = await import('../services/chest-rule-engine.js');
      const deliveryCfg = getDeliveryConfig();

      if (deliveryCfg.WHITELIST_ENABLED && !(await whitelistService.isWhitelisted(bot.id, playerName))) {
        bot.sendCommand(`/w ${playerName} Permission denied: you are not whitelisted on this bot.`);
        return;
      }

      const chest = await tradingService.findChestByName(bot.id, targetChestName);
      if (!chest) {
        bot.sendCommand(`/w ${playerName} Kit "${targetChestName}" was not found.`);
        return;
      }
      const access = await chestRuleEngine.validateAccess(bot.id, playerName, chest);
      if (!access.allowed) {
        bot.sendCommand(`/w ${playerName} ${access.reason}`);
        return;
      }

      const options = {
        targetX: tradeData.targetX,
        targetZ: tradeData.targetZ,
        hasExplicitCoords: tradeData.hasExplicitCoords === true,
      };
      const result = await tradingService.fulfillOrder(
        bot.id,
        playerName,
        chest.name,
        tradeData.count || 1,
        options,
      );
      if (!result.success) bot.sendCommand(`/w ${playerName} ${result.error}`);
    } catch (error) {
      console.error('[Trade] Error fulfilling order:', error.message);
      if (playerName) bot.sendCommand(`/w ${playerName} Delivery request failed: ${error.message}`);
    }
  });

  bot.on('scan_complete', async (scanData) => {
    console.log('[Scan] Bot ' + bot.name + ' completed scan, found ' + scanData.found + ' chests');
    try {
      const { saveScanResultsToDb } = await import('../utils/chest-helpers.js');
      await saveScanResultsToDb(bot, scanData, scanData?.radius ?? 32);
      console.log('[Scan] Saved & de-duplicated ' + scanData.chests.length + ' chests for bot ' + bot.name);
    } catch (err) {
      console.error('[Scan] Error saving scan results:', err.message);
    }
  });

  bot.on('scan_error', (err) => {
    console.error('[Scan] Bot ' + bot.name + ' scan error:', err.error);
  });
}

botLifecycleManager.on('bot:status', async ({ botId, userId, status }) => {
  try {
    const updates = status === 'OFFLINE' ? { status } : { status, lastSeen: new Date() };
    await db.update(schema.bots)
      .set(updates)
      .where(and(eq(schema.bots.id, botId), eq(schema.bots.userId, userId)));
  } catch (error) {
    console.error(`[BotLifecycle] Could not persist status for ${botId}:`, error.message);
  }
});

botLifecycleManager.on('bot:spawned', async (data) => {
  const bot = botLifecycleManager.getBot(data.botId);
  if (bot) {
    wireBotEvents(bot);

    // The legacy file is shared and unowned; never copy it into a regular tenant's inventory.
    if (bot.userId !== LEGACY_CHEST_OWNER_ID) return;

    // Auto-seed chestData.json for the reserved legacy administrator only.
    try {
      const fs = await import('fs');
      const path = await import('path');

      const possiblePaths = [
        path.join(process.cwd(), 'chestData.json'),
        path.join(process.cwd(), '../chestData.json'),
        '/root/minecraft-kit-bot/chestData.json'
      ];

      let chestDataStr = null;
      for (const p of possiblePaths) {
        if (fs.existsSync(p)) {
          chestDataStr = await fs.promises.readFile(p, 'utf8');
          break;
        }
      }

      if (chestDataStr) {
        const chestData = JSON.parse(chestDataStr);
        for (const [key, val] of Object.entries(chestData)) {
          const existing = await db.query.chestLocations.findFirst({
            where: and(
              eq(schema.chestLocations.botId, bot.id),
              eq(schema.chestLocations.name, key)
            )
          });

          if (!existing) {
            await db.insert(schema.chestLocations).values({
              id: randomUUID(),
              userId: bot.userId,
              botId: bot.id,
              name: key,
              x: val.x,
              y: val.y,
              z: val.z,
              itemName: val.item,
              itemCount: 1,
              status: 'active',
              createdAt: new Date(),
            });
            console.log(`[Seed] Seeded chest ${key} for bot ${bot.name}`);
          }
        }
      }
    } catch (e) {
      console.error('[Seed] Error seeding chestData.json', e.message);
    }
  }
});

// Wire up any already-running bots
for (const [id, bot] of botLifecycleManager.bots) {
  wireBotEvents(bot);
}

// ============================================================
// App Settings (must be before /:id routes)
// ============================================================
managementRoutes.get('/settings', requireAuth, requireAdmin, (c) => {
  return c.json(configService.getPublicSettings());
});

managementRoutes.put('/settings', requireAuth, requireAdmin, async (c) => {
  let body;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid settings data.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Invalid settings data.' }, 400);
  try {
    await configService.updateConfig(body);
    return c.json({ success: true, settings: configService.getPublicSettings() });
  } catch (error) {
    return c.json({ error: error.message }, 400);
  }
});

managementRoutes.get('/settings/bot', requireAuth, requireAdmin, (c) => {
  return c.json({
    IP: configService.getDefaultMinecraftHost(),
    PORT: configService.getDefaultMinecraftPort(),
    VERSION: configService.getDefaultMinecraftVersion(),
  });
});

// ============================================================
// Server Management
// ============================================================
managementRoutes.get('/servers', requireAuth, async (c) => {
  const user = c.get('session');
  const servers = await db.select()
    .from(schema.servers)
    .where(eq(schema.servers.userId, user.id));
  return c.json(servers);
});

managementRoutes.post('/servers', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  let body;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid server data.' }, 400); }
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const host = typeof body?.host === 'string' ? body.host.trim() : '';
  let port;
  try { port = parseBoundedInteger(body?.port ?? 25565, 'Server port', 1, 65535); }
  catch (error) { return c.json({ error: error.message }, 400); }
  const version = typeof body?.version === 'string' ? body.version.trim() : '1.17';
  const authType = String(body?.authType || 'offline').toLowerCase();
  if (!name || name.length > 80 || !host || host.length > 253) return c.json({ error: 'Server name and host are required.' }, 400);
  if (!version || version.length > 32 || !['offline', 'microsoft', 'mojang'].includes(authType)) {
    return c.json({ error: 'Server version or authentication type is invalid.' }, 400);
  }

  const serverId = randomUUID();
  await db.insert(schema.servers).values({
    id: serverId,
    userId: user.id,
    name,
    host,
    port,
    version,
    authType,
    createdAt: new Date(),
  });

  return c.json({ id: serverId, success: true }, 201);
});

managementRoutes.put('/servers/:id', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const serverId = c.req.param('id');
  if (!(await findOwnedServer(user.id, serverId))) return c.json({ error: 'Server not found.' }, 404);
  let body;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid server data.' }, 400); }

  const updates = {};
  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 80) return c.json({ error: 'Invalid server name.' }, 400);
    updates.name = body.name.trim();
  }
  if (body.host !== undefined) {
    if (typeof body.host !== 'string' || !body.host.trim() || body.host.trim().length > 253) return c.json({ error: 'Invalid server host.' }, 400);
    updates.host = body.host.trim();
  }
  if (body.port !== undefined) {
    try { updates.port = parseBoundedInteger(body.port, 'Server port', 1, 65535); }
    catch (error) { return c.json({ error: error.message }, 400); }
  }
  if (body.version !== undefined) {
    if (typeof body.version !== 'string' || !body.version.trim() || body.version.trim().length > 32) return c.json({ error: 'Invalid server version.' }, 400);
    updates.version = body.version.trim();
  }
  if (body.authType !== undefined) {
    const authType = String(body.authType).toLowerCase();
    if (!['offline', 'microsoft', 'mojang'].includes(authType)) return c.json({ error: 'Invalid authentication type.' }, 400);
    updates.authType = authType;
  }
  if (Object.keys(updates).length === 0) return c.json({ error: 'No supported server fields were provided.' }, 400);

  await db.update(schema.servers)
    .set(updates)
    .where(and(eq(schema.servers.id, serverId), eq(schema.servers.userId, user.id)));
  return c.json({ success: true });
});

managementRoutes.delete('/servers/:id', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const serverId = c.req.param('id');
  const server = await findOwnedServer(user.id, serverId);
  if (!server) return c.json({ error: 'Server not found.' }, 404);

  const assignedBots = await db.select({ id: schema.bots.id }).from(schema.bots).where(and(
    eq(schema.bots.serverId, serverId),
    eq(schema.bots.userId, user.id),
  ));
  if (assignedBots.length > 0) {
    return c.json({ error: 'Delete the bots assigned to this server before deleting the server.' }, 409);
  }

  await db.delete(schema.servers).where(and(
    eq(schema.servers.id, serverId),
    eq(schema.servers.userId, user.id),
  ));
  return c.json({ success: true, stoppedBots: assignedBots.length });
});

// ============================================================
// Bot Management
// ============================================================
managementRoutes.get('/bots', requireAuth, async (c) => {
  const user = c.get('session');
  const bots = await db.select()
    .from(schema.bots)
    .where(eq(schema.bots.userId, user.id));

  // Enrich with live status
  const enrichedBots = bots.map(bot => {
    const instance = botLifecycleManager.getBot(bot.id);
    return {
      ...publicBotRecord(bot),
      liveStatus: instance ? instance.getStatus() : null,
    };
  });

  return c.json(enrichedBots);
});

managementRoutes.post('/bots', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid bot data.' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Invalid bot data.' }, 400);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const serverHost = typeof body.serverHost === 'string' ? body.serverHost.trim() : '';
  const authMode = String(body.authMode || 'ONLINE').toUpperCase();
  const serverId = body.serverId == null || body.serverId === '' ? null : body.serverId;
  const groupId = body.groupId ?? body.swarmId ?? null;
  let serverPort;
  try { serverPort = parseBoundedInteger(body.serverPort ?? 25565, 'Server port', 1, 65535); }
  catch (error) { return c.json({ error: error.message }, 400); }
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)
    || !username || username.length > 254 || /[\u0000-\u001f\u007f]/.test(username)) {
    return c.json({ error: 'Bot name and username are required and must not contain control characters.' }, 400);
  }
  if ((serverId !== null && typeof serverId !== 'string') || (groupId !== null && typeof groupId !== 'string')) {
    return c.json({ error: 'Server and group IDs must be strings.' }, 400);
  }
  if (!serverId && (!serverHost || serverHost.length > 253 || /[\s\u0000-\u001f\u007f]/.test(serverHost))) {
    return c.json({ error: 'A valid server host is required.' }, 400);
  }
  if (!['ONLINE', 'OFFLINE'].includes(authMode)) {
    return c.json({ error: 'Authentication mode must be ONLINE or OFFLINE.' }, 400);
  }
  if (serverId && !(await findOwnedServer(user.id, serverId))) {
    return c.json({ error: 'Server not found.' }, 404);
  }
  if (groupId && !(await findOwnedGroup(user.id, groupId))) {
    return c.json({ error: 'Bot group not found.' }, 404);
  }
  const authPassword = body.authPassword == null ? null : body.authPassword;
  const password = body.password == null ? null : body.password;
  if ((authPassword !== null && (typeof authPassword !== 'string' || authPassword.length > 512 || /[\r\n\u0000]/.test(authPassword)))
    || (password !== null && (typeof password !== 'string' || password.length > 512 || /[\r\n\u0000]/.test(password)))) {
    return c.json({ error: 'Authentication passwords must be single-line strings of at most 512 characters.' }, 400);
  }
  if (body.serverVersion !== undefined && (typeof body.serverVersion !== 'string' || body.serverVersion.trim().length > 32)) {
    return c.json({ error: 'Server version must be a string of at most 32 characters.' }, 400);
  }

  const botId = randomUUID();
  await db.insert(schema.bots).values({
    id: botId,
    userId: user.id,
    serverId,
    groupId,
    name,
    username,
    passwordEncrypted: credentialVault.encrypt(password),
    serverHost: serverId ? null : serverHost || null,
    serverPort,
    serverVersion: typeof body.serverVersion === 'string' ? body.serverVersion.trim() || 'auto' : 'auto',
    authMode,
    authPassword: credentialVault.encrypt(authPassword),
    status: 'OFFLINE',
    createdAt: new Date(),
  });

  return c.json({ id: botId, groupId, swarmId: groupId, success: true }, 201);
});

managementRoutes.post('/bots/:id/start', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const botId = c.req.param('id');

  // Get bot from database
  const bots = await db.select()
    .from(schema.bots)
    .where(and(
      eq(schema.bots.id, botId),
      eq(schema.bots.userId, user.id)
    ));

  if (bots.length === 0) {
    return c.json({ error: 'Bot not found' }, 404);
  }

  const bot = bots[0];

  // Get server config - either from assigned server or direct fields
  let serverConfig;

  if (bot.serverId) {
    // Legacy: use assigned server
    const servers = await db.select()
      .from(schema.servers)
      .where(and(eq(schema.servers.id, bot.serverId), eq(schema.servers.userId, user.id)));

    if (servers.length === 0) {
      return c.json({ error: 'Server not found' }, 404);
    }
    const server = servers[0];
    serverConfig = {
      name: server.name,
      host: server.host,
      port: server.port,
      version: server.version,
      authType: server.authType,
      authMode: bot.authMode,
      authPassword: credentialVault.decrypt(bot.authPassword),
      password: credentialVault.decrypt(bot.passwordEncrypted),
    };
  } else if (bot.serverHost) {
    // New: use direct server fields
    serverConfig = {
      name: bot.name + ' Server',
      host: bot.serverHost,
      port: bot.serverPort || 25565,
      version: bot.serverVersion || 'auto',
      authType: bot.authMode === 'OFFLINE' ? 'offline' : 'microsoft',
      authMode: bot.authMode,
      authPassword: credentialVault.decrypt(bot.authPassword),
      password: credentialVault.decrypt(bot.passwordEncrypted),
    };
  } else {
    return c.json({ error: 'Bot has no server configured. Set server host directly or assign a server.' }, 400);
  }

  // Start the bot
  try {
    // Auto-detect server version if set to 'auto'
    let detectedVersion = serverConfig.version;
    if (!detectedVersion || detectedVersion === 'auto') {
      try {
        detectedVersion = await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Version detection timeout')), 10000);
          const client = mc.createClient({
            host: serverConfig.host,
            port: serverConfig.port,
            username: 'VersionCheck',
          });
          client.on('login', () => {
            clearTimeout(timeout);
            const v = client.version;
            client.end();
            resolve(v);
          });
          client.on('error', (e) => { clearTimeout(timeout); reject(e); });
        });
      } catch (e) {
        detectedVersion = '1.20.4';
      }
      // Save detected version back to DB
      await db.update(schema.bots)
        .set({ serverVersion: detectedVersion })
        .where(and(eq(schema.bots.id, botId), eq(schema.bots.userId, user.id)));
    }

    const serverChestCondition = bot.serverId
      ? or(isNull(schema.chestLocations.serverId), eq(schema.chestLocations.serverId, bot.serverId))
      : isNull(schema.chestLocations.serverId);
    const storageChests = await db.select()
      .from(schema.chestLocations)
      .where(and(
        eq(schema.chestLocations.userId, user.id),
        or(eq(schema.chestLocations.botId, bot.id), isNull(schema.chestLocations.botId)),
        eq(schema.chestLocations.status, 'active'),
        serverChestCondition,
      ));

    await db.update(schema.bots)
      .set({ status: 'OFFLINE' })
      .where(and(eq(schema.bots.id, botId), eq(schema.bots.userId, user.id)));

    await deliveryEngine.ready;
    const instance = await botLifecycleManager.startBot({
      id: bot.id,
      userId: bot.userId,
      serverId: bot.serverId,
      groupId: bot.groupId,
      swarmId: bot.groupId,
      name: bot.name,
      username: bot.username,
    }, {
      ...serverConfig,
      version: detectedVersion,
    }, {
      deliveryConfig: deliveryEngine.getConfig(),
      storageChests,
    });
    wireBotEvents(instance);
    return c.json({ success: true, status: 'CONNECTING' });
  } catch (error) {
    return c.json({ error: error.message }, 500);
  }
});

managementRoutes.post('/bots/:id/stop', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const botId = c.req.param('id');
  if (!(await findOwnedBot(user.id, botId))) return c.json({ error: 'Bot not found' }, 404);

  botLifecycleManager.stopBot(botId);
  await db.update(schema.bots)
    .set({ status: 'OFFLINE' })
    .where(and(eq(schema.bots.id, botId), eq(schema.bots.userId, user.id)));

  return c.json({ success: true });
});

managementRoutes.post('/bots/:id/command', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const botId = c.req.param('id');
  if (!(await findOwnedBot(user.id, botId))) return c.json({ error: 'Bot not found' }, 404);
  const body = await c.req.json();
  if (typeof body.command !== 'string' || !body.command.trim() || body.command.length > 256 || /[\r\n\u0000]/.test(body.command)) {
    return c.json({ error: 'Command must be between 1 and 256 characters.' }, 400);
  }

  const instance = botLifecycleManager.getBot(botId);
  if (!instance) return c.json({ error: 'Bot not running' }, 400);
  instance.sendCommand(body.command.trim());
  return c.json({ success: true });
});

managementRoutes.delete('/bots/:id', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const botId = c.req.param('id');
  if (!(await findOwnedBot(user.id, botId))) return c.json({ error: 'Bot not found' }, 404);

  botLifecycleManager.stopBot(botId);
  await db.delete(schema.bots)
    .where(and(eq(schema.bots.id, botId), eq(schema.bots.userId, user.id)));

  return c.json({ success: true });
});

// ============================================================
// Bot Group Management
// ============================================================
groupRoutes.get('/', requireAuth, async (c) => {
  const user = c.get('session');
  const groups = await botGroupCoordinator.getUserGroups(user.id);

  // Enrich with stats
  const enrichedGroups = await Promise.all(
    groups.map(async (group) => {
      const stats = await botGroupCoordinator.getGroupStats(group.id);
      return { ...group, stats };
    })
  );

  return c.json(enrichedGroups);
});

groupRoutes.post('/', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  try {
    const body = await c.req.json();
    const group = await botGroupCoordinator.createGroup(
      user.id,
      body.name,
      body.description,
      body.loadBalancing,
      body.maxConcurrent,
    );
    return c.json(group, 201);
  } catch (error) {
    return c.json({ error: error.message }, 400);
  }
});

groupRoutes.put('/:id', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const groupId = c.req.param('id');
  if (!(await findOwnedGroup(user.id, groupId))) return c.json({ error: 'Bot group not found' }, 404);
  try {
    const body = await c.req.json();
    const updated = await botGroupCoordinator.updateGroup(groupId, body, user.id);
    return updated ? c.json({ success: true }) : c.json({ error: 'Bot group not found' }, 404);
  } catch (error) {
    return c.json({ error: error.message }, 400);
  }
});

groupRoutes.delete('/:id', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const groupId = c.req.param('id');
  if (!(await findOwnedGroup(user.id, groupId))) return c.json({ error: 'Bot group not found' }, 404);
  await botGroupCoordinator.deleteGroup(groupId, user.id);
  return c.json({ success: true });
});

groupRoutes.post('/:id/bots', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const groupId = c.req.param('id');
  if (!(await findOwnedGroup(user.id, groupId))) return c.json({ error: 'Bot group not found' }, 404);
  const body = await c.req.json();
  if (typeof body.botId !== 'string' || !(await findOwnedBot(user.id, body.botId))) {
    return c.json({ error: 'Bot not found' }, 404);
  }
  const updated = await botGroupCoordinator.addBotToGroup(body.botId, groupId, user.id);
  return updated ? c.json({ success: true }) : c.json({ error: 'Bot could not be added to this group.' }, 400);
});

groupRoutes.delete('/:id/bots/:botId', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const groupId = c.req.param('id');
  const botId = c.req.param('botId');
  if (!(await findOwnedGroup(user.id, groupId))) return c.json({ error: 'Bot group not found' }, 404);
  if (!(await findOwnedBot(user.id, botId))) return c.json({ error: 'Bot not found' }, 404);
  const removed = await botGroupCoordinator.removeBotFromGroup(botId, groupId, user.id);
  return removed ? c.json({ success: true }) : c.json({ error: 'Bot is not in this group.' }, 404);
});

groupRoutes.get('/:id/bots', requireAuth, async (c) => {
  const user = c.get('session');
  const groupId = c.req.param('id');
  if (!(await findOwnedGroup(user.id, groupId))) return c.json({ error: 'Bot group not found' }, 404);
  const bots = await botGroupCoordinator.getGroupBots(groupId);
  return c.json(bots.filter((bot) => bot.userId === user.id).map((bot) => {
    const instance = botLifecycleManager.getBot(bot.id);
    return { ...publicBotRecord(bot), liveStatus: instance ? instance.getStatus() : null };
  }));
});

// ============================================================
// Task Queue Management
// ============================================================
groupRoutes.get('/:id/tasks', requireAuth, async (c) => {
  const user = c.get('session');
  const groupId = c.req.param('id');
  if (!(await findOwnedGroup(user.id, groupId))) return c.json({ error: 'Bot group not found' }, 404);
  const status = c.req.query('status');
  const tasks = await botGroupCoordinator.getGroupTasks(groupId, status);
  return c.json(tasks.filter((task) => task.userId === user.id).map(publicTaskRecord));
});

groupRoutes.post('/:id/tasks', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const groupId = c.req.param('id');
  if (!(await findOwnedGroup(user.id, groupId))) return c.json({ error: 'Bot group not found' }, 404);
  try {
    const body = await c.req.json();
    const task = await botGroupCoordinator.createGroupTask(groupId, user.id, body);
    return c.json(publicTaskRecord({ ...task, groupId }), 201);
  } catch (error) {
    return c.json({ error: error.message }, 400);
  }
});

managementRoutes.delete('/tasks/:id', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const taskId = c.req.param('id');
  const task = await botGroupCoordinator.getTask(taskId);
  if (!task || task.userId !== user.id) return c.json({ error: 'Task not found' }, 404);
  const cancelled = await botGroupCoordinator.cancelTask(taskId, user.id);
  return cancelled ? c.json({ success: true }) : c.json({ error: 'Only pending tasks can be cancelled.' }, 409);
});

groupRoutes.get('/:id/stats', requireAuth, async (c) => {
  const user = c.get('session');
  const groupId = c.req.param('id');
  if (!(await findOwnedGroup(user.id, groupId))) return c.json({ error: 'Bot group not found' }, 404);
  return c.json(await botGroupCoordinator.getGroupStats(groupId));
});

// ============================================================
// Group Memory
// ============================================================
groupRoutes.get('/:id/memory', requireAuth, async (c) => {
  const user = c.get('session');
  const groupId = c.req.param('id');
  if (!(await findOwnedGroup(user.id, groupId))) return c.json({ error: 'Bot group not found' }, 404);
  return c.json(await botGroupCoordinator.getAllGroupMemory(groupId));
});

groupRoutes.post('/:id/memory', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const groupId = c.req.param('id');
  if (!(await findOwnedGroup(user.id, groupId))) return c.json({ error: 'Bot group not found' }, 404);
  try {
    const body = await c.req.json();
    await botGroupCoordinator.setGroupMemory(groupId, body.key, body.value, body.expiresAt);
    return c.json({ success: true });
  } catch (error) {
    return c.json({ error: error.message }, 400);
  }
});

groupRoutes.delete('/:id/memory/:key', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const groupId = c.req.param('id');
  if (!(await findOwnedGroup(user.id, groupId))) return c.json({ error: 'Bot group not found' }, 404);
  await botGroupCoordinator.deleteGroupMemory(groupId, c.req.param('key'));
  return c.json({ success: true });
});

// The legacy route prefix is kept so deployed clients can upgrade independently.
managementRoutes.route('/groups', groupRoutes);
managementRoutes.route('/swarms', groupRoutes);

// ============================================================
// Chest Locations
// ============================================================
managementRoutes.get('/chests', requireAuth, async (c) => {
  const user = c.get('session');

  const chests = await db.select()
    .from(schema.chestLocations)
    .where(eq(schema.chestLocations.userId, user.id));

  return c.json(chests);
});

managementRoutes.post('/chests', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  let body;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid chest data.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Invalid chest data.' }, 400);

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const itemName = typeof (body.itemName ?? body.item) === 'string' ? (body.itemName ?? body.item).trim() : '';
  const botId = body.botId == null || body.botId === '' ? null : body.botId;
  const serverId = body.serverId == null || body.serverId === '' ? null : body.serverId;
  if (!name || name.length > 80 || !itemName || itemName.length > 128) {
    return c.json({ error: 'Chest name and item name are required.' }, 400);
  }
  if ((botId !== null && typeof botId !== 'string') || (serverId !== null && typeof serverId !== 'string')) {
    return c.json({ error: 'Bot and server IDs must be strings.' }, 400);
  }

  const bot = botId ? await findOwnedBot(user.id, botId) : null;
  if (botId && !bot) return c.json({ error: 'Bot not found.' }, 404);
  const requestedServer = serverId ? await findOwnedServer(user.id, serverId) : null;
  if (serverId && !requestedServer) return c.json({ error: 'Server not found.' }, 404);
  if (bot?.serverId && !(await findOwnedServer(user.id, bot.serverId))) {
    return c.json({ error: 'The bot is assigned to a server you do not own.' }, 409);
  }
  const bindingError = botServerBindingError(bot, serverId);
  if (bindingError) return c.json({ error: bindingError }, 400);
  const effectiveServerId = serverId || bot?.serverId || null;

  let coordinates;
  let cooldownMinutes;
  let maxHourlyLimit;
  let maxDailyLimit;
  let maxWithdrawPerOrder;
  try {
    coordinates = validateTargetCoordinates(body.x, body.z);
    coordinates.y = parseBoundedInteger(body.y, 'Y coordinate', -64, 320);
    cooldownMinutes = parseBoundedInteger(body.cooldownMinutes ?? 0, 'Cooldown', 0, 525600);
    maxHourlyLimit = parseBoundedInteger(body.maxHourlyLimit ?? 0, 'Hourly limit', 0, 100000);
    maxDailyLimit = parseBoundedInteger(body.maxDailyLimit ?? 0, 'Daily limit', 0, 100000);
    maxWithdrawPerOrder = parseBoundedInteger(body.maxWithdrawPerOrder ?? 64, 'Maximum withdrawal', 1, 64);
  } catch (error) { return c.json({ error: error.message }, 400); }

  const minRank = String(body.minRank || 'public').toLowerCase();
  const status = String(body.status || 'active').toLowerCase();
  if (!['public', 'normal', 'vip', 'admin'].includes(minRank)) return c.json({ error: 'Unsupported minimum rank.' }, 400);
  if (!['active', 'unavailable', 'disabled'].includes(status)) return c.json({ error: 'Unsupported chest status.' }, 400);
  const description = body.description == null ? null : String(body.description).trim();
  const category = String(body.category || 'General').trim();
  if (description && description.length > 500) return c.json({ error: 'Description must be at most 500 characters.' }, 400);
  if (!category || category.length > 64) return c.json({ error: 'Category must be between 1 and 64 characters.' }, 400);

  const chestId = randomUUID();
  await db.insert(schema.chestLocations).values({
    id: chestId,
    userId: user.id,
    botId,
    serverId: effectiveServerId,
    name,
    ...coordinates,
    itemName,
    description,
    minRank,
    cooldownMinutes,
    maxHourlyLimit,
    maxDailyLimit,
    maxWithdrawPerOrder,
    category,
    status,
    createdAt: new Date(),
  });
  return c.json({ id: chestId, success: true }, 201);
});

managementRoutes.put('/chests/:id', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const chestId = c.req.param('id');
  const rows = await db.select().from(schema.chestLocations).where(and(
    eq(schema.chestLocations.id, chestId), eq(schema.chestLocations.userId, user.id),
  )).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Chest not found.' }, 404);
  let body;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid chest data.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Invalid chest data.' }, 400);

  const updates = {};
  let nextBot = existing.botId ? await findOwnedBot(user.id, existing.botId) : null;
  if (existing.botId && !nextBot) return c.json({ error: 'The chest is bound to a bot you do not own.' }, 409);
  if (body.botId !== undefined) {
    if (body.botId !== null && body.botId !== '' && typeof body.botId !== 'string') return c.json({ error: 'Bot ID must be a string.' }, 400);
    nextBot = body.botId ? await findOwnedBot(user.id, body.botId) : null;
    if (body.botId && !nextBot) return c.json({ error: 'Bot not found.' }, 404);
    updates.botId = body.botId || null;
  }
  if (nextBot?.serverId && !(await findOwnedServer(user.id, nextBot.serverId))) {
    return c.json({ error: 'The bot is assigned to a server you do not own.' }, 409);
  }

  let nextServerId = existing.serverId;
  if (body.serverId !== undefined) {
    if (body.serverId !== null && body.serverId !== '' && typeof body.serverId !== 'string') return c.json({ error: 'Server ID must be a string.' }, 400);
    nextServerId = body.serverId || null;
    const ownedServer = nextServerId ? await findOwnedServer(user.id, nextServerId) : null;
    if (nextServerId && !ownedServer) return c.json({ error: 'Server not found.' }, 404);
    updates.serverId = nextServerId;
  } else if (body.botId !== undefined && nextBot?.serverId !== existing.serverId) {
    nextServerId = nextBot?.serverId || null;
    updates.serverId = nextServerId;
  }
  const bindingError = botServerBindingError(nextBot, nextServerId);
  if (bindingError) return c.json({ error: bindingError }, 400);

  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 80) return c.json({ error: 'Invalid chest name.' }, 400);
    updates.name = body.name.trim();
  }
  if (body.x !== undefined || body.z !== undefined) {
    try {
      const position = validateTargetCoordinates(body.x ?? existing.x, body.z ?? existing.z);
      if (body.x !== undefined) updates.x = position.x;
      if (body.z !== undefined) updates.z = position.z;
    } catch (error) { return c.json({ error: error.message }, 400); }
  }
  if (body.y !== undefined) {
    try { updates.y = parseBoundedInteger(body.y, 'Y coordinate', -64, 320); }
    catch (error) { return c.json({ error: error.message }, 400); }
  }
  if (body.itemName !== undefined || body.item !== undefined) {
    const item = body.itemName ?? body.item;
    if (typeof item !== 'string' || !item.trim() || item.trim().length > 128) return c.json({ error: 'Invalid item name.' }, 400);
    updates.itemName = item.trim();
  }
  if (body.description !== undefined) {
    if (body.description !== null && typeof body.description !== 'string') return c.json({ error: 'Invalid description.' }, 400);
    const description = body.description?.trim() || null;
    if (description && description.length > 500) return c.json({ error: 'Description must be at most 500 characters.' }, 400);
    updates.description = description;
  }
  if (body.minRank !== undefined) {
    const minRank = String(body.minRank).toLowerCase();
    if (!['public', 'normal', 'vip', 'admin'].includes(minRank)) return c.json({ error: 'Unsupported minimum rank.' }, 400);
    updates.minRank = minRank;
  }
  for (const [key, label, minimum, maximum] of [
    ['cooldownMinutes', 'Cooldown', 0, 525600],
    ['maxHourlyLimit', 'Hourly limit', 0, 100000],
    ['maxDailyLimit', 'Daily limit', 0, 100000],
    ['maxWithdrawPerOrder', 'Maximum withdrawal', 1, 64],
  ]) {
    if (body[key] !== undefined) {
      try { updates[key] = parseBoundedInteger(body[key], label, minimum, maximum); }
      catch (error) { return c.json({ error: error.message }, 400); }
    }
  }
  if (body.category !== undefined) {
    if (typeof body.category !== 'string' || !body.category.trim() || body.category.trim().length > 64) return c.json({ error: 'Invalid category.' }, 400);
    updates.category = body.category.trim();
  }
  if (body.status !== undefined) {
    const status = String(body.status).toLowerCase();
    if (!['active', 'unavailable', 'disabled'].includes(status)) return c.json({ error: 'Unsupported chest status.' }, 400);
    updates.status = status;
  }
  if (Object.keys(updates).length === 0) return c.json({ error: 'No supported chest fields were provided.' }, 400);

  await db.update(schema.chestLocations).set(updates).where(and(
    eq(schema.chestLocations.id, chestId), eq(schema.chestLocations.userId, user.id),
  ));
  return c.json({ success: true });
});

managementRoutes.delete('/chests/:id', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const chestId = c.req.param('id');

  await db.delete(schema.chestLocations)
    .where(and(
      eq(schema.chestLocations.id, chestId),
      eq(schema.chestLocations.userId, user.id)
    ));

  return c.json({ success: true });
});

// ============================================================
// Delivery Configuration Routes
// ============================================================
managementRoutes.get('/delivery-config', requireAuth, async (c) => {
  await deliveryEngine.ready;
  return c.json(deliveryEngine.getConfig());
});

managementRoutes.post('/delivery-config', requireAuth, requireAdmin, async (c) => {
  try {
    const body = await c.req.json();
    await deliveryEngine.ready;
    const updated = await deliveryEngine.updateConfig(body);
    botLifecycleManager.updateRuntimeConfig({ deliveryConfig: updated });
    return c.json({ success: true, config: updated });
  } catch (error) {
    return c.json({ error: error.message }, 400);
  }
});

// ============================================================
// In-Game Whitelist Management Routes (Web UI)
// ============================================================
managementRoutes.get('/whitelist', requireAuth, requireAdmin, async (c) => {
  const { whitelistService } = await import('../services/whitelist-service.js');
  const list = await whitelistService.listAll();
  return c.json(list);
});

managementRoutes.post('/whitelist', requireAuth, requireAdmin, async (c) => {
  const session = c.get('session');
  const body = await c.req.json();
  const { playerName, role } = body;
  if (!playerName || !playerName.trim()) {
    return c.json({ error: 'Player name is required' }, 400);
  }
  const { whitelistService } = await import('../services/whitelist-service.js');
  const entry = await whitelistService.addPlayer(playerName, role || 'user', session.username || 'web_admin');
  return c.json({ success: true, entry });
});

managementRoutes.put('/whitelist/:playerName', requireAuth, requireAdmin, async (c) => {
  const session = c.get('session');
  const targetName = c.req.param('playerName');
  const body = await c.req.json();
  const { role } = body;
  if (typeof role !== 'string' || !['admin', 'vip', 'normal', 'user'].includes(role.toLowerCase())) {
    return c.json({ error: 'Valid role (admin, vip, normal) is required' }, 400);
  }
  const { whitelistService } = await import('../services/whitelist-service.js');
  const entry = await whitelistService.addPlayer(targetName, role, session.username || 'web_admin');
  return c.json({ success: true, entry });
});

managementRoutes.delete('/whitelist/:playerName', requireAuth, requireAdmin, async (c) => {
  const targetName = c.req.param('playerName');
  const { whitelistService } = await import('../services/whitelist-service.js');
  await whitelistService.removePlayer(targetName);
  return c.json({ success: true });
});

// ============================================================
// Global Tasks (all tasks for the signed-in user)
// ============================================================
managementRoutes.get('/tasks', requireAuth, async (c) => {
  const user = c.get('session');
  const tasks = await db.select()
    .from(schema.deliveryQueue)
    .where(eq(schema.deliveryQueue.userId, user.id));
  return c.json(tasks.map(publicTaskRecord));
});

// ============================================================
// Single Bot Detail
// ============================================================
managementRoutes.get('/bots/:id', requireAuth, async (c) => {
  const user = c.get('session');
  const botId = c.req.param('id');

  const bots = await db.select()
    .from(schema.bots)
    .where(and(
      eq(schema.bots.id, botId),
      eq(schema.bots.userId, user.id)
    ));

  if (bots.length === 0) {
    return c.json({ error: 'Bot not found' }, 404);
  }

  const bot = bots[0];
  const instance = botLifecycleManager.getBot(bot.id);

  return c.json({
    ...publicBotRecord(bot),
    liveStatus: instance ? instance.getStatus() : null,
  });
});

managementRoutes.get('/bots/:id/inventory', requireAuth, async (c) => {
  const user = c.get('session');
  const botId = c.req.param('id');
  if (!(await findOwnedBot(user.id, botId))) return c.json({ error: 'Bot not found' }, 404);
  const instance = botLifecycleManager.getBot(botId);
  if (!instance) return c.json([]);
  return c.json(instance.getStatus().inventory || []);
});

managementRoutes.get('/bots/:id/logs', requireAuth, async (c) => {
  const user = c.get('session');
  const botId = c.req.param('id');
  if (!(await findOwnedBot(user.id, botId))) return c.json({ error: 'Bot not found' }, 404);
  const logs = await db.select()
    .from(schema.botLogs)
    .where(eq(schema.botLogs.botId, botId))
    .limit(50);
  return c.json(logs);
});

// ============================================================
// Per-Bot Whitelist & Cooldown Endpoints
// ============================================================
managementRoutes.get('/bots/:id/whitelist', requireAuth, async (c) => {
  const user = c.get('session');
  const botId = c.req.param('id');
  if (!(await findOwnedBot(user.id, botId))) return c.json({ error: 'Bot not found' }, 404);
  const { whitelistService } = await import('../services/whitelist-service.js');
  const list = await whitelistService.listForBot(botId);
  return c.json(list);
});

managementRoutes.post('/bots/:id/whitelist', requireAuth, requireOperator, async (c) => {
  const session = c.get('session');
  const botId = c.req.param('id');
  if (!(await findOwnedBot(session.id, botId))) return c.json({ error: 'Bot not found' }, 404);
  const body = await c.req.json();
  const { playerName, role } = body;
  if (!playerName || !playerName.trim()) {
    return c.json({ error: 'Player name is required' }, 400);
  }
  const { whitelistService } = await import('../services/whitelist-service.js');
  const entry = await whitelistService.addPlayer(botId, playerName, role || 'user', session.username || 'web_admin');
  return c.json({ success: true, entry });
});

managementRoutes.put('/bots/:id/whitelist/:playerName', requireAuth, requireOperator, async (c) => {
  const session = c.get('session');
  const botId = c.req.param('id');
  if (!(await findOwnedBot(session.id, botId))) return c.json({ error: 'Bot not found' }, 404);
  const targetName = c.req.param('playerName');
  const body = await c.req.json();
  const { role } = body;
  if (!role || !['admin', 'vip', 'user', 'normal'].includes(role.toLowerCase())) {
    return c.json({ error: 'Valid role is required' }, 400);
  }
  const { whitelistService } = await import('../services/whitelist-service.js');
  const entry = await whitelistService.addPlayer(botId, targetName, role, session.username || 'web_admin');
  return c.json({ success: true, entry });
});

managementRoutes.delete('/bots/:id/whitelist/:playerName', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const botId = c.req.param('id');
  if (!(await findOwnedBot(user.id, botId))) return c.json({ error: 'Bot not found' }, 404);
  const targetName = c.req.param('playerName');
  const { whitelistService } = await import('../services/whitelist-service.js');
  await whitelistService.removePlayer(botId, targetName);
  return c.json({ success: true });
});

managementRoutes.post('/bots/:id/whitelist/:playerName/reset-cooldown', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const botId = c.req.param('id');
  if (!(await findOwnedBot(user.id, botId))) return c.json({ error: 'Bot not found' }, 404);
  const targetName = c.req.param('playerName');
  const { chestRuleEngine } = await import('../services/chest-rule-engine.js');
  await chestRuleEngine.resetCooldowns(botId, targetName);
  return c.json({ success: true });
});

// ============================================================
// Dashboard Stats
// ============================================================
managementRoutes.get('/dashboard', requireAuth, async (c) => {
  const user = c.get('session');

  // Get all user's bots
  const bots = await db.select()
    .from(schema.bots)
    .where(eq(schema.bots.userId, user.id));

  // Get all of the user's bot groups
  const groups = await db.select()
    .from(schema.botGroups)
    .where(eq(schema.botGroups.userId, user.id));

  // Get all user's tasks
  const tasks = await db.select()
    .from(schema.deliveryQueue)
    .where(eq(schema.deliveryQueue.userId, user.id));

  // Calculate stats
  const totalBots = bots.length;
  const idleBots = bots.filter(b => b.status === 'IDLE').length;
  const workingBots = bots.filter(b => ['WORKING', 'ON_DELIVERY', 'BUSY'].includes(b.status)).length;
  const offlineBots = bots.filter(b => b.status === 'OFFLINE').length;
  const errorBots = bots.filter(b => b.status === 'ERROR').length;

  const totalGroups = groups.length;
  const totalTasks = tasks.length;
  const pendingTasks = tasks.filter(t => t.status === 'PENDING').length;
  const activeTasks = tasks.filter(t => ['LOCKED', 'IN_PROGRESS'].includes(t.status)).length;
  const completedTasks = tasks.filter(t => t.status === 'COMPLETED').length;
  const failedTasks = tasks.filter(t => t.status === 'FAILED').length;

  return c.json({
    bots: {
      total: totalBots,
      idle: idleBots,
      working: workingBots,
      offline: offlineBots,
      error: errorBots,
    },
    groups: {
      total: totalGroups,
    },
    // Retain the old dashboard key for clients that still read it.
    swarms: {
      total: totalGroups,
    },
    tasks: {
      total: totalTasks,
      pending: pendingTasks,
      active: activeTasks,
      completed: completedTasks,
      failed: failedTasks,
    },
  });
});

// ============================================================
// Trading Routes
// ============================================================
managementRoutes.post('/bots/:id/trade', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  const botId = c.req.param('id');
  const bot = await findOwnedBot(user.id, botId);
  if (!bot) return c.json({ error: 'Bot not found' }, 404);

  const body = await c.req.json();
  const targetChestName = body.chestName || body.itemName;
  try {
    validatePlayerName(body.playerName);
  } catch (error) {
    return c.json({ error: error.message }, 400);
  }

  const result = await tradingService.fulfillOrder(
    botId,
    body.playerName,
    targetChestName,
    body.count ?? 1,
    {
      targetX: body.targetX,
      targetZ: body.targetZ,
      hasExplicitCoords: body.hasExplicitCoords === true,
    },
  );
  return c.json(result, result.success ? 202 : 400);
});

managementRoutes.get('/bots/:id/items', requireAuth, async (c) => {
  const user = c.get('session');
  const botId = c.req.param('id');

  const ownedBot = await findOwnedBot(user.id, botId);
  if (!ownedBot) return c.json({ error: 'Bot not found' }, 404);
  if (!botLifecycleManager.getBot(botId)) return c.json({ error: 'Bot is not running.' }, 409);
  const items = await tradingService.getAvailableItems(botId);
  return c.json(items);
});