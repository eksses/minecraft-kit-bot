import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import { Worker } from 'worker_threads';

// ============================================================
// BotInstance Class
// ============================================================
export class BotInstance extends EventEmitter {
  constructor(botData, serverConfig, runtimeConfig = {}) {
    super();
    this.id = botData.id;
    this.userId = botData.userId;
    this.serverId = botData.serverId || null;
    this.name = botData.name;
    this.username = botData.username;
    this.serverConfig = serverConfig;
    this.deliveryConfig = runtimeConfig.deliveryConfig || {};
    this.storageChests = runtimeConfig.storageChests || [];
    this.worker = null;
    this.starting = false;
    this.status = 'OFFLINE';
    this.position = { x: 0, y: 0, z: 0 };
    this.health = 20;
    this.food = 20;
    this.saturation = 5;
    this.inventory = [];
    this.currentGroupId = botData.groupId ?? botData.swarmId ?? null;
    this.currentSwarmId = this.currentGroupId; // Deprecated API-facing alias.
    this.currentTask = null;
    this.lastSeen = null;
    this.scanning = false;
    this.scanProgress = null;
    this.activeDeliveryId = null;
    this.stopping = false;
  }

  start() {
    this.stopping = false;
    this.starting = true;
    this.setStatus('CONNECTING');
    this.worker = new Worker(new URL('../workers/bot-worker.js', import.meta.url), {
      workerData: {
        ...this.serverConfig,
        username: this.username,
        botId: this.id,
        userId: this.userId,
        password: this.serverConfig.password || undefined,
        deliveryConfig: this.deliveryConfig,
        storageChests: this.storageChests,
      },
    });

    this.worker.on('message', (msg) => this.handleMessage(msg));
    this.worker.on('error', (err) => {
      console.error('[BotLifecycle] Worker error for', this.name, ':', err.message);
      this.starting = false;
      this.setStatus('ERROR');
      this.failActiveDelivery(err.message);
      this.emit('error', err);
    });
    this.worker.on('exit', (code) => {
      console.log('[BotLifecycle] Worker exited for', this.name, 'code:', code);
      this.starting = false;
      this.scanning = false;
      this.scanProgress = null;
      this.worker = null;
      if (this.activeDeliveryId) this.failActiveDelivery(`Worker exited with code ${code}`);
      if (this.status !== 'OFFLINE') this.setStatus('OFFLINE');
      this.emit('exit', code);
    });

  }

  handleMessage(msg) {
    switch (msg.type) {
      case 'spawned':
        this.starting = false;
        this.setStatus('IDLE');
        this.health = msg.data.health;
        this.food = msg.data.food;
        this.lastSeen = new Date();
        this.emit('spawned', msg.data);
        break;

      case 'health':
        this.health = msg.data.health;
        this.food = msg.data.food;
        this.saturation = msg.data.saturation;
        this.emit('health_update', msg.data);
        break;

      case 'position':
        this.position = msg.data;
        this.lastSeen = new Date();
        this.emit('position_update', msg.data);
        break;

      case 'inventory_update':
        this.inventory = msg.data?.items || [];
        this.emit('inventory_update', msg.data);
        break;

      case 'goal_reached':
        this.emit('goal_reached');
        break;

      case 'death':
        this.setStatus('ERROR');
        this.failActiveDelivery('Bot died during delivery');
        this.emit('death');
        break;

      case 'kicked':
        this.setStatus('OFFLINE');
        this.failActiveDelivery(msg.data.reason || 'Bot was kicked');
        this.emit('kicked', msg.data.reason);
        break;

      case 'error':
        this.emit('bot_error', msg.data);
        break;

      case 'disconnected':
        this.starting = false;
        this.setStatus('OFFLINE');
        this.failActiveDelivery(msg.data.reason || 'Bot disconnected');
        this.emit('disconnected', msg.data.reason);
        break;

      case 'reconnecting':
        this.emit('reconnecting', msg.data);
        break;

      case 'reconnect_failed':
        this.setStatus('ERROR');
        this.failActiveDelivery('Bot could not reconnect');
        this.emit('reconnect_failed', msg.data);
        break;

      case 'item_taken':
        this.finishDelivery(msg.data?.requestId, true, msg.data);
        this.emit('item_taken', msg.data);
        break;

      case 'item_take_error':
        this.finishDelivery(msg.data?.requestId, false, msg.data);
        this.emit('item_take_error', msg.data);
        break;

      case 'rescan_complete':
        this.scanning = false;
        this.scanProgress = null;
        this.emit('rescan_complete', msg.data);
        break;

      case 'rescan_error':
        this.scanning = false;
        this.scanProgress = null;
        this.emit('rescan_error', msg.data);
        break;

      case 'scan_progress':
        this.scanProgress = msg.data;
        this.emit('scan_progress', msg.data);
        break;

      case 'scan_complete':
        this.scanning = false;
        this.scanProgress = null;
        this.emit('scan_complete', msg.data);
        break;

      case 'scan_error':
        this.scanning = false;
        this.scanProgress = null;
        this.emit('scan_error', msg.data);
        break;

      case 'scan_aborted':
        this.scanning = false;
        this.scanProgress = null;
        this.emit('scan_aborted', msg.data);
        break;

      case 'scan_chest_error':
        this.emit('scan_chest_error', msg.data);
        break;

      case 'trade_request':
        this.emit('trade_request', msg.data);
        break;

      case 'chat_command_help':
        this.emit('chat_command_help', msg.data);
        break;

      case 'chat_command_list':
        this.emit('chat_command_list', msg.data);
        break;

      case 'chat_command_error':
        this.emit('chat_command_error', msg.data);
        break;

      case 'chat_command_role':
        this.emit('chat_command_role', msg.data);
        break;

      case 'chat_command_wlist':
        this.emit('chat_command_wlist', msg.data);
        break;

      case 'chat_command_mode':
        this.emit('chat_command_mode', msg.data);
        break;

      case 'chat_command_resetcd':
        this.emit('chat_command_resetcd', msg.data);
        break;

      case 'scan_log':
        console.log('[Scan Worker]', msg.data.message);
        this.emit('scan_log', msg.data);
        break;
    }
  }

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    this.emit('status_change', status);
  }

  finishDelivery(requestId, success, data = {}) {
    if (requestId && this.activeDeliveryId && requestId !== this.activeDeliveryId) return;
    if (this.activeDeliveryId && (!requestId || requestId === this.activeDeliveryId)) {
      this.activeDeliveryId = null;
      this.currentTask = null;
      if (!this.stopping && !['OFFLINE', 'ERROR'].includes(this.status)) this.setStatus('IDLE');
    }
  }

  failActiveDelivery(error) {
    if (!this.activeDeliveryId) return;
    const requestId = this.activeDeliveryId;
    this.activeDeliveryId = null;
    this.currentTask = null;
    this.emit('item_take_error', { requestId, error: String(error || 'Bot delivery failed') });
  }

  updateRuntimeConfig({ deliveryConfig, storageChests } = {}) {
    if (deliveryConfig) this.deliveryConfig = { ...this.deliveryConfig, ...deliveryConfig };
    if (Array.isArray(storageChests)) this.storageChests = storageChests;
    this.worker?.postMessage({
      type: 'delivery_config_update',
      data: { deliveryConfig: this.deliveryConfig, storageChests: this.storageChests },
    });
  }

  sendCommand(command) {
    if (this.worker && this.status !== 'OFFLINE') {
      this.worker.postMessage({ type: 'command', data: { command } });
    }
  }

  navigate(x, y, z) {
    if (this.worker) {
      this.worker.postMessage({ type: 'navigate', data: { x, y, z } });
    }
  }

  takeItem(chestX, chestY, chestZ, itemName, count, playerName, options = {}) {
    if (!this.worker) throw new Error('Bot worker is not running');
    if (this.status !== 'IDLE' || this.activeDeliveryId) throw new Error('Bot is busy or not connected');

    const requestId = options.requestId || randomUUID();
    const data = { chestX, chestY, chestZ, itemName, count, playerName, ...options, requestId };
    this.activeDeliveryId = requestId;
    this.currentTask = { type: 'DELIVERY', requestId, itemName, count, playerName };
    this.setStatus('WORKING');
    try {
      this.worker.postMessage({ type: 'take_item', data });
    } catch (error) {
      this.activeDeliveryId = null;
      this.currentTask = null;
      this.setStatus('IDLE');
      throw error;
    }
    return requestId;
  }

  startScan(radius, scanMarkedOnly) {
    if (!this.worker || this.status !== 'IDLE' || this.scanning || this.activeDeliveryId) return false;
    this.scanning = true;
    this.scanProgress = { phase: 'starting', percent: 0 };
    try {
      this.worker.postMessage({ type: 'scan', data: { radius, scanMarkedOnly } });
      return true;
    } catch (error) {
      this.scanning = false;
      this.scanProgress = null;
      throw error;
    }
  }

  rescanChest(x, y, z) {
    if (!this.worker || this.status !== 'IDLE' || this.scanning || this.activeDeliveryId) {
      return Promise.reject(new Error('Bot is busy or not connected.'));
    }
    const requestId = randomUUID();
    this.scanning = true;
    this.scanProgress = { phase: 'rescan', percent: 0 };

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.removeListener('rescan_complete', onComplete);
        this.removeListener('rescan_error', onError);
      };
      const onComplete = (data) => {
        if (data?.requestId !== requestId) return;
        cleanup();
        this.scanning = false;
        this.scanProgress = null;
        resolve(data.chest);
      };
      const onError = (data) => {
        if (data?.requestId !== requestId) return;
        cleanup();
        this.scanning = false;
        this.scanProgress = null;
        reject(new Error(data.error || 'Chest rescan failed.'));
      };
      const timer = setTimeout(() => {
        cleanup();
        this.scanning = false;
        this.scanProgress = null;
        reject(new Error('Chest rescan timed out.'));
      }, 40000);
      this.once('rescan_complete', onComplete);
      this.once('rescan_error', onError);
      try {
        this.worker.postMessage({ type: 'rescan_chest', data: { x, y, z, requestId } });
      } catch (error) {
        cleanup();
        this.scanning = false;
        this.scanProgress = null;
        reject(error);
      }
    });
  }

  abortScan() {
    if (!this.worker || !this.scanning || this.scanProgress?.phase === 'rescan') return false;
    try {
      this.worker.postMessage({ type: 'scan_abort' });
      return true;
    } catch (error) {
      this.scanning = false;
      this.scanProgress = null;
      throw error;
    }
  }

  stop() {
    this.stopping = true;
    try { this.worker?.postMessage({ type: 'stop' }); } catch { /* worker is already shutting down */ }
    this.setStatus('OFFLINE');
  }

  getStatus() {
    return {
      id: this.id,
      name: this.name,
      username: this.username,
      status: this.status,
      position: this.position,
      health: this.health,
      food: this.food,
      saturation: this.saturation,
      inventory: this.inventory,
      currentTask: this.currentTask,
      lastSeen: this.lastSeen,
      serverConfig: {
        name: this.serverConfig.name,
        host: this.serverConfig.host,
        port: this.serverConfig.port,
      }
    };
  }
}

// ============================================================
// BotLifecycleManager Class
// ============================================================
export class BotLifecycleManager extends EventEmitter {
  constructor() {
    super();
    this.bots = new Map(); // botId -> BotInstance
  }

  async startBot(botData, serverConfig, runtimeConfig = {}) {
    if (this.bots.has(botData.id)) {
      const existing = this.bots.get(botData.id);
      if (existing.starting || !['OFFLINE', 'ERROR'].includes(existing.status)) {
        throw new Error(`Bot ${botData.id} is already running or connecting.`);
      }
      existing.stop();
      if (existing.worker) await existing.worker.terminate().catch(() => {});
      this.bots.delete(botData.id);
    }

    const instance = new BotInstance(botData, serverConfig, runtimeConfig);

    instance.on('status_change', (status) => {
      this.emit('bot:status', { botId: botData.id, userId: botData.userId, status });
    });

    instance.on('spawned', (data) => {
      this.emit('bot:spawned', { botId: botData.id, userId: botData.userId, ...data });
    });

    instance.on('health_update', (data) => {
      this.emit('bot:health', { botId: botData.id, userId: botData.userId, ...data });
    });

    instance.on('position_update', (data) => {
      this.emit('bot:position', { botId: botData.id, userId: botData.userId, ...data });
    });

    instance.on('inventory_update', (data) => {
      this.emit('bot:inventory', { botId: botData.id, userId: botData.userId, ...data });
    });

    instance.on('scan_progress', (data) => {
      this.emit('bot:scan_progress', { botId: botData.id, userId: botData.userId, ...data });
    });

    instance.on('scan_complete', (data) => {
      this.emit('bot:scan_complete', { botId: botData.id, userId: botData.userId, ...data });
    });

    instance.on('scan_error', (data) => {
      this.emit('bot:scan_error', { botId: botData.id, userId: botData.userId, ...data });
    });

    instance.on('scan_aborted', (data) => {
      this.emit('bot:scan_aborted', { botId: botData.id, userId: botData.userId, ...data });
    });

    instance.on('error', (err) => {
      this.emit('bot:error', { botId: botData.id, userId: botData.userId, error: err.message });
    });

    instance.on('death', () => {
      this.emit('bot:death', { botId: botData.id, userId: botData.userId });
    });

    instance.on('item_taken', (data) => {
      this.emit('bot:item_taken', { botId: botData.id, ...data });
    });

    this.bots.set(botData.id, instance);
    try {
      instance.start();
    } catch (error) {
      instance.starting = false;
      instance.setStatus('ERROR');
      this.bots.delete(botData.id);
      throw error;
    }

    return instance;
  }

  stopBot(botId) {
    const instance = this.bots.get(botId);
    if (instance) {
      instance.stop();
      this.bots.delete(botId);
    }
  }

  getBot(botId) {
    return this.bots.get(botId);
  }

  updateRuntimeConfig(config) {
    for (const instance of this.bots.values()) instance.updateRuntimeConfig(config);
  }

  updateBotStorageChests(botId, storageChests) {
    const instance = this.bots.get(botId);
    if (instance) instance.updateRuntimeConfig({ storageChests });
  }

  getAllBots() {
    return Array.from(this.bots.values());
  }

  getBotsByStatus(status) {
    return this.getAllBots().filter(bot => bot.status === status);
  }

  getBotsByUser(userId) {
    return this.getAllBots().filter(bot => bot.userId === userId);
  }

  getBotsByGroup(groupId) {
    return this.getAllBots().filter((bot) => bot.currentGroupId === groupId);
  }

  getBotsBySwarm(swarmId) {
    return this.getBotsByGroup(swarmId);
  }

  stopAll() {
    for (const [id, instance] of this.bots) {
      instance.stop();
    }
    this.bots.clear();
  }
}

export const botLifecycleManager = new BotLifecycleManager();