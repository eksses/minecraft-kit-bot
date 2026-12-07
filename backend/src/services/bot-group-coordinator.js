import { EventEmitter } from 'events';

// The database retains legacy swarms/swarm_id identifiers for compatibility.
import { randomUUID } from 'crypto';
import { and, asc, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { botLifecycleManager } from './bot-lifecycle.js';
import { normalizeItemName, validateDeliveryCount, validatePlayerName, validateTargetCoordinates } from './delivery-logic.js';

const LOAD_BALANCING = new Set(['nearest', 'least-busy', 'round-robin']);

function parseIntegerInput(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value);
  return NaN;
}

export class BotGroupCoordinator extends EventEmitter {
  constructor() {
    super();
    this.schedulerInterval = null;
    this.processingQueue = false;
    this.SCHEDULER_INTERVAL_MS = 1000;
    this.roundRobinIndexes = new Map();

    botLifecycleManager.on('bot:status', ({ botId, userId, status }) => {
      if (status === 'OFFLINE' || status === 'ERROR') {
        void this.handleBotFailure(botId, `Bot status changed to ${status}`, userId).catch((error) => {
          console.error('[BotGroup] Failed to release tasks for bot:', error.message);
        });
      }
    });
  }

  async start() {
    if (this.schedulerInterval) return;
    const recovered = await db.update(schema.deliveryQueue)
      .set({
        status: 'PENDING',
        assignedBotId: null,
        lockedAt: null,
        startedAt: null,
        completedAt: null,
        errorMessage: 'Recovered after an interrupted server session.',
      })
      .where(or(
        eq(schema.deliveryQueue.status, 'LOCKED'),
        eq(schema.deliveryQueue.status, 'IN_PROGRESS'),
        eq(schema.deliveryQueue.status, 'RETRY'),
      ))
      .returning({ id: schema.deliveryQueue.id });
    if (recovered.length > 0) {
      console.warn(`[BotGroup] Requeued ${recovered.length} interrupted delivery task(s).`);
    }
    if (this.schedulerInterval) return;
    this.schedulerInterval = setInterval(() => {
      void this.processQueue().catch((error) => console.error('[BotGroup] Queue processing failed:', error.message));
    }, this.SCHEDULER_INTERVAL_MS);
    console.log('Bot group coordinator started');
  }

  stop() {
    if (this.schedulerInterval) clearInterval(this.schedulerInterval);
    this.schedulerInterval = null;
    console.log('Bot group coordinator stopped');
  }

  async createGroup(userId, name, description, loadBalancing = 'nearest', maxConcurrent = 5) {
    const safeName = typeof name === 'string' ? name.trim() : '';
    if (!safeName || safeName.length > 80) throw new Error('Bot group name must be between 1 and 80 characters.');
    const strategy = String(loadBalancing || 'nearest').toLowerCase().replaceAll('_', '-');
    if (!LOAD_BALANCING.has(strategy)) throw new Error('Unsupported load-balancing strategy.');
    const concurrency = Number(maxConcurrent ?? 5);
    if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 100) {
      throw new Error('Maximum concurrent deliveries must be between 1 and 100.');
    }

    const groupId = randomUUID();
    await db.insert(schema.botGroups).values({
      id: groupId,
      userId,
      name: safeName,
      description: typeof description === 'string' ? description.trim().slice(0, 500) : null,
      loadBalancing: strategy,
      maxConcurrent: concurrency,
      createdAt: new Date(),
    });
    return { id: groupId, name: safeName, loadBalancing: strategy, maxConcurrent: concurrency };
  }

  async getGroup(groupId) {
    const result = await db.select().from(schema.botGroups).where(eq(schema.botGroups.id, groupId));
    return result[0] || null;
  }

  async getUserGroups(userId) {
    return db.select().from(schema.botGroups).where(eq(schema.botGroups.userId, userId));
  }

  async updateGroup(groupId, updates, userId = null) {
    const safeUpdates = {};
    if (updates.name !== undefined) {
      const name = typeof updates.name === 'string' ? updates.name.trim() : '';
      if (!name || name.length > 80) throw new Error('Bot group name must be between 1 and 80 characters.');
      safeUpdates.name = name;
    }
    if (updates.description !== undefined) safeUpdates.description = String(updates.description || '').trim().slice(0, 500);
    if (updates.loadBalancing !== undefined) {
      const strategy = String(updates.loadBalancing).toLowerCase().replaceAll('_', '-');
      if (!LOAD_BALANCING.has(strategy)) throw new Error('Unsupported load-balancing strategy.');
      safeUpdates.loadBalancing = strategy;
    }
    if (updates.maxConcurrent !== undefined) {
      const concurrency = Number(updates.maxConcurrent);
      if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 100) {
        throw new Error('Maximum concurrent deliveries must be between 1 and 100.');
      }
      safeUpdates.maxConcurrent = concurrency;
    }
    if (Object.keys(safeUpdates).length === 0) return false;

    const condition = userId
      ? and(eq(schema.botGroups.id, groupId), eq(schema.botGroups.userId, userId))
      : eq(schema.botGroups.id, groupId);
    const updated = await db.update(schema.botGroups).set(safeUpdates).where(condition).returning({ id: schema.botGroups.id });
    return updated.length > 0;
  }

  async deleteGroup(groupId, userId = null) {
    const condition = userId
      ? and(eq(schema.botGroups.id, groupId), eq(schema.botGroups.userId, userId))
      : eq(schema.botGroups.id, groupId);
    const deleted = await db.delete(schema.botGroups).where(condition).returning({ id: schema.botGroups.id });
    this.roundRobinIndexes.delete(groupId);
    return deleted.length > 0;
  }

  async addBotToGroup(botId, groupId, userId = null) {
    const botConditions = [eq(schema.bots.id, botId)];
    if (userId) botConditions.push(eq(schema.bots.userId, userId));
    const group = await this.getGroup(groupId);
    if (!group || (userId && group.userId !== userId)) return false;
    const updated = await db.update(schema.bots)
      .set({ groupId })
      .where(and(...botConditions))
      .returning({ id: schema.bots.id });
    return updated.length > 0;
  }

  async removeBotFromGroup(botId, groupId = null, userId = null) {
    const conditions = [eq(schema.bots.id, botId)];
    if (groupId) conditions.push(eq(schema.bots.groupId, groupId));
    if (userId) conditions.push(eq(schema.bots.userId, userId));
    const updated = await db.update(schema.bots)
      .set({ groupId: null })
      .where(and(...conditions))
      .returning({ id: schema.bots.id });
    return updated.length > 0;
  }

  async getGroupBots(groupId) {
    const group = await this.getGroup(groupId);
    if (!group) return [];
    return db.select().from(schema.bots).where(and(
      eq(schema.bots.groupId, groupId),
      eq(schema.bots.userId, group.userId),
    ));
  }

  async setGroupMemory(groupId, key, value, expiresAt = null) {
    const cleanKey = typeof key === 'string' ? key.trim() : '';
    if (!cleanKey || cleanKey.length > 128) throw new Error('Memory key must be between 1 and 128 characters.');
    const expiration = expiresAt ? new Date(expiresAt) : null;
    if (expiration && Number.isNaN(expiration.getTime())) throw new Error('Invalid memory expiration time.');

    const existing = await db.select().from(schema.groupMemory).where(and(
      eq(schema.groupMemory.groupId, groupId),
      eq(schema.groupMemory.key, cleanKey),
    ));
    if (existing.length > 0) {
      await db.update(schema.groupMemory)
        .set({ value: JSON.stringify(value), expiresAt: expiration, updatedAt: new Date() })
        .where(eq(schema.groupMemory.id, existing[0].id));
    } else {
      await db.insert(schema.groupMemory).values({
        id: randomUUID(), groupId, key: cleanKey, value: JSON.stringify(value), expiresAt: expiration, updatedAt: new Date(),
      });
    }
  }

  async getGroupMemory(groupId, key) {
    const result = await db.select().from(schema.groupMemory).where(and(
      eq(schema.groupMemory.groupId, groupId),
      eq(schema.groupMemory.key, key),
    ));
    const record = result[0];
    if (!record) return null;
    if (record.expiresAt && record.expiresAt < new Date()) {
      await db.delete(schema.groupMemory).where(eq(schema.groupMemory.id, record.id));
      return null;
    }
    try { return JSON.parse(record.value); } catch { return null; }
  }

  async deleteGroupMemory(groupId, key) {
    await db.delete(schema.groupMemory).where(and(
      eq(schema.groupMemory.groupId, groupId),
      eq(schema.groupMemory.key, key),
    ));
  }

  async getAllGroupMemory(groupId) {
    const records = await db.select().from(schema.groupMemory).where(eq(schema.groupMemory.groupId, groupId));
    const now = new Date();
    return records
      .filter((record) => !record.expiresAt || record.expiresAt >= now)
      .map((record) => {
        try { return { key: record.key, value: JSON.parse(record.value) }; }
        catch { return { key: record.key, value: null }; }
      });
  }

  async createGroupTask(groupId, userId, taskData = {}) {
    const group = await this.getGroup(groupId);
    if (!group || group.userId !== userId) throw new Error('Bot group not found or access denied.');
    if (!taskData || typeof taskData !== 'object' || Array.isArray(taskData)) throw new Error('Task data must be an object.');
    const itemName = typeof taskData.itemName === 'string' ? taskData.itemName.trim() : '';
    const sourceChestName = typeof taskData.sourceChestName === 'string' ? taskData.sourceChestName.trim() : '';
    if (!itemName || itemName.length > 64) throw new Error('An item name is required (maximum 64 characters).');
    if (sourceChestName.length > 80) throw new Error('Source chest name must be at most 80 characters.');
    if (!normalizeItemName(itemName)) throw new Error('A valid item name is required.');
    const itemCount = validateDeliveryCount(taskData.itemCount ?? 1, 64);
    const target = validateTargetCoordinates(taskData.targetX, taskData.targetZ);
    const targetY = parseIntegerInput(taskData.targetY ?? 70);
    if (!Number.isSafeInteger(targetY) || targetY < -64 || targetY > 320) throw new Error('Target Y must be a whole number between -64 and 320.');
    let targetPlayer = null;
    if (taskData.targetPlayer) targetPlayer = validatePlayerName(taskData.targetPlayer);
    const priority = parseIntegerInput(taskData.priority ?? 0);
    const maxRetries = parseIntegerInput(taskData.maxRetries ?? 3);
    if (!Number.isSafeInteger(priority) || priority < -1000 || priority > 1000) throw new Error('Priority must be between -1000 and 1000.');
    if (!Number.isSafeInteger(maxRetries) || maxRetries < 1 || maxRetries > 10) throw new Error('Retries must be between 1 and 10.');

    const activeChests = await db.select().from(schema.chestLocations).where(and(
      eq(schema.chestLocations.userId, userId),
      eq(schema.chestLocations.status, 'active'),
    ));
    const itemKey = normalizeItemName(itemName);
    const requestedChestKey = normalizeItemName(sourceChestName);
    const matchingChests = activeChests.filter((chest) =>
      normalizeItemName(chest.itemName) === itemKey
      && (!requestedChestKey || normalizeItemName(chest.name) === requestedChestKey),
    );
    if (matchingChests.length === 0) {
      throw new Error(sourceChestName
        ? `No active chest named "${sourceChestName}" contains "${itemName}".`
        : `No active source chest contains "${itemName}".`);
    }
    const groupBots = await this.getGroupBots(groupId);
    if (groupBots.length > 0 && !groupBots.some((bot) => {
      try { this.selectSourceChest({ itemName, sourceChestName }, activeChests, bot.id, bot.serverId ?? null); return true; }
      catch { return false; }
    })) {
      throw new Error('No bot in this group has an unambiguous active source chest for this task.');
    }

    const taskId = randomUUID();
    await db.insert(schema.deliveryQueue).values({
      id: taskId,
      groupId,
      userId,
      itemName,
      itemCount,
      targetX: target.x,
      targetY,
      targetZ: target.z,
      targetPlayer,
      sourceChestName: sourceChestName || null,
      priority,
      maxRetries,
      createdAt: new Date(),
    });
    this.emit('task:created', { taskId, groupId, userId });
    return { id: taskId, status: 'PENDING' };
  }

  async getTask(taskId) {
    const result = await db.select().from(schema.deliveryQueue).where(eq(schema.deliveryQueue.id, taskId));
    return result[0] || null;
  }

  async getGroupTasks(groupId, status = null) {
    const group = await this.getGroup(groupId);
    if (!group) return [];
    const conditions = [
      eq(schema.deliveryQueue.groupId, groupId),
      eq(schema.deliveryQueue.userId, group.userId),
    ];
    if (status) conditions.push(eq(schema.deliveryQueue.status, status));
    return db.select().from(schema.deliveryQueue).where(and(...conditions));
  }

  async getPendingTasks(groupId, userId) {
    return db.select().from(schema.deliveryQueue).where(and(
      eq(schema.deliveryQueue.groupId, groupId),
      eq(schema.deliveryQueue.userId, userId),
      eq(schema.deliveryQueue.status, 'PENDING'),
    )).orderBy(desc(schema.deliveryQueue.priority), asc(schema.deliveryQueue.createdAt));
  }

  async cancelTask(taskId, userId = null) {
    const conditions = [
      eq(schema.deliveryQueue.id, taskId),
      eq(schema.deliveryQueue.status, 'PENDING'),
    ];
    if (userId) conditions.push(eq(schema.deliveryQueue.userId, userId));
    const updated = await db.update(schema.deliveryQueue)
      .set({ status: 'FAILED', errorMessage: 'Cancelled by user' })
      .where(and(...conditions))
      .returning({ id: schema.deliveryQueue.id, groupId: schema.deliveryQueue.groupId, userId: schema.deliveryQueue.userId });
    if (updated[0]) this.emit('task:cancelled', { taskId, groupId: updated[0].groupId, userId: updated[0].userId });
    return updated.length > 0;
  }

  async processQueue() {
    if (this.processingQueue) return;
    this.processingQueue = true;
    try {
      const activeGroups = await db.select().from(schema.botGroups);
      for (const group of activeGroups) await this.processGroupQueue(group);
    } finally {
      this.processingQueue = false;
    }
  }

  async processGroupQueue(group) {
    const pendingTasks = await this.getPendingTasks(group.id, group.userId);
    if (pendingTasks.length === 0) return;
    const groupBots = await this.getGroupBots(group.id);
    const idleBots = groupBots.filter((bot) => botLifecycleManager.getBot(bot.id)?.status === 'IDLE');
    if (idleBots.length === 0) return;

    const activeTasks = await this.getGroupTasks(group.id, 'IN_PROGRESS');
    const lockedTasks = await this.getGroupTasks(group.id, 'LOCKED');
    let totalActive = activeTasks.length + lockedTasks.length;
    for (const task of pendingTasks) {
      if (totalActive >= group.maxConcurrent || idleBots.length === 0) break;
      const eligibleBots = await this.getEligibleBots(task, idleBots);
      if (eligibleBots.length === 0) continue;
      const assignedBot = await this.findBestBot(group, eligibleBots, task);
      if (!assignedBot) continue;
      const locked = await this.lockAndAssignTask(task, assignedBot);
      if (locked) {
        idleBots.splice(idleBots.indexOf(assignedBot), 1);
        totalActive++;
      }
    }
  }

  selectSourceChest(task, chests, botId, serverId = undefined) {
    const compatibleChests = serverId === undefined
      ? chests
      : chests.filter((chest) => !chest.serverId || chest.serverId === serverId);
    const requestedName = normalizeItemName(task.sourceChestName || '');
    if (requestedName) {
      const requestedItem = normalizeItemName(task.itemName);
      const matches = compatibleChests.filter((chest) =>
        normalizeItemName(chest.name) === requestedName
        && normalizeItemName(chest.itemName) === requestedItem,
      );
      const botMatches = matches.filter((chest) => chest.botId === botId);
      if (botMatches.length === 1) return botMatches[0];
      if (botMatches.length > 1) throw new Error(`Several source chests named "${task.sourceChestName}" are configured for this bot.`);
      const sharedMatches = matches.filter((chest) => !chest.botId);
      if (sharedMatches.length === 1) return sharedMatches[0];
      if (sharedMatches.length > 1 || matches.length > 1) throw new Error(`Several source chests are named "${task.sourceChestName}".`);
      throw new Error(`Source chest "${task.sourceChestName}" was not found for this bot.`);
    }

    const itemKey = normalizeItemName(task.itemName);
    const matches = compatibleChests.filter((chest) => normalizeItemName(chest.itemName) === itemKey);
    const botMatches = matches.filter((chest) => chest.botId === botId);
    const candidates = botMatches.length > 0 ? botMatches : matches.filter((chest) => !chest.botId);
    if (candidates.length === 1) return candidates[0];
    if (candidates.length > 1) throw new Error(`More than one chest contains "${task.itemName}". Set a sourceChestName to choose the correct kit.`);
    throw new Error(`No active source chest contains "${task.itemName}".`);
  }

  async getEligibleBots(task, idleBots) {
    if (idleBots.length === 0) return [];
    const chests = await db.select().from(schema.chestLocations).where(and(
      eq(schema.chestLocations.userId, task.userId),
      eq(schema.chestLocations.status, 'active'),
      or(isNull(schema.chestLocations.botId), ...idleBots.map((bot) => eq(schema.chestLocations.botId, bot.id))),
    ));
    return idleBots.filter((bot) => {
      try {
        this.selectSourceChest(task, chests, bot.id, bot.serverId ?? null);
        return true;
      } catch {
        return false;
      }
    });
  }

  async findBestBot(group, idleBots, task) {
    switch (group.loadBalancing) {
      case 'nearest': return this.findNearestBot(idleBots, task);
      case 'least-busy': return this.findLeastBusyBot(idleBots, group.id, group.userId);
      case 'round-robin': return this.findRoundRobinBot(idleBots, group.id);
      default: return idleBots[0] || null;
    }
  }

  findNearestBot(idleBots, task) {
    return [...idleBots].sort((a, b) => {
      const pa = botLifecycleManager.getBot(a.id)?.position || { x: 0, y: 0, z: 0 };
      const pb = botLifecycleManager.getBot(b.id)?.position || { x: 0, y: 0, z: 0 };
      const da = Math.hypot(pa.x - task.targetX, pa.y - task.targetY, pa.z - task.targetZ);
      const db = Math.hypot(pb.x - task.targetX, pb.y - task.targetY, pb.z - task.targetZ);
      return da - db;
    })[0] || null;
  }

  async findLeastBusyBot(idleBots, groupId, userId) {
    const counts = await db.select({ botId: schema.deliveryQueue.assignedBotId, count: sql`count(*)` })
      .from(schema.deliveryQueue)
      .where(and(
        eq(schema.deliveryQueue.groupId, groupId),
        eq(schema.deliveryQueue.userId, userId),
        or(eq(schema.deliveryQueue.status, 'LOCKED'), eq(schema.deliveryQueue.status, 'IN_PROGRESS')),
      ))
      .groupBy(schema.deliveryQueue.assignedBotId);
    const countByBot = new Map(counts.map((row) => [row.botId, row.count]));
    return [...idleBots].sort((a, b) => (countByBot.get(a.id) || 0) - (countByBot.get(b.id) || 0))[0] || null;
  }

  findRoundRobinBot(idleBots, groupId) {
    if (idleBots.length === 0) return null;
    const index = (this.roundRobinIndexes.get(groupId) || 0) % idleBots.length;
    this.roundRobinIndexes.set(groupId, index + 1);
    return idleBots[index];
  }

  async lockAndAssignTask(task, bot) {
    const now = new Date();
    const locked = await db.update(schema.deliveryQueue)
      .set({ status: 'LOCKED', assignedBotId: bot.id, lockedAt: now })
      .where(and(
        eq(schema.deliveryQueue.id, task.id),
        eq(schema.deliveryQueue.status, 'PENDING'),
      ))
      .returning({ id: schema.deliveryQueue.id });
    if (locked.length === 0) return false;

    this.emit('task:locked', { taskId: task.id, groupId: task.groupId, botId: bot.id, userId: task.userId });
    return this.startTask(task.id);
  }

  async findSourceChest(task, botId, serverId = undefined) {
    const chests = await db.select().from(schema.chestLocations).where(and(
      eq(schema.chestLocations.userId, task.userId),
      or(eq(schema.chestLocations.botId, botId), isNull(schema.chestLocations.botId)),
      eq(schema.chestLocations.status, 'active'),
    ));
    return this.selectSourceChest(task, chests, botId, serverId);
  }

  async startTask(taskId) {
    const task = await this.getTask(taskId);
    if (!task || task.status !== 'LOCKED') return false;
    const assignedBots = await db.select({ id: schema.bots.id, userId: schema.bots.userId, groupId: schema.bots.groupId, serverId: schema.bots.serverId })
      .from(schema.bots).where(and(
        eq(schema.bots.id, task.assignedBotId),
        eq(schema.bots.userId, task.userId),
        eq(schema.bots.groupId, task.groupId),
      )).limit(1);
    const botInstance = botLifecycleManager.getBot(task.assignedBotId);
    if (!assignedBots.length || !botInstance || botInstance.userId !== task.userId || botInstance.status !== 'IDLE') {
      await this.releaseTask(taskId, 'Assigned bot is no longer available.');
      return false;
    }

    let sourceChest;
    let storageChests;
    try {
      const serverId = assignedBots[0].serverId;
      sourceChest = await this.findSourceChest(task, task.assignedBotId, serverId);
      storageChests = await db.select().from(schema.chestLocations).where(and(
        eq(schema.chestLocations.userId, task.userId),
        or(eq(schema.chestLocations.botId, task.assignedBotId), isNull(schema.chestLocations.botId)),
        eq(schema.chestLocations.status, 'active'),
        serverId
          ? or(isNull(schema.chestLocations.serverId), eq(schema.chestLocations.serverId, serverId))
          : isNull(schema.chestLocations.serverId),
      ));
      if (botInstance.deliveryConfig?.DELIVERY_MODE !== 'ELYTRA' && !task.targetPlayer) {
        throw new Error('A targetPlayer is required for TPA delivery tasks.');
      }
      if (task.targetPlayer) validatePlayerName(task.targetPlayer);
    } catch (error) {
      await this.releaseTask(taskId, error.message);
      return false;
    }

    const updated = await db.update(schema.deliveryQueue)
      .set({ status: 'IN_PROGRESS', startedAt: new Date() })
      .where(and(
        eq(schema.deliveryQueue.id, taskId),
        eq(schema.deliveryQueue.status, 'LOCKED'),
      ))
      .returning({ id: schema.deliveryQueue.id });
    if (updated.length === 0) return false;

    const cleanup = () => {
      botInstance.removeListener('item_taken', itemTakenHandler);
      botInstance.removeListener('item_take_error', errorHandler);
    };
    const itemTakenHandler = (data) => {
      if (data?.requestId !== taskId) return;
      cleanup();
      if (data.success) void this.completeTask(taskId);
      else void this.releaseTask(taskId, 'Worker did not confirm delivery.');
    };
    const errorHandler = (data) => {
      if (data?.requestId !== taskId) return;
      cleanup();
      void this.releaseTask(taskId, data.error || 'Delivery failed.');
    };
    botInstance.on('item_taken', itemTakenHandler);
    botInstance.on('item_take_error', errorHandler);

    try {
      botInstance.takeItem(
        sourceChest.x,
        sourceChest.y,
        sourceChest.z,
        sourceChest.itemName,
        task.itemCount,
        task.targetPlayer,
        {
          requestId: taskId,
          chestId: sourceChest.id,
          sourceChestName: sourceChest.name,
          maxCount: Math.min(64, Number(sourceChest.maxWithdrawPerOrder) || 64),
          targetX: task.targetX,
          targetZ: task.targetZ,
          hasExplicitCoords: true,
          storageChests,
        },
      );
    } catch (error) {
      cleanup();
      await this.releaseTask(taskId, error.message);
      return false;
    }

    this.emit('task:started', { taskId, groupId: task.groupId, botId: task.assignedBotId, userId: task.userId });
    return true;
  }

  async completeTask(taskId) {
    const task = await this.getTask(taskId);
    if (!task || task.status !== 'IN_PROGRESS') return false;
    const completed = await db.update(schema.deliveryQueue)
      .set({ status: 'COMPLETED', completedAt: new Date(), errorMessage: null })
      .where(and(eq(schema.deliveryQueue.id, taskId), eq(schema.deliveryQueue.status, 'IN_PROGRESS')))
      .returning({ id: schema.deliveryQueue.id });
    if (completed.length > 0) {
      this.emit('task:completed', { taskId, groupId: task.groupId, botId: task.assignedBotId, userId: task.userId });
      return true;
    }
    return false;
  }

  async releaseTask(taskId, errorMessage = null) {
    const task = await this.getTask(taskId);
    if (!task || !['LOCKED', 'IN_PROGRESS'].includes(task.status)) return false;
    const newRetryCount = (Number(task.retryCount) || 0) + 1;
    const terminal = newRetryCount >= task.maxRetries;
    const update = terminal
      ? {
          status: 'FAILED',
          errorMessage: errorMessage || 'Maximum retries exceeded.',
          retryCount: newRetryCount,
          assignedBotId: null,
          lockedAt: null,
        }
      : {
          status: 'PENDING',
          priority: task.priority + 10,
          retryCount: newRetryCount,
          errorMessage: errorMessage || null,
          assignedBotId: null,
          lockedAt: null,
          startedAt: null,
        };
    const changed = await db.update(schema.deliveryQueue)
      .set(update)
      .where(and(eq(schema.deliveryQueue.id, taskId), or(
        eq(schema.deliveryQueue.status, 'LOCKED'), eq(schema.deliveryQueue.status, 'IN_PROGRESS'),
      )))
      .returning({ id: schema.deliveryQueue.id });
    if (changed.length === 0) return false;

    if (terminal) {
      this.emit('task:failed', { taskId, groupId: task.groupId, botId: task.assignedBotId, userId: task.userId, errorMessage });
    } else {
      this.emit('task:released', { taskId, groupId: task.groupId, botId: task.assignedBotId, userId: task.userId, retryCount: newRetryCount });
    }
    return true;
  }

  async handleBotFailure(botId, error, userId = null) {
    const conditions = [
      eq(schema.deliveryQueue.assignedBotId, botId),
      or(eq(schema.deliveryQueue.status, 'LOCKED'), eq(schema.deliveryQueue.status, 'IN_PROGRESS')),
    ];
    if (userId) conditions.push(eq(schema.deliveryQueue.userId, userId));
    const assignedTasks = await db.select().from(schema.deliveryQueue).where(and(...conditions));
    for (const task of assignedTasks) await this.releaseTask(task.id, `Bot failure: ${error}`);
    if (assignedTasks.length > 0) this.emit('bot:failure', { botId, userId, tasksReleased: assignedTasks.length });
  }

  async getGroupStats(groupId) {
    const group = await this.getGroup(groupId);
    if (!group) {
      return { totalTasks: 0, pendingTasks: 0, activeTasks: 0, completedTasks: 0, failedTasks: 0, totalBots: 0, idleBots: 0, busyBots: 0 };
    }
    const getCount = async (status) => {
      const result = await db.select({ count: sql`count(*)` }).from(schema.deliveryQueue).where(and(
        eq(schema.deliveryQueue.groupId, groupId),
        eq(schema.deliveryQueue.userId, group.userId),
        Array.isArray(status)
          ? or(...status.map((value) => eq(schema.deliveryQueue.status, value)))
          : eq(schema.deliveryQueue.status, status),
      ));
      return Number(result[0]?.count || 0);
    };

    const [totalTasks, pendingTasks, activeTasks, completedTasks, failedTasks, groupBots] = await Promise.all([
      db.select({ count: sql`count(*)` }).from(schema.deliveryQueue).where(and(
        eq(schema.deliveryQueue.groupId, groupId), eq(schema.deliveryQueue.userId, group.userId),
      )).then((r) => Number(r[0]?.count || 0)),
      getCount('PENDING'),
      getCount(['LOCKED', 'IN_PROGRESS']),
      getCount('COMPLETED'),
      getCount('FAILED'),
      this.getGroupBots(groupId),
    ]);
    const idleBots = groupBots.filter((bot) => botLifecycleManager.getBot(bot.id)?.status === 'IDLE').length;
    return {
      totalTasks, pendingTasks, activeTasks, completedTasks, failedTasks,
      totalBots: groupBots.length,
      idleBots,
      busyBots: groupBots.length - idleBots,
    };
  }


}

export const botGroupCoordinator = new BotGroupCoordinator();
