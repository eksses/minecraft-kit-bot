import { calculateRequiredElytraDurability } from '@eksses/eafe';
import { findRegistryItem } from './delivery-logic.js';
import { db, schema, isSqlite } from '../db/index.js';
import { eq } from 'drizzle-orm';

const CONFIG_ID = 'global';
const MAX_WORLD_COORDINATE = 29_999_984;
const flightInstances = new WeakMap();

async function getFlightInstance(bot, targetPos) {
  let flight = flightInstances.get(bot);
  if (!flight) {
    const { ElytraFlight } = await import('@eksses/eafe');
    flight = new ElytraFlight(bot, {
      mode: 'MED',
      safety: true,
      targetX: targetPos?.x ?? 0,
      targetZ: targetPos?.z ?? 0,
    });
    flightInstances.set(bot, flight);
  } else {
    flight.setMode('MED');
  }
  if (targetPos) flight.setTarget(targetPos.x, targetPos.z);
  return flight;
}

function validateCoordinate(value, label) {
  const coordinate = typeof value === 'number'
    ? value
    : typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isSafeInteger(coordinate) || Math.abs(coordinate) > MAX_WORLD_COORDINATE) {
    throw new Error(`${label} must be a whole number between -${MAX_WORLD_COORDINATE} and ${MAX_WORLD_COORDINATE}.`);
  }
  return coordinate;
}

function validateHeight(value, label) {
  const height = typeof value === 'number'
    ? value
    : typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isSafeInteger(height) || height < -64 || height > 320) {
    throw new Error(`${label} must be a whole number between -64 and 320.`);
  }
  return height;
}

function validateTarget(x, z) {
  return {
    x: validateCoordinate(x, 'Target X'),
    z: validateCoordinate(z, 'Target Z'),
  };
}

export class DeliveryEngine {
  constructor(config = {}, opts = {}) {
    this.config = {
      DELIVERY_MODE: config.DELIVERY_MODE || 'TPA',
      TARGET_COORD_MODE: config.TARGET_COORD_MODE || 'USER',
      POST_DELIVERY_ACTION: config.POST_DELIVERY_ACTION || 'FLY_HOME',
      STORAGE_KEYS: {
        ender: config.STORAGE_KEYS?.ender || 'ender',
        chest: config.STORAGE_KEYS?.chest || 'chest',
        elytra: config.STORAGE_KEYS?.elytra || 'elytra',
        rocket: config.STORAGE_KEYS?.rocket || 'rocket',
      },
      BASE_COORDINATES: config.BASE_COORDINATES || { x: 0, y: 64, z: 0 },
      RANDOM_REGION_BOUNDS: config.RANDOM_REGION_BOUNDS || { x1: -1000, z1: -1000, x2: 1000, z2: 1000 },
      WHITELIST_ENABLED: config.WHITELIST_ENABLED ?? false,
    };
    this.ready = opts.skipDbLoad ? Promise.resolve() : this._loadFromDb();
  }

  _applyDatabaseConfig(row) {
    if (!row) return;
    this.config.DELIVERY_MODE = row.deliveryMode;
    this.config.TARGET_COORD_MODE = row.targetCoordMode;
    this.config.POST_DELIVERY_ACTION = row.postDeliveryAction;
    this.config.STORAGE_KEYS = {
      ender: row.storageKeyEnder,
      chest: row.storageKeyChest,
      elytra: row.storageKeyElytra,
      rocket: row.storageKeyRocket,
    };
    this.config.BASE_COORDINATES = { x: row.baseX, y: row.baseY, z: row.baseZ };
    this.config.RANDOM_REGION_BOUNDS = { x1: row.randomX1, z1: row.randomZ1, x2: row.randomX2, z2: row.randomZ2 };
    this.config.WHITELIST_ENABLED = !!row.whitelistEnabled;
  }

  _loadFromDb() {
    try {
      if (isSqlite) {
        const row = db.select().from(schema.deliveryConfig).where(eq(schema.deliveryConfig.id, CONFIG_ID)).get();
        this._applyDatabaseConfig(row);
        return Promise.resolve();
      }
      return db.select().from(schema.deliveryConfig).where(eq(schema.deliveryConfig.id, CONFIG_ID))
        .then((rows) => this._applyDatabaseConfig(rows[0]))
        .catch((error) => {
          console.warn('[DeliveryEngine] Could not load config from DB, using defaults:', error.message);
        });
    } catch (error) {
      console.warn('[DeliveryEngine] Could not load config from DB, using defaults:', error.message);
      return Promise.resolve();
    }
  }

  _saveToDb() {
    try {
      const now = new Date();
      const values = {
        id: CONFIG_ID,
        deliveryMode: this.config.DELIVERY_MODE,
        targetCoordMode: this.config.TARGET_COORD_MODE,
        postDeliveryAction: this.config.POST_DELIVERY_ACTION,
        storageKeyEnder: this.config.STORAGE_KEYS.ender,
        storageKeyChest: this.config.STORAGE_KEYS.chest,
        storageKeyElytra: this.config.STORAGE_KEYS.elytra,
        storageKeyRocket: this.config.STORAGE_KEYS.rocket,
        baseX: this.config.BASE_COORDINATES.x,
        baseY: this.config.BASE_COORDINATES.y,
        baseZ: this.config.BASE_COORDINATES.z,
        randomX1: this.config.RANDOM_REGION_BOUNDS.x1,
        randomZ1: this.config.RANDOM_REGION_BOUNDS.z1,
        randomX2: this.config.RANDOM_REGION_BOUNDS.x2,
        randomZ2: this.config.RANDOM_REGION_BOUNDS.z2,
        whitelistEnabled: this.config.WHITELIST_ENABLED,
        updatedAt: now,
      };
      const query = db.insert(schema.deliveryConfig).values(values).onConflictDoUpdate({
        target: schema.deliveryConfig.id,
        set: { ...values, id: undefined },
      });
      if (isSqlite) query.run();
      else return query.catch((error) => {
        console.error('[DeliveryEngine] Failed to save config to DB:', error.message);
      });
    } catch (error) {
      console.error('[DeliveryEngine] Failed to save config to DB:', error.message);
      return Promise.resolve();
    }
    return Promise.resolve();
  }

  getConfig() {
    return structuredClone(this.config);
  }

  updateConfig(updates = {}) {
    if (!isSqlite) return this.ready.then(() => this._updateConfig(updates));
    return this._updateConfig(updates);
  }

  _updateConfig(updates = {}) {
    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
      throw new Error('Delivery settings must be an object.');
    }

    const next = structuredClone(this.config);
    if (updates.DELIVERY_MODE !== undefined) {
      if (!['TPA', 'ELYTRA'].includes(updates.DELIVERY_MODE)) throw new Error('Delivery mode must be TPA or ELYTRA.');
      next.DELIVERY_MODE = updates.DELIVERY_MODE;
    }
    if (updates.TARGET_COORD_MODE !== undefined) {
      if (!['USER', 'RANDOM_REGION'].includes(updates.TARGET_COORD_MODE)) throw new Error('Coordinate mode must be USER or RANDOM_REGION.');
      next.TARGET_COORD_MODE = updates.TARGET_COORD_MODE;
    }
    if (updates.POST_DELIVERY_ACTION !== undefined) {
      if (!['FLY_HOME', 'ECHEST_SAVE_AND_DIE', 'DIRECT_DIE'].includes(updates.POST_DELIVERY_ACTION)) {
        throw new Error('Unsupported post-delivery action.');
      }
      next.POST_DELIVERY_ACTION = updates.POST_DELIVERY_ACTION;
    }
    if (updates.WHITELIST_ENABLED !== undefined) {
      if (typeof updates.WHITELIST_ENABLED !== 'boolean') throw new Error('Whitelist enabled must be a boolean.');
      next.WHITELIST_ENABLED = updates.WHITELIST_ENABLED;
    }

    if (updates.STORAGE_KEYS !== undefined) {
      if (!updates.STORAGE_KEYS || typeof updates.STORAGE_KEYS !== 'object' || Array.isArray(updates.STORAGE_KEYS)) {
        throw new Error('Storage chest keys must be an object.');
      }
      for (const key of ['ender', 'chest', 'elytra', 'rocket']) {
        if (updates.STORAGE_KEYS[key] !== undefined) {
          const value = String(updates.STORAGE_KEYS[key]).trim();
          if (!value || value.length > 64) throw new Error(`Storage chest key "${key}" must be 1–64 characters.`);
          next.STORAGE_KEYS[key] = value;
        }
      }
    }

    if (updates.BASE_COORDINATES !== undefined) {
      const base = updates.BASE_COORDINATES;
      if (!base || typeof base !== 'object') throw new Error('Base coordinates must include x, y, and z.');
      next.BASE_COORDINATES = {
        x: validateCoordinate(base.x, 'Base X'),
        y: validateHeight(base.y, 'Base Y'),
        z: validateCoordinate(base.z, 'Base Z'),
      };
    }
    if (updates.RANDOM_REGION_BOUNDS !== undefined) {
      const bounds = updates.RANDOM_REGION_BOUNDS;
      if (!bounds || typeof bounds !== 'object') throw new Error('Random-region bounds must include x1, z1, x2, and z2.');
      next.RANDOM_REGION_BOUNDS = {
        x1: validateCoordinate(bounds.x1, 'Region X1'),
        z1: validateCoordinate(bounds.z1, 'Region Z1'),
        x2: validateCoordinate(bounds.x2, 'Region X2'),
        z2: validateCoordinate(bounds.z2, 'Region Z2'),
      };
    }

    this.config = next;
    const saved = this._saveToDb();
    if (!isSqlite) return saved.then(() => this.getConfig());
    return this.getConfig();
  }

  calculateSupplies(basePos, targetPos, postDeliveryAction = this.config.POST_DELIVERY_ACTION) {
    const x1 = Number(basePos?.x);
    const y1 = Number(basePos?.y ?? 64);
    const z1 = Number(basePos?.z);
    const x2 = Number(targetPos?.x);
    const y2 = Number(targetPos?.y ?? 70);
    const z2 = Number(targetPos?.z);
    if (![x1, y1, z1, x2, y2, z2].every(Number.isFinite)) throw new Error('Source and target coordinates must be finite numbers.');

    const dx = x2 - x1;
    const dy = y2 - y1;
    const dz = z2 - z1;
    const distance = Math.round(Math.hypot(dx, dy, dz));
    const multiplier = postDeliveryAction === 'FLY_HOME' ? 2 : 1;
    const totalDistance = distance * multiplier;
    const climbRocketsPerLeg = Math.ceil(Math.abs(180 - y1) / 10);
    const rocketsPerLeg = Math.ceil(distance / 120) + climbRocketsPerLeg + (3 * 3) + 12;
    const rockets = Math.max(5, rocketsPerLeg * multiplier);
    const elytraDurability = calculateRequiredElytraDurability
      ? calculateRequiredElytraDurability(totalDistance, 13, 0)
      : Math.ceil(totalDistance / 13) + 15;
    const elytraCount = Math.max(1, Math.ceil(elytraDurability / 432));

    return { distance, totalDistance, multiplier, rockets, elytraDurability, elytraCount };
  }

  async resolveTargetCoordinates(userTarget, bot = null, playerName = null) {
    if (this.config.TARGET_COORD_MODE === 'RANDOM_REGION') {
      const { x1, z1, x2, z2 } = this.config.RANDOM_REGION_BOUNDS;
      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      const minZ = Math.min(z1, z2);
      const maxZ = Math.max(z1, z2);
      return {
        x: Math.floor(Math.random() * (maxX - minX + 1)) + minX,
        y: 70,
        z: Math.floor(Math.random() * (maxZ - minZ + 1)) + minZ,
      };
    }

    if (this.config.TARGET_COORD_MODE === 'USER') {
      if (userTarget?.hasExplicitCoords === true) {
        const { x, z } = validateTarget(userTarget.x, userTarget.z);
        return { x, y: validateHeight(userTarget.y ?? 70, 'Target Y'), z };
      }

      if (bot && playerName && typeof bot.chat === 'function') {
        bot.chat(`/w ${playerName} Send your target coordinates as: coords <X> <Z> (example: coords 1500 -2300).`);
        const coordinatesReceived = await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            cleanup();
            resolve(null);
          }, 30000);

          const onEnd = () => {
            cleanup();
            reject(new Error('Bot disconnected while waiting for target coordinates.'));
          };
          const onWhisper = (sender, message) => {
            if (String(sender).toLowerCase() !== String(playerName).toLowerCase()) return;
            const match = String(message || '').match(/(?:coords|target|pos)?\s*(-?\d+)\s+(-?\d+)/i);
            if (!match) return;
            try {
              const parsed = validateTarget(match[1], match[2]);
              cleanup();
              resolve({ ...parsed, y: 70 });
            } catch (error) {
              try { bot.chat(`/w ${playerName} ${error.message}`); } catch (_) {}
            }
          };
          const cleanup = () => {
            clearTimeout(timeout);
            bot.removeListener?.('whisper', onWhisper);
            bot.removeListener?.('chat', onWhisper);
            bot.removeListener?.('end', onEnd);
          };
          bot.on?.('whisper', onWhisper);
          bot.on?.('chat', onWhisper);
          bot.once?.('end', onEnd);
        });

        if (coordinatesReceived) {
          bot.chat(`/w ${playerName} Target (${coordinatesReceived.x}, ${coordinatesReceived.z}) accepted. Checking flight supplies.`);
          return coordinatesReceived;
        }
        bot.chat(`/w ${playerName} Delivery cancelled: no coordinates received within 30 seconds.`);
        throw new Error('No target coordinates received from the player.');
      }

      throw new Error('Target coordinates are required in USER coordinate mode.');
    }

    if (userTarget && Number.isFinite(Number(userTarget.x)) && Number.isFinite(Number(userTarget.z))) {
      const { x, z } = validateTarget(userTarget.x, userTarget.z);
      return { x, y: validateHeight(userTarget.y ?? 70, 'Target Y'), z };
    }
    throw new Error('No valid target coordinates were provided.');
  }

  async runPreFlightChecklist(bot, chestService, deliveryItems = [], targetPos) {
    if (!bot?.entity?.position) throw new Error('A spawned bot is required for flight pre-flight checks.');
    if (!targetPos) throw new Error('A target position is required for flight pre-flight checks.');

    const basePos = {
      x: Math.floor(bot.entity.position.x),
      y: Math.floor(bot.entity.position.y),
      z: Math.floor(bot.entity.position.z),
    };
    const target = {
      ...validateTarget(targetPos.x, targetPos.z),
      y: validateHeight(targetPos.y ?? 70, 'Target Y'),
    };
    const supplies = this.calculateSupplies(basePos, target);
    const { countRockets, getElytraSummary } = await import('@eksses/eafe');
    const flight = await getFlightInstance(bot, target);
    const flightCheck = await flight.preflight();
    const rocketCount = countRockets(bot);
    const elytra = getElytraSummary(bot);
    const enoughForReturn = this.config.POST_DELIVERY_ACTION !== 'FLY_HOME'
      || (rocketCount >= supplies.rockets && elytra.totalDurabilityAcrossAll >= supplies.elytraDurability);
    const ok = flightCheck.ok && enoughForReturn;
    const reason = !flightCheck.ok
      ? `outbound flight needs ${flightCheck.rockets?.need ?? 'more'} rockets and ${flightCheck.elytra?.need ?? 'more'} elytra durability`
      : !enoughForReturn
        ? `round trip needs ${supplies.rockets} rockets and ${supplies.elytraDurability} durability; have ${rocketCount} rockets and ${elytra.totalDurabilityAcrossAll} durability`
        : null;

    return {
      ok,
      reason,
      supplies,
      basePos,
      targetPos: target,
      flightCheck,
      flight,
    };
  }

  filterPurifiedItems(items) {
    const allowed = ['firework_rocket', 'elytra', 'ender_chest', 'minecraft:firework_rocket', 'minecraft:elytra', 'minecraft:ender_chest'];
    const kept = [];
    const toDeposit = [];

    for (const item of items || []) {
      if (!item) continue;
      if (allowed.includes(item.name)) {
        kept.push(item);
      } else {
        toDeposit.push(item);
      }
    }

    return { kept, toDeposit };
  }

  formatDeliveryMessage(pos) {
    return `Delivery complete! Chest placed at X: ${pos.x} Y: ${pos.y} Z: ${pos.z}.`;
  }

  selectSuicideHazard(hazards) {
    if (!hazards || hazards.length === 0) return null;
    const priority = { lava: 1, mob: 2, water: 3, wander: 4 };
    return hazards.sort((a, b) => (priority[a.type] || 99) - (priority[b.type] || 99))[0];
  }

  async prepareBaseAndPurify(bot, chestService, deliveryItems = [], targetPos) {
    if (!bot?.entity?.position) throw new Error('A spawned bot is required before preparing a flight.');
    if (!targetPos) throw new Error('A target position is required before preparing a flight.');

    const basePos = {
      x: Math.floor(bot.entity.position.x),
      y: Math.floor(bot.entity.position.y),
      z: Math.floor(bot.entity.position.z),
    };
    const supplies = this.calculateSupplies(basePos, targetPos);
    const { countRockets, getElytraSummary } = await import('@eksses/eafe');
    const rocketCount = countRockets(bot);
    const elytra = getElytraSummary(bot);
    const chestCount = (bot.inventory?.items?.() || [])
      .filter((item) => item.name === 'chest')
      .reduce((sum, item) => sum + item.count, 0);

    if (rocketCount < supplies.rockets) {
      throw new Error(`Flight preparation needs ${supplies.rockets} rockets; the bot has ${rocketCount}.`);
    }
    if (elytra.totalDurabilityAcrossAll < supplies.elytraDurability) {
      throw new Error(`Flight preparation needs ${supplies.elytraDurability} elytra durability; the bot has ${elytra.totalDurabilityAcrossAll}.`);
    }
    if (chestCount < 1) throw new Error('Flight preparation needs one standard chest for the kit drop.');

    return supplies;
  }

  async flyToCoordinates(bot, targetPos, flight = null) {
    const target = {
      ...validateTarget(targetPos?.x, targetPos?.z),
      y: validateHeight(targetPos?.y ?? 70, 'Target Y'),
    };
    const flightInstance = flight || await getFlightInstance(bot, target);
    flightInstance.setTarget(target.x, target.z);
    const from = bot.entity?.position;
    if (!from) throw new Error('Bot has not spawned; cannot start Elytra flight.');
    const distance = Math.hypot(target.x - from.x, target.z - from.z);
    const timeoutMs = Math.min(60 * 60_000, Math.max(3 * 60_000, (distance / 8) * 1000 + 180_000));

    await new Promise((resolve, reject) => {
      let settled = false;
      let started = false;
      const cleanup = () => {
        clearTimeout(timer);
        flightInstance.removeListener('phase', onPhase);
        flightInstance.removeListener('error', onError);
      };
      const finish = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const onPhase = (phase, detail) => {
        if (phase !== 'IDLE') started = true;
        if (phase === 'FAIL' || phase === 'FAILED') {
          const error = new Error(detail || 'Elytra flight failed.');
          finish(error);
          try { flightInstance.stop('delivery flight failed'); } catch (_) {}
          return;
        }
        if (phase === 'IDLE' && started) finish();
      };
      const onError = (error) => finish(error instanceof Error ? error : new Error(String(error)));
      const timer = setTimeout(() => {
        const error = new Error(`Elytra flight timed out after ${Math.round(timeoutMs / 60000)} minutes.`);
        finish(error);
        try { flightInstance.stop('delivery flight timed out'); } catch (_) {}
      }, timeoutMs);

      flightInstance.on('phase', onPhase);
      flightInstance.on('error', onError);
      try {
        flightInstance.fly(target.x, target.z);
      } catch (error) {
        finish(error);
      }
    });

    const position = bot.entity?.position;
    if (!position) throw new Error('Bot disconnected after Elytra flight.');
    const errorDistance = Math.hypot(position.x - target.x, position.z - target.z);
    if (errorDistance > 64) {
      throw new Error(`Flight landed ${Math.round(errorDistance)} blocks from the target; no delivery chest was placed.`);
    }
    return flightInstance;
  }

  findDeliveryChestPosition(bot) {
    const center = bot.entity.position.floored();
    const offsets = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [2, 0], [-2, 0], [0, 2], [0, -2],
      [1, 1], [1, -1], [-1, 1], [-1, -1],
      [2, 1], [2, -1], [-2, 1], [-2, -1],
    ];

    for (const [dx, dz] of offsets) {
      const pos = center.offset(dx, 0, dz);
      const placeBlock = bot.blockAt(pos);
      const supportBlock = bot.blockAt(pos.offset(0, -1, 0));
      if (!placeBlock || !supportBlock) continue;
      if (placeBlock.name !== 'air' && placeBlock.boundingBox !== 'empty') continue;
      if (supportBlock.boundingBox !== 'block' || /lava|water|fire|cactus|magma/.test(supportBlock.name)) continue;
      return { position: pos, support: supportBlock };
    }
    return null;
  }

  async executeFlightAndDelivery(bot, targetPos, deliveryItems = [], options = {}) {
    const { openChestSafely } = await import('../utils/chest-helpers.js');
    const { Vec3 } = await import('vec3');

    if (this.config.DELIVERY_MODE === 'ELYTRA') {
      await this.flyToCoordinates(bot, targetPos, options.flight);
    }

    const candidate = this.findDeliveryChestPosition(bot);
    if (!candidate) throw new Error('No safe, supported block is available for the delivery chest.');
    const chestItem = bot.inventory?.items?.().find((item) => item.name === 'chest');
    if (!chestItem) throw new Error('No standard chest is available to place the delivery.');

    await bot.equip(chestItem, 'hand');
    try {
      await bot.placeBlock(candidate.support, new Vec3(0, 1, 0));
    } catch (error) {
      throw new Error(`Could not place the delivery chest: ${error.message}`);
    }
    await bot.waitForTicks?.(2);

    const placedBlock = bot.blockAt(candidate.position);
    if (!placedBlock || placedBlock.name !== 'chest') throw new Error('Server did not confirm placement of the delivery chest.');
    const container = await openChestSafely(bot, placedBlock);
    if (!container) throw new Error('Could not open the new delivery chest.');

    try {
      for (const entry of deliveryItems) {
        const name = typeof entry === 'string' ? entry : entry?.name || entry?.itemName;
        const itemDef = findRegistryItem(bot.registry, name);
        if (!itemDef) throw new Error(`Delivery item "${name || ''}" is not in the server registry.`);
        const inventoryItems = bot.inventory?.items?.() || [];
        const available = inventoryItems.reduce((sum, item) => sum + (item.type === itemDef.id ? item.count : 0), 0);
        const requested = typeof entry === 'string' ? available : Number(entry.count);
        if (!Number.isSafeInteger(requested) || requested < 1) throw new Error(`Invalid delivery quantity for "${name}".`);
        if (available < requested) throw new Error(`Only ${available} ${name} are available for the delivery; ${requested} requested.`);

        await container.deposit(itemDef.id, null, requested);
        const remaining = (bot.inventory?.items?.() || []).reduce((sum, item) => sum + (item.type === itemDef.id ? item.count : 0), 0);
        if (available - remaining !== requested) {
          throw new Error(`Could not verify the exact delivery of ${requested} ${name}.`);
        }
      }
    } finally {
      try { container.close(); } catch (_) {}
    }

    const dropCoords = {
      x: Math.floor(candidate.position.x),
      y: Math.floor(candidate.position.y),
      z: Math.floor(candidate.position.z),
    };
    const message = this.formatDeliveryMessage(dropCoords);
    if (options.targetPlayer && typeof bot.chat === 'function') {
      try { bot.chat(`/w ${options.targetPlayer} ${message}`); } catch (_) {}
    }
    return dropCoords;
  }

  async executeSuicideWaterfall(bot) {
    if (!bot || !bot.entity) return 'wander';
    const radius = 32;
    const botPos = bot.entity.position;

    // 1. Scan Lava Hazard
    if (typeof bot.findBlock === 'function') {
      const lavaBlock = bot.findBlock({
        matching: (b) => b.name === 'lava' || b.name === 'flowing_lava',
        maxDistance: radius,
      });

      if (lavaBlock && bot.service?.pathTo) {
        try { await bot.service.pathTo(lavaBlock.position, 1); } catch (_) {}
        if (typeof bot.setControlState === 'function') bot.setControlState('forward', true);
        return 'lava';
      }
    }

    // 2. Scan Hostile Mob Hazard
    if (bot.entities) {
      const hostileMob = Object.values(bot.entities).find((e) => {
        if (!e || !e.position || e === bot.entity) return false;
        const hostiles = ['zombie', 'skeleton', 'spider', 'creeper', 'enderman', 'witch', 'phantom', 'drowned', 'husk', 'stray'];
        return hostiles.includes(e.name) && botPos.distanceTo(e.position) <= radius;
      });

      if (hostileMob && bot.service?.pathTo) {
        try { await bot.service.pathTo(hostileMob.position, 1); } catch (_) {}
        if (typeof bot.clearControlStates === 'function') bot.clearControlStates();
        return 'mob';
      }
    }

    // 3. Scan Water Drowning Hazard
    if (typeof bot.findBlock === 'function') {
      const waterBlock = bot.findBlock({
        matching: (b) => b.name === 'water' || b.name === 'flowing_water',
        maxDistance: radius,
      });

      if (waterBlock && bot.service?.pathTo) {
        try { await bot.service.pathTo(waterBlock.position, 1); } catch (_) {}
        if (typeof bot.setControlState === 'function') bot.setControlState('sneak', true);
        return 'water';
      }
    }

    // 4. Wandering Hazard Fallback
    if (typeof bot.setControlState === 'function') {
      bot.setControlState('forward', true);
      bot.setControlState('sprint', true);
    }
    return 'wander';
  }

  async executePostDeliveryRoutine(bot, basePos = this.config.BASE_COORDINATES) {
    const action = this.config.POST_DELIVERY_ACTION;

    if (action === 'FLY_HOME') {
      await this.flyToCoordinates(bot, basePos);
      return 'FLY_HOME_COMPLETED';
    }

    if (action === 'ECHEST_SAVE_AND_DIE') {
      const { openChestSafely } = await import('../utils/chest-helpers.js');
      const { Vec3 } = await import('vec3');

      // Place Ender Chest & Stash Flight Gear
      const botPos = bot.entity?.position || new Vec3(basePos.x, basePos.y, basePos.z);
      const echestItem = bot.inventory?.items()?.find(i => i.name.includes('ender_chest'));
      if (echestItem && typeof bot.placeBlock === 'function') {
        const placeVec = botPos.offset(1, 0, 0).floored();
        const refBlock = bot.blockAt ? bot.blockAt(placeVec.offset(0, -1, 0)) : null;
        if (refBlock) {
          try {
            await bot.equip(echestItem, 'hand');
            await bot.placeBlock(refBlock, new Vec3(0, 1, 0));
            const container = await openChestSafely(bot, bot.blockAt(placeVec));
            if (container) {
              for (const item of bot.inventory?.items() || []) {
                if (['firework_rocket', 'elytra', 'minecraft:firework_rocket', 'minecraft:elytra'].includes(item.name)) {
                  try { await container.deposit(item.type, null, item.count); } catch (_) {}
                }
              }
              container.close();
            }
          } catch (_) {}
        }
      }
      return this.executeSuicideWaterfall(bot);
    }

    if (action === 'DIRECT_DIE') {
      return this.executeSuicideWaterfall(bot);
    }

    return 'UNKNOWN_ACTION';
  }
}

export const deliveryEngine = new DeliveryEngine();
export default DeliveryEngine;
