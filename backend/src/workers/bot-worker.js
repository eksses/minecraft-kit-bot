import { createRequire } from 'node:module';
import { countItems, findRegistryItem, normalizeItemName, parseKitCommand, validateDeliveryCount, validatePlayerName, validateTargetCoordinates } from '../services/delivery-logic.js';
const require = createRequire(import.meta.url);

const { parentPort, workerData } = require('worker_threads');
const mineflayer = require('mineflayer');
const pathfinderModule = require('mineflayer-pathfinder');

const { pathfinder: pathfinderPlugin, Movements, goals } = pathfinderModule;

let bot = null;
let movements = null;
let reconnectAttempts = 0;
let reconnectTimer = null;
let shuttingDown = false;
let scanning = false;
let scanAbort = false;
let activeDeliveryId = null;
let storageChests = Array.isArray(workerData.storageChests) ? workerData.storageChests : [];
let deliveryConfig = workerData.deliveryConfig || {
  DELIVERY_MODE: 'TPA',
  TARGET_COORD_MODE: 'USER',
  POST_DELIVERY_ACTION: 'FLY_HOME',
  STORAGE_KEYS: { ender: 'ender', chest: 'chest', elytra: 'elytra', rocket: 'rocket' },
  BASE_COORDINATES: { x: 0, y: 64, z: 0 },
  RANDOM_REGION_BOUNDS: { x1: -1000, z1: -1000, x2: 1000, z2: 1000 },
};
const MAX_RECONNECT_ATTEMPTS = 10;
const RECONNECT_BASE_DELAY = 1000;

function createBot(config) {
  const mlConfig = {
    host: config.host,
    port: config.port,
    username: config.username,
    auth: config.authType || 'offline',
  };
  if (config.version && config.version !== 'auto') {
    mlConfig.version = config.version;
  }
  if (config.password) {
    mlConfig.password = config.password;
  }
  bot = mineflayer.createBot(mlConfig);

  bot.loadPlugin(pathfinderPlugin);

  bot.once('spawn', () => {
    movements = new Movements(bot);
    movements.scafoldingBlocks = [];
    bot.pathfinder.setMovements(movements);
    reconnectAttempts = 0;

    // Handle offline auth - /login or /register on spawn
    if (config.authMode === 'OFFLINE' && config.authPassword) {
      // Try /login first, if it fails (account doesn't exist), try /register
      setTimeout(() => {
        if (!shuttingDown && bot?.entity) bot.chat('/login ' + config.authPassword);
      }, 1000);
    }

    parentPort.postMessage({
      type: 'spawned',
      data: {
        username: bot.username,
        entityId: bot.entity?.id,
        health: bot.health,
        food: bot.food,
      }
    });
  });

  bot.on('health', () => {
    parentPort.postMessage({
      type: 'health',
      data: {
        health: bot.health,
        food: bot.food,
        saturation: bot.foodSaturation,
      }
    });
  });

  bot.on('playerCollect', (collector, collected) => {
    if (collector === bot.entity) {
      parentPort.postMessage({
        type: 'inventory_update',
        data: { items: bot.inventory.items().map(i => ({
          name: i.name,
          count: i.count,
          slot: i.slot,
        }))}
      });
    }
  });

  bot.on('move', () => {
    parentPort.postMessage({
      type: 'position',
      data: {
        x: Math.round(bot.entity.position.x),
        y: Math.round(bot.entity.position.y),
        z: Math.round(bot.entity.position.z),
      }
    });
  });

  bot.on('goal_reached', () => {
    parentPort.postMessage({ type: 'goal_reached' });
  });


  function handleChatCommand(username, message, isWhisper = false) {
    if (!message || typeof message !== 'string' || !username) return;
    if (username === bot.username) return;
    const trimmed = message.trim();

    if (!isWhisper && trimmed.startsWith('!')) {
      try { bot.chat(`/w ${username} Please whisper commands directly to me: /w ${bot.username} !help`); } catch (_) {}
      return;
    }

    if (trimmed === '!help' || trimmed === '!commands' || trimmed === '!h') {
      parentPort.postMessage({ type: 'chat_command_help', data: { username } });
      return;
    }
    if (trimmed === '!list' || trimmed === '!kits') {
      parentPort.postMessage({ type: 'chat_command_list', data: { username } });
      return;
    }
    if (trimmed === '!role' || trimmed === '!myrole') {
      parentPort.postMessage({ type: 'chat_command_role', data: { username } });
      return;
    }
    if (trimmed === '!mode' || trimmed === '!status') {
      parentPort.postMessage({ type: 'chat_command_mode', data: { username } });
      return;
    }

    const wlistMatch = trimmed.match(/^!wlist\s+(add|remove|list)(?:\s+([^\s]+))?(?:\s+(admin|vip|user|normal))?$/i);
    if (wlistMatch) {
      parentPort.postMessage({
        type: 'chat_command_wlist',
        data: {
          username,
          subcmd: wlistMatch[1].toLowerCase(),
          targetPlayer: wlistMatch[2],
          role: wlistMatch[3] || 'normal',
        },
      });
      return;
    }

    const resetcdMatch = trimmed.match(/^!resetcd\s+([^\s]+)(?:\s+([^\s]+))?$/i);
    if (resetcdMatch) {
      parentPort.postMessage({
        type: 'chat_command_resetcd',
        data: { username, targetPlayer: resetcdMatch[1], kitName: resetcdMatch[2] || null },
      });
      return;
    }

    const request = parseKitCommand(trimmed);
    if (request?.error) {
      parentPort.postMessage({ type: 'chat_command_error', data: { username, error: request.error } });
      return;
    }
    if (request) {
      parentPort.postMessage({
        type: 'trade_request',
        data: { ...request, playerName: username, count: 1 },
      });
    }
  }

  bot.on('chat', (username, message) => handleChatCommand(username, message, false));
  bot.on('whisper', (username, message) => handleChatCommand(username, message, true));

  bot.on('path_update', (result) => {
    parentPort.postMessage({
      type: 'path_update',
      data: { status: result.status }
    });
  });

  bot.on('death', () => {
    parentPort.postMessage({ type: 'death' });
  });

  bot.on('kicked', (reason) => {
    parentPort.postMessage({
      type: 'kicked',
      data: { reason: reason.toString() }
    });
  });

  bot.on('error', (err) => {
    parentPort.postMessage({
      type: 'error',
      data: { message: err.message, stack: err.stack }
    });
  });

  bot.on('end', (reason) => {
    parentPort.postMessage({
      type: 'disconnected',
      data: { reason: reason?.toString() || 'Unknown' }
    });
    if (activeDeliveryId) {
      parentPort.postMessage({
        type: 'item_take_error',
        data: { requestId: activeDeliveryId, error: 'Bot disconnected before the delivery finished.' },
      });
      activeDeliveryId = null;
    }
    attemptReconnect(config);
  });
}

function attemptReconnect(config) {
  if (shuttingDown || reconnectTimer) return;
  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    parentPort.postMessage({
      type: 'reconnect_failed',
      data: { attempts: reconnectAttempts }
    });
    return;
  }

  reconnectAttempts++;
  const delay = RECONNECT_BASE_DELAY * Math.pow(2, reconnectAttempts - 1);

  parentPort.postMessage({
    type: 'reconnecting',
    data: { attempt: reconnectAttempts, delay }
  });

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!shuttingDown) createBot(config);
  }, delay);
}

// Handle messages from main thread
parentPort.on('message', (msg) => {
  if (msg.type === 'command' && bot) {
    try {
      bot.chat(msg.data.command);
      parentPort.postMessage({ type: 'command_sent', data: { command: msg.data.command } });
    } catch (err) {
      parentPort.postMessage({ type: 'command_error', data: { error: err.message } });
    }
  }

  if (msg.type === 'navigate' && bot && movements) {
    const { x, y, z } = msg.data;
    bot.pathfinder.setGoal(new goals.GoalNear(x, y, z, 1));
  }

  if (msg.type === 'take_item' && bot) {
    if (activeDeliveryId) {
      parentPort.postMessage({
        type: 'item_take_error',
        data: { requestId: msg.data.requestId, error: 'This bot is already handling a delivery.' },
      });
      return;
    }
    activeDeliveryId = msg.data.requestId;
    void handleTakeItem(bot, msg.data);
  }

  if (msg.type === 'rescan_chest' && bot) {
    void handleRescanChest(bot, msg.data);
  }

  if (msg.type === 'scan' && bot) {
    const { radius, scanMarkedOnly } = msg.data;
    handleScan(bot, radius, scanMarkedOnly);
  }

  if (msg.type === 'scan_abort') {
    scanAbort = true;
  }

  if (msg.type === 'delivery_config_update') {
    if (msg.data?.deliveryConfig) {
      deliveryConfig = {
        ...deliveryConfig,
        ...msg.data.deliveryConfig,
        STORAGE_KEYS: { ...deliveryConfig.STORAGE_KEYS, ...msg.data.deliveryConfig.STORAGE_KEYS },
        BASE_COORDINATES: { ...deliveryConfig.BASE_COORDINATES, ...msg.data.deliveryConfig.BASE_COORDINATES },
        RANDOM_REGION_BOUNDS: { ...deliveryConfig.RANDOM_REGION_BOUNDS, ...msg.data.deliveryConfig.RANDOM_REGION_BOUNDS },
      };
    }
    if (Array.isArray(msg.data?.storageChests)) storageChests = msg.data.storageChests;
  }

  if (msg.type === 'stop') {
    shuttingDown = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (activeDeliveryId) {
      parentPort.postMessage({
        type: 'item_take_error',
        data: { requestId: activeDeliveryId, error: 'Bot stopped before the delivery finished.' },
      });
      activeDeliveryId = null;
    }
    if (bot) bot.quit('Stopped by operator');
    setTimeout(() => process.exit(0), 100);
  }
});

async function openChestSafely(bot, block) {
  if (!block) return null;
  try {
    if (bot.pathfinder) {
      bot.pathfinder.stop();
    }
    if (typeof bot.unequip === 'function') {
      try { await bot.unequip('hand'); } catch (_) {}
    }
    if (typeof bot.setControlState === 'function') {
      bot.setControlState('sneak', false);
    }
    const distance = bot.entity && bot.entity.position ? bot.entity.position.distanceTo(block.position) : 0;
    if (distance > 2.5 && bot.pathfinder) {
      const goal = (typeof goals.GoalGetToBlock === 'function')
        ? new goals.GoalGetToBlock(block.position.x, block.position.y, block.position.z)
        : new goals.GoalNear(block.position.x, block.position.y, block.position.z, 2.0);

      await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          bot.removeListener('goal_reached', finish);
          bot.removeListener('path_stop', finish);
          resolve();
        };

        const timer = setTimeout(() => {
          if (bot.pathfinder) bot.pathfinder.stop();
          finish();
        }, 10000);

        bot.once('goal_reached', finish);
        bot.once('path_stop', finish);
        bot.pathfinder.setGoal(goal);
      });
      bot.pathfinder.stop();
    }
    if (typeof bot.lookAt === 'function' && block.position && typeof block.position.offset === 'function') {
      await bot.lookAt(block.position.offset(0.5, 0.5, 0.5));
    }
    if (typeof bot.waitForTicks === 'function') {
      await bot.waitForTicks(3);
    } else {
      await new Promise(r => setTimeout(r, 150));
    }

    if (bot.currentWindow) {
      try { bot.close(bot.currentWindow); } catch (_) {}
    }

    const container = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (bot.currentWindow) {
          try { bot.close(bot.currentWindow); } catch (_) {}
        }
        reject(new Error('Container open timeout (server did not send windowOpen)'));
      }, 5000);

      bot.openContainer(block).then((c) => {
        clearTimeout(timer);
        resolve(c);
      }).catch((err) => {
        clearTimeout(timer);
        if (bot.currentWindow) {
          try { bot.close(bot.currentWindow); } catch (_) {}
        }
        reject(err);
      });
    });

    return container;
  } catch (err) {
    console.error('Failed to open chest safely:', err.message);
    return null;
  }
}

function sendDeliveryResult(type, requestId, data) {
  if (!requestId || activeDeliveryId !== requestId) return false;
  parentPort.postMessage({ type, data: { ...data, requestId } });
  activeDeliveryId = null;
  return true;
}

function assertDeliveryActive(requestId) {
  if (shuttingDown || activeDeliveryId !== requestId || !bot?.entity) {
    throw new Error('Bot is no longer connected to complete this delivery.');
  }
}

function getInventoryCount(bot, itemType) {
  return countItems(bot.inventory?.items?.() || [], itemType);
}

function countUsableRockets(bot) {
  return (bot.inventory?.items?.() || []).reduce((total, item) => {
    if (!item || item.name !== 'firework_rocket') return total;
    try {
      if (item.nbt?.value?.Fireworks?.value?.Explosions) return total;
    } catch (_) {}
    return total + (Number(item.count) || 0);
  }, 0);
}

async function withdrawExactItem(bot, container, itemDef, count, label) {
  const slots = typeof container.containerItems === 'function'
    ? container.containerItems()
    : (container.slots || []).slice(0, container.inventoryStart || container.slots?.length || 0);
  const available = countItems(slots, itemDef.id);
  if (available < count) {
    throw new Error(`${label} stock is low: ${available} available, ${count} requested.`);
  }

  const before = getInventoryCount(bot, itemDef.id);
  await container.withdraw(itemDef.id, null, count);
  const taken = getInventoryCount(bot, itemDef.id) - before;
  if (taken !== count) {
    throw new Error(`Could not withdraw the exact ${count} ${label}; only ${Math.max(0, taken)} reached the bot inventory.`);
  }
}

function getStorageChest(chests, chestKey, botId) {
  const targetName = normalizeItemName(chestKey);
  if (!targetName) return null;
  const matches = (chests || []).filter((chest) => normalizeItemName(chest?.name) === targetName);
  const botMatches = matches.filter((chest) => chest.botId === botId);
  if (botMatches.length > 1) throw new Error(`Several storage chests named "${chestKey}" are configured for this bot.`);
  if (botMatches.length === 1) return botMatches[0];
  const sharedMatches = matches.filter((chest) => !chest.botId);
  if (sharedMatches.length > 1) throw new Error(`Several shared storage chests are named "${chestKey}".`);
  return sharedMatches[0] || null;
}

async function withdrawFromStorage(bot, chests, chestKey, itemName, count, botId) {
  if (count <= 0) return;
  const storage = getStorageChest(chests, chestKey, botId);
  if (!storage || !Number.isInteger(Number(storage.x)) || !Number.isInteger(Number(storage.y)) || !Number.isInteger(Number(storage.z))) {
    throw new Error(`Storage chest "${chestKey}" is not configured with valid coordinates.`);
  }
  const itemDef = findRegistryItem(bot.registry, itemName);
  if (!itemDef) throw new Error(`Minecraft item "${itemName}" is not available in this server version.`);

  const storagePos = new (require('vec3').Vec3)(Number(storage.x), Number(storage.y), Number(storage.z));
  await pathTo(bot, storagePos, 1);
  const block = bot.blockAt(storagePos);
  if (!block) throw new Error(`Storage chest "${chestKey}" was not found at its saved coordinates.`);
  const container = await openChestSafely(bot, block);
  if (!container) throw new Error(`Could not open storage chest "${chestKey}".`);
  try {
    await withdrawExactItem(bot, container, itemDef, count, itemName);
  } finally {
    try { container.close(); } catch (_) {}
  }
}

function findPlayerEntity(bot, playerName) {
  const playerKey = Object.keys(bot.players || {}).find((name) => name.toLowerCase() === playerName.toLowerCase());
  return playerKey ? bot.players[playerKey]?.entity || null : null;
}

async function waitForPlayerNear(bot, playerName, requestId, timeoutMs = 120000) {
  const closeEnough = () => {
    assertDeliveryActive(requestId);
    const player = findPlayerEntity(bot, playerName);
    return player?.position && bot.entity.position.distanceTo(player.position) <= 5;
  };

  if (closeEnough()) return;
  bot.chat(`/w ${playerName} Kit ready. I sent a teleport request; accept it with /tpaccept ${bot.username}.`);
  bot.chat(`/tpa ${playerName}`);

  await new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const interval = setInterval(() => {
      try {
        if (closeEnough()) {
          clearInterval(interval);
          clearTimeout(timeout);
          bot.removeListener('end', onEnd);
          resolve();
        } else if (Date.now() - startedAt >= timeoutMs) {
          clearInterval(interval);
          clearTimeout(timeout);
          bot.removeListener('end', onEnd);
          reject(new Error(`Teleport was not accepted or ${playerName} did not arrive within ${Math.round(timeoutMs / 1000)} seconds. The items remain with the bot.`));
        }
      } catch (error) {
        clearInterval(interval);
        clearTimeout(timeout);
        bot.removeListener('end', onEnd);
        reject(error);
      }
    }, 500);
    const timeout = setTimeout(() => {
      clearInterval(interval);
      bot.removeListener('end', onEnd);
      reject(new Error('Timed out waiting for the target player. The items remain with the bot.'));
    }, timeoutMs + 1000);
    const onEnd = () => {
      clearInterval(interval);
      clearTimeout(timeout);
      reject(new Error('Bot disconnected while waiting for the player to accept the teleport.'));
    };
    bot.once('end', onEnd);
  });
}

async function ensureElytraSupplies(bot, deliveryEngine, targetCoords, chests, botId) {
  const base = bot.entity.position;
  const supplies = deliveryEngine.calculateSupplies(
    { x: base.x, y: base.y, z: base.z },
    targetCoords,
  );
  const { getElytraSummary } = await import('@eksses/eafe');
  const elytra = getElytraSummary(bot);
  const additionalElytra = Math.max(0, Math.ceil((supplies.elytraDurability - elytra.totalDurabilityAcrossAll) / 432));
  if (additionalElytra > 0) {
    await withdrawFromStorage(bot, chests, deliveryConfig.STORAGE_KEYS?.elytra || 'elytra', 'elytra', additionalElytra, botId);
  }

  const missingRockets = Math.max(0, supplies.rockets - countUsableRockets(bot));
  if (missingRockets > 0) {
    await withdrawFromStorage(bot, chests, deliveryConfig.STORAGE_KEYS?.rocket || 'rocket', 'firework_rocket', missingRockets, botId);
  }

  const chestItem = findRegistryItem(bot.registry, 'chest');
  const existingChests = chestItem ? getInventoryCount(bot, chestItem.id) : 0;
  if (existingChests < 1) {
    await withdrawFromStorage(bot, chests, deliveryConfig.STORAGE_KEYS?.chest || 'chest', 'chest', 1, botId);
  }

  return supplies;
}

async function handleTakeItem(bot, request) {
  const {
    chestX, chestY, chestZ, itemName, count, playerName, requestId,
    targetX, targetZ, hasExplicitCoords, maxCount, chestId,
  } = request;
  let safePlayerName = playerName;
  try {
    assertDeliveryActive(requestId);
    const safeCount = validateDeliveryCount(count, maxCount);
    if (deliveryConfig.DELIVERY_MODE === 'ELYTRA') {
      safePlayerName = playerName ? validatePlayerName(playerName) : null;
    } else {
      safePlayerName = validatePlayerName(playerName);
    }
    const itemDef = findRegistryItem(bot.registry, itemName);
    if (!itemDef) throw new Error(`Item "${itemName}" is not in the server registry. Check the chest's saved item name.`);

    const { DeliveryEngine } = await import('../services/delivery-engine.js');
    const deliveryEngine = new DeliveryEngine(deliveryConfig, { skipDbLoad: true });
    let destination = null;
    if (deliveryConfig.DELIVERY_MODE === 'ELYTRA') {
      const initialTarget = {
        x: hasExplicitCoords ? Number(targetX) : Number(chestX),
        y: 70,
        z: hasExplicitCoords ? Number(targetZ) : Number(chestZ),
        hasExplicitCoords: hasExplicitCoords === true,
      };
      if (hasExplicitCoords) {
        const validated = validateTargetCoordinates(initialTarget.x, initialTarget.z);
        initialTarget.x = validated.x;
        initialTarget.z = validated.z;
      }
      destination = await deliveryEngine.resolveTargetCoordinates(initialTarget, bot, safePlayerName);
      destination = { ...destination, ...validateTargetCoordinates(destination?.x, destination?.z), y: Number(destination?.y) || 70 };
    }

    assertDeliveryActive(requestId);
    const chestPos = new (require('vec3').Vec3)(Number(chestX), Number(chestY), Number(chestZ));
    await pathTo(bot, chestPos, 1);
    const chestBlock = bot.blockAt(chestPos);
    if (!chestBlock || !['chest', 'trapped_chest', 'barrel'].includes(chestBlock.name)) {
      throw new Error(`Source chest was not found at (${chestX}, ${chestY}, ${chestZ}).`);
    }

    const container = await openChestSafely(bot, chestBlock);
    if (!container) throw new Error(`Could not open the source chest at (${chestX}, ${chestY}, ${chestZ}).`);
    try {
      assertDeliveryActive(requestId);
      await withdrawExactItem(bot, container, itemDef, safeCount, itemName);
    } finally {
      try { container.close(); } catch (_) {}
    }

    assertDeliveryActive(requestId);
    if (deliveryConfig.DELIVERY_MODE === 'ELYTRA') {
      if (safePlayerName) bot.chat(`/w ${safePlayerName} Kit collected. Preparing a flight to (${destination.x}, ${destination.z}).`);
      const chests = Array.isArray(request.storageChests) ? request.storageChests : storageChests;
      const supplies = await ensureElytraSupplies(bot, deliveryEngine, destination, chests, workerData.botId);
      assertDeliveryActive(requestId);

      const preflight = await deliveryEngine.runPreFlightChecklist(bot, null, [{ name: itemName, count: safeCount }], destination);
      if (!preflight.ok) {
        throw new Error(`Elytra pre-flight failed: ${preflight.reason || 'required flight supplies are not ready'}`);
      }
      if (preflight.supplies.rockets < supplies.rockets) {
        throw new Error('Elytra supply estimate changed during pre-flight. Please retry after checking the supply chests.');
      }

      const dropPosition = await deliveryEngine.executeFlightAndDelivery(
        bot,
        destination,
        [{ name: itemName, count: safeCount }],
        { targetPlayer: safePlayerName, sourceChestName: request.sourceChestName, flight: preflight.flight },
      );
      if (safePlayerName) {
        try { bot.chat(`/w ${safePlayerName} Kit delivered. Pickup chest: ${dropPosition.x}, ${dropPosition.y}, ${dropPosition.z}.`); } catch (_) {}
      }
      try {
        await deliveryEngine.executePostDeliveryRoutine(bot);
      } catch (returnError) {
        console.warn('[Delivery] Kit was delivered, but the post-delivery route failed:', returnError.message);
        if (safePlayerName) {
          try { bot.chat(`/w ${safePlayerName} Kit is delivered, but the bot could not complete its return route.`); } catch (_) {}
        }
      }
    } else {
      if (safePlayerName) bot.chat(`/w ${safePlayerName} Kit collected. Requesting teleport; please accept the request.`);
      await waitForPlayerNear(bot, safePlayerName, requestId);
      assertDeliveryActive(requestId);
      const available = getInventoryCount(bot, itemDef.id);
      if (available < safeCount) throw new Error(`The bot has ${available} ${itemName}, but ${safeCount} were requested.`);
      await bot.toss(itemDef.id, null, safeCount);
      if (getInventoryCount(bot, itemDef.id) > available - safeCount) {
        throw new Error(`The server did not confirm the drop of ${safeCount} ${itemName}.`);
      }
      try { bot.chat(`/w ${safePlayerName} Dropped ${safeCount} ${itemName} nearby. Please pick it up.`); } catch (_) {}
    }

    sendDeliveryResult('item_taken', requestId, {
      itemName,
      count: safeCount,
      playerName: safePlayerName,
      chestId,
      success: true,
    });
  } catch (error) {
    const message = error?.message || 'Delivery failed.';
    if (safePlayerName && bot?.entity) {
      try { bot.chat(`/w ${safePlayerName} Delivery failed: ${message}`); } catch (_) {}
    }
    sendDeliveryResult('item_take_error', requestId, { error: message, itemName, playerName: safePlayerName, chestId });
  }
}

async function handleScan(bot, radius, scanMarkedOnly) {
  if (scanning) {
    parentPort.postMessage({ type: 'scan_error', data: { error: 'Scan already in progress' } });
    return;
  }

  scanning = true;
  scanAbort = false;

  try {
    parentPort.postMessage({ type: 'scan_progress', data: { phase: 'discovery', percent: 0 } });

    const allBlocks = findChestBlocks(bot, radius);
    const chestBlocks = deduplicateChests(allBlocks);
    const total = chestBlocks.length;

    parentPort.postMessage({ type: 'scan_progress', data: { phase: 'scanning', percent: 0, found: total } });
    parentPort.postMessage({ type: 'scan_log', data: { message: 'Found ' + allBlocks.length + ' chest blocks, ' + total + ' unique chests (' + chestBlocks.filter(c => c.isDouble).length + ' double)' } });

    const results = [];
    let failures = 0;

    for (let i = 0; i < total; i++) {
      if (scanAbort) break;

      const blockInfo = chestBlocks[i];
      try {
        const chestData = await scanSingleChest(bot, blockInfo, scanMarkedOnly);
        if (chestData) {
          results.push(chestData);
          parentPort.postMessage({ type: 'scan_log', data: { message: 'Scanned chest at ' + blockInfo.block.position.x + ',' + blockInfo.block.position.y + ',' + blockInfo.block.position.z + ' name=' + chestData.name + ' double=' + chestData.isDouble } });
        }
      } catch (err) {
        failures++;
        parentPort.postMessage({ type: 'scan_chest_error', data: { x: blockInfo.block.position.x, y: blockInfo.block.position.y, z: blockInfo.block.position.z, error: err.message } });
        parentPort.postMessage({ type: 'scan_log', data: { message: 'Error scanning chest at ' + blockInfo.block.position.x + ',' + blockInfo.block.position.y + ',' + blockInfo.block.position.z + ': ' + err.message } });
      }

      const percent = Math.round(((i + 1) / total) * 100);
      parentPort.postMessage({ type: 'scan_progress', data: { phase: 'scanning', percent, current: i + 1, total } });
      await new Promise(r => setTimeout(r, 200));
    }

    if (scanAbort) {
      parentPort.postMessage({ type: 'scan_aborted', data: { found: results.length, total, failed: failures, radius } });
    } else {
      parentPort.postMessage({
        type: 'scan_complete',
        data: { found: results.length, total, failed: failures, radius, complete: failures === 0 && !scanMarkedOnly, chests: results },
      });
    }
  } catch (err) {
    parentPort.postMessage({ type: 'scan_error', data: { error: err.message } });
  } finally {
    scanning = false;
  }
}

function findChestBlocks(bot, radius) {
  const botPos = bot.entity ? bot.entity.position : null;
  const blocks = [];

  for (let x = -radius; x <= radius; x++) {
    for (let y = -radius; y <= radius; y++) {
      for (let z = -radius; z <= radius; z++) {
        const pos = bot.entity.position.offset(x, y, z);
        const block = bot.blockAt(pos);
        if (block && (block.name === 'chest' || block.name === 'trapped_chest')) {
          blocks.push(block);
        }
      }
    }
  }

  if (botPos && typeof botPos.distanceTo === 'function') {
    blocks.sort((a, b) => botPos.distanceTo(a.position) - botPos.distanceTo(b.position));
  }

  return blocks;
}

function deduplicateChests(chestBlocks) {
  const seen = new Set();
  const unique = [];

  for (const block of chestBlocks) {
    const key = block.position.x + ',' + block.position.y + ',' + block.position.z;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(block);
    }
  }

  const merged = [];
  const usedDouble = new Set();

  for (const block of unique) {
    const key = block.position.x + ',' + block.position.y + ',' + block.position.z;
    if (usedDouble.has(key)) continue;

    const pos = block.position;
    const neighbors = [
      { dx: 1, dy: 0, dz: 0 },
      { dx: -1, dy: 0, dz: 0 },
      { dx: 0, dy: 0, dz: 1 },
      { dx: 0, dy: 0, dz: -1 },
    ];

    let isDouble = false;
    for (const n of neighbors) {
      const nPos = pos.offset(n.dx, n.dy, n.dz);
      const nBlock = unique.find(b =>
        b.position.x === nPos.x &&
        b.position.y === nPos.y &&
        b.position.z === nPos.z &&
        !usedDouble.has(b.position.x + ',' + b.position.y + ',' + b.position.z)
      );
      if (nBlock) {
        const nKey = nPos.x + ',' + nPos.y + ',' + nPos.z;
        usedDouble.add(nKey);
        isDouble = true;
        break;
      }
    }

    merged.push({ block, isDouble });
  }

  return merged;
}

function findAttachedSign(bot, chestBlock) {
  const pos = chestBlock.position;
  const faces = [
    { dx: 0, dy: 0, dz: -1, name: 'north' },
    { dx: 0, dy: 0, dz: 1, name: 'south' },
    { dx: -1, dy: 0, dz: 0, name: 'west' },
    { dx: 1, dy: 0, dz: 0, name: 'east' },
    { dx: 0, dy: 1, dz: 0, name: 'above' },
    { dx: 0, dy: -1, dz: 0, name: 'below' },
    { dx: -1, dy: 0, dz: -1, name: 'northwest' },
    { dx: 1, dy: 0, dz: -1, name: 'northeast' },
    { dx: -1, dy: 0, dz: 1, name: 'southwest' },
    { dx: 1, dy: 0, dz: 1, name: 'southeast' },
    { dx: 0, dy: 1, dz: -1, name: 'above_north' },
    { dx: 0, dy: 1, dz: 1, name: 'above_south' },
    { dx: -1, dy: 1, dz: 0, name: 'above_west' },
    { dx: 1, dy: 1, dz: 0, name: 'above_east' },
  ];

  for (const face of faces) {
    const signPos = pos.offset(face.dx, face.dy, face.dz);
    const block = bot.blockAt(signPos);
    if (block && (block.name.includes('sign') || block.name.endsWith('_wall_sign'))) {
      return block;
    }
  }

  return null;
}

function readSignLines(signBlock) {
  const entity = signBlock?.entity;
  if (!entity) {
    return [];
  }

  if (entity.value && typeof entity.value === 'object') {
    const val = entity.value;
    const lines = [];
    for (let i = 1; i <= 4; i++) {
      const key = 'Text' + i;
      const raw = val[key];
      if (!raw) {
        lines.push('');
        continue;
      }
      let text = '';
      if (typeof raw === 'string') {
        text = raw;
      } else if (typeof raw === 'object') {
        text = raw.value || raw.text || '';
      }
      text = text.replace(/^"|"$/g, '').trim();
      lines.push(text);
    }
    return lines;
  }

  const lines = [];
  for (let i = 1; i <= 4; i++) {
    const raw = entity['Text' + i] || entity['text' + i] || '';
    let text = '';
    if (typeof raw === 'string') {
      text = raw;
    } else if (typeof raw === 'object' && raw !== null) {
      text = raw.value || raw.text || '';
    }
    text = text.replace(/^"|"$/g, '').trim();
    lines.push(text);
  }

  return lines;
}

function parseSignData(lines) {
  const data = {};
  for (const line of lines) {
    const cleaned = line.replace(/["{}]/g, '').trim();
    const parts = cleaned.split('#').filter(Boolean);
    for (const part of parts) {
      const match = part.match(/^(.+?):(.+)$/);
      if (match) {
        data[match[1].trim().toLowerCase()] = match[2].trim();
      }
    }
  }
  return data;
}

function readContainerContents(bot, container) {
  const items = container.slots
    .filter(slot => slot !== null)
    .map(slot => ({
      name: bot.registry.items[slot.type]?.name || 'unknown',
      count: slot.count,
      slot: slot.slot,
    }));

  return { items, totalSlots: container.slots.length };
}

async function pathTo(bot, pos, range = 2.0, timeoutMs = 25000) {
  if (!bot || !bot.pathfinder) {
    throw new Error('Bot pathfinder is not initialized');
  }

  const targetVec = { x: Number(pos.x), y: Number(pos.y), z: Number(pos.z) };

  if (bot.entity && bot.entity.position) {
    const currentDist = bot.entity.position.distanceTo(targetVec);
    if (currentDist <= Math.max(range, 2.0) + 0.3) {
      if (bot.pathfinder.isMoving()) {
        bot.pathfinder.stop();
      }
      return;
    }
  }

  if (bot.pathfinder.movements) {
    bot.pathfinder.movements.canDig = false;
    bot.pathfinder.movements.scafoldingBlocks = [];
    bot.pathfinder.movements.allowSprinting = false;
    bot.pathfinder.movements.allowFreeMotion = true;
    bot.pathfinder.movements.allowParkour = true;
  }

  const attemptPathing = (goal, timeoutMs) => {
    return new Promise((resolve, reject) => {
      let settled = false;

      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (bot) {
          bot.removeListener('goal_reached', onGoalReached);
          bot.removeListener('path_stop', onPathStop);
          bot.removeListener('path_reset', onPathReset);
        }
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      };

      const onGoalReached = () => finish();

      const onPathStop = () => {
        if (bot.entity && bot.entity.position && bot.entity.position.distanceTo(targetVec) <= Math.max(range, 2.0) + 0.5) {
          finish();
        } else {
          finish(new Error('Pathfinding stopped before reaching goal'));
        }
      };

      const onPathReset = (reason) => {
        if (reason === 'goal_updated' || reason === 'did_not_converge') {
          finish(new Error('Pathfinding reset: ' + reason));
        }
      };

      const timer = setTimeout(() => {
        if (bot && bot.pathfinder) {
          bot.pathfinder.stop();
        }
        finish(new Error('Pathfinding timeout after ' + timeoutMs + 'ms'));
      }, timeoutMs);

      bot.once('goal_reached', onGoalReached);
      bot.once('path_stop', onPathStop);
      bot.once('path_reset', onPathReset);

      bot.pathfinder.setGoal(goal);
    });
  };

  const primaryGoal = (typeof goals.GoalGetToBlock === 'function')
    ? new goals.GoalGetToBlock(targetVec.x, targetVec.y, targetVec.z)
    : new goals.GoalNear(targetVec.x, targetVec.y, targetVec.z, range);

  try {
    await attemptPathing(primaryGoal, Math.floor(timeoutMs * 0.6));
    return;
  } catch (primaryErr) {
    if (bot.entity && bot.entity.position && bot.entity.position.distanceTo(targetVec) <= Math.max(range, 2.0) + 0.5) {
      if (bot.pathfinder.isMoving()) bot.pathfinder.stop();
      return;
    }

    const fallbackGoal = new goals.GoalNear(targetVec.x, targetVec.y, targetVec.z, Math.max(range, 2.5));
    try {
      await attemptPathing(fallbackGoal, Math.floor(timeoutMs * 0.4));
      return;
    } catch (_) {
      if (bot.entity && bot.entity.position && bot.entity.position.distanceTo(targetVec) <= 3.0) {
        if (bot.pathfinder.isMoving()) bot.pathfinder.stop();
        return;
      }
      throw new Error('Could not pathfind to (' + targetVec.x + ',' + targetVec.y + ',' + targetVec.z + '): ' + primaryErr.message);
    }
  }
}

async function handleRescanChest(bot, request = {}) {
  const requestId = request.requestId;
  const fail = (error) => parentPort.postMessage({
    type: 'rescan_error',
    data: { requestId, error: error?.message || 'Chest rescan failed.' },
  });
  if (!requestId) return;
  if (scanning || activeDeliveryId) {
    fail(new Error('The bot is already scanning or handling a delivery.'));
    return;
  }

  scanning = true;
  try {
    const { x, y, z } = request;
    if (![x, y, z].every(Number.isSafeInteger)
      || Math.abs(x) > 29999984 || Math.abs(z) > 29999984 || y < -64 || y > 320) {
      throw new Error('Rescan coordinates are invalid.');
    }
    const pos = new (require('vec3').Vec3)(x, y, z);
    await pathTo(bot, pos, 1);
    const block = bot.blockAt(pos);
    if (!block || !['chest', 'trapped_chest'].includes(block.name)) {
      throw new Error('No chest was found at the requested coordinates.');
    }
    const chest = await scanSingleChest(bot, { block, isDouble: false }, false);
    if (!chest) throw new Error('The chest could not be opened or scanned.');
    parentPort.postMessage({ type: 'rescan_complete', data: { requestId, chest } });
  } catch (error) {
    fail(error);
  } finally {
    scanning = false;
  }
}

async function scanSingleChest(bot, blockInfo, scanMarkedOnly) {
  const { block, isDouble } = blockInfo;
  const pos = block.position;

  await pathTo(bot, pos);

  let signData = null;
  let chestName = null;

  const signBlock = findAttachedSign(bot, block);
  if (signBlock) {
    const lines = readSignLines(signBlock);
    parentPort.postMessage({ type: 'scan_log', data: { message: 'Sign at ' + block.position.x + ',' + block.position.y + ',' + block.position.z + ' lines: ' + JSON.stringify(lines) } });
    signData = parseSignData(lines);
    chestName = signData.name || null;

    if (scanMarkedOnly && !chestName) {
      return null;
    }
  }

  const container = await openChestSafely(bot, block);
  if (!container) return null;
  const contents = readContainerContents(bot, container);
  container.close();

  if (!chestName) {
    const primaryItem = contents.items[0]?.name;
    if (primaryItem) {
      chestName = 'unnamed:' + primaryItem;
    } else {
      chestName = 'empty:' + pos.x + ',' + pos.y + ',' + pos.z;
    }
  }

  return {
    name: chestName,
    x: pos.x,
    y: pos.y,
    z: pos.z,
    isDouble: isDouble,
    item: contents.items[0]?.name || 'unknown',
    itemCount: contents.items[0]?.count || 0,
    allItems: contents.items,
    source: signData ? 'sign' : 'scan',
    signData,
    status: 'active',
    lastScanned: Date.now(),
  };
}

// Start bot with worker data
createBot(workerData);
