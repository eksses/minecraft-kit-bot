import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import { db, schema } from '../db/index.js';
import { and, eq, isNull, or } from 'drizzle-orm';
import { normalizeItemName, validateDeliveryCount, validatePlayerName } from './delivery-logic.js';

export class TradingService extends EventEmitter {
  constructor(botLifecycleManager) {
    super();
    this.botLifecycleManager = botLifecycleManager;
  }

  async getBotChests(botId, bot = this.botLifecycleManager.getBot(botId)) {
    if (!bot?.userId) return [];
    const serverCondition = bot.serverId
      ? or(isNull(schema.chestLocations.serverId), eq(schema.chestLocations.serverId, bot.serverId))
      : isNull(schema.chestLocations.serverId);
    return db.select().from(schema.chestLocations).where(and(
      eq(schema.chestLocations.userId, bot.userId),
      eq(schema.chestLocations.status, 'active'),
      or(eq(schema.chestLocations.botId, botId), isNull(schema.chestLocations.botId)),
      serverCondition,
    ));
  }

  async fulfillOrder(botId, playerName, chestName, count = 1, options = {}) {
    const bot = this.botLifecycleManager.getBot(botId);
    if (!bot) return { success: false, error: 'Bot not found' };
    if (bot.status !== 'IDLE') return { success: false, error: 'Bot is busy or not connected' };

    let safePlayerName;
    try {
      safePlayerName = validatePlayerName(playerName);
    } catch (error) {
      return { success: false, error: error.message };
    }

    let chest;
    try {
      chest = await this.findChestByName(botId, chestName);
    } catch (error) {
      return { success: false, error: error.message };
    }
    if (!chest) return { success: false, error: `Chest "${chestName}" not found` };

    let safeCount;
    try {
      safeCount = validateDeliveryCount(count, Math.min(64, Number(chest.maxWithdrawPerOrder) || 64));
    } catch (error) {
      return { success: false, error: error.message };
    }

    const deliveryConfig = bot.deliveryConfig || {};
    if (deliveryConfig.DELIVERY_MODE !== 'ELYTRA' && !safePlayerName) {
      return { success: false, error: 'A Minecraft username is required for TPA delivery.' };
    }

    const storageChests = await this.getBotChests(botId, bot);

    const requestId = options.requestId || randomUUID();
    const request = {
      ...options,
      requestId,
      chestId: chest.id,
      sourceChestName: chest.name,
      storageChests,
      maxCount: Math.min(64, Number(chest.maxWithdrawPerOrder) || 64),
    };

    const handleComplete = (data) => {
      if (data?.requestId !== requestId) return;
      bot.removeListener('item_taken', handleComplete);
      bot.removeListener('item_take_error', handleError);
      this.emit('order_complete', {
        requestId,
        botId,
        chestId: chest.id,
        playerName: safePlayerName,
        chestName: chest.name,
        itemName: chest.itemName,
        count: safeCount,
        result: data,
      });
    };
    const handleError = (data) => {
      if (data?.requestId !== requestId) return;
      bot.removeListener('item_taken', handleComplete);
      bot.removeListener('item_take_error', handleError);
      this.emit('order_failed', {
        requestId,
        botId,
        chestId: chest.id,
        playerName: safePlayerName,
        chestName: chest.name,
        itemName: chest.itemName,
        error: data.error,
      });
    };

    bot.on('item_taken', handleComplete);
    bot.on('item_take_error', handleError);

    try {
      bot.takeItem(
        chest.x,
        chest.y,
        chest.z,
        chest.itemName,
        safeCount,
        safePlayerName,
        {
          ...request,
          targetX: options.targetX,
          targetZ: options.targetZ,
          hasExplicitCoords: options.hasExplicitCoords === true,
        },
      );
    } catch (error) {
      bot.removeListener('item_taken', handleComplete);
      bot.removeListener('item_take_error', handleError);
      return { success: false, error: error.message };
    }

    return {
      success: true,
      requestId,
      chest: chest.name,
      itemName: chest.itemName,
      count: safeCount,
      status: 'IN_PROGRESS',
    };
  }

  async findChestByName(botId, chestName) {
    if (typeof chestName !== 'string' || !chestName.trim()) return null;
    const target = normalizeItemName(chestName);
    const chests = await this.getBotChests(botId);
    const exact = chests.filter((chest) => normalizeItemName(chest.name) === target);
    const exactBotMatches = exact.filter((chest) => chest.botId === botId);
    const exactSharedMatches = exact.filter((chest) => !chest.botId);
    if (exactBotMatches.length > 1) throw new Error(`More than one active chest is named "${chestName}".`);
    if (exactBotMatches.length === 1) return exactBotMatches[0];
    if (exactSharedMatches.length > 1) throw new Error(`More than one active shared chest is named "${chestName}".`);
    if (exactSharedMatches.length === 1) return exactSharedMatches[0];

    const matches = chests.filter((chest) => {
      const name = normalizeItemName(chest.name);
      return name.startsWith(`${target}_`) || normalizeItemName(chest.itemName) === target;
    });
    const botMatches = matches.filter((chest) => chest.botId === botId);
    const sharedMatches = matches.filter((chest) => !chest.botId);
    const candidates = botMatches.length > 0 ? botMatches : sharedMatches;
    if (candidates.length === 1) return candidates[0];
    if (candidates.length > 1) throw new Error(`"${chestName}" matches several kits. Use the full kit name.`);
    return null;
  }

  async getAvailableItems(botId) {
    const chests = await this.getBotChests(botId);

    return chests
      .filter((chest) => chest.name && !chest.name.startsWith('empty:'))
      .map((chest) => ({
        name: chest.name,
        itemName: chest.itemName,
        count: chest.itemCount || 0,
        chestId: chest.id,
        position: { x: chest.x, y: chest.y, z: chest.z },
      }));
  }
}
