import { EventEmitter } from 'events';
import { Vec3 } from 'vec3';
import { parseSignText, extractChestName } from '../utils/sign-parser.js';
import { openChestSafely } from '../utils/chest-helpers.js';
import pathfinderModule from 'mineflayer-pathfinder';
import { schema } from '../db/index.js';
import { eq, and } from 'drizzle-orm';

const { chestLocations } = schema;

const { goals } = pathfinderModule;

export class ChestScanner extends EventEmitter {
  constructor(bot, db) {
    super();
    this.bot = bot;
    this.db = db;
    this.scanning = false;
    this.abortController = null;
  }

  /**
   * Scan for chests within radius of bot's current position.
   * @param {number} radius - Scan radius in blocks (default from config)
   * @param {Object} options - { scanMarkedOnly: boolean }
   * @returns {Promise<Object>} Scan results
   */
  async scan(radius = 32, options = {}) {
    if (this.scanning) {
      throw new Error('Scan already in progress');
    }

    this.scanning = true;
    this.abortController = new AbortController();
    
    const results = { found: 0, cataloged: 0, errors: [] };

    try {
      // Step 1: Discover chest blocks in range
      const chestBlocks = this.findChestBlocks(radius);
      this.emit('progress', { phase: 'discovery', found: chestBlocks.length });

      // Step 2: Pathfind to each chest and read contents
      const scannedKeys = new Set();
      for (const block of chestBlocks) {
        if (this.abortController.signal.aborted) break;
        
        try {
          await this.scanSingleChest(block, options);
          scannedKeys.add(`${block.position.x},${block.position.y},${block.position.z}`);
          results.cataloged++;
        } catch (err) {
          results.errors.push({ position: block.position, error: err.message });
        }
        
        results.found++;
        this.emit('progress', { phase: 'scanning', current: results.found, total: chestBlocks.length });
        await new Promise(r => setTimeout(r, 200));
      }

      // Step 3: Clean up stale/missing chests within scanned radius
      if (this.bot._botId && this.bot.entity?.position) {
        const { chestService } = await import('./chest.js');
        const botPos = this.bot.entity.position;
        const allBotChests = await this.db.query.chestLocations.findMany({
          where: (chestLocations, { eq }) => eq(chestLocations.botId, this.bot._botId),
        });

        for (const chest of allBotChests) {
          const dx = Math.abs(chest.x - botPos.x);
          const dy = Math.abs(chest.y - botPos.y);
          const dz = Math.abs(chest.z - botPos.z);
          if (dx <= radius && dy <= radius && dz <= radius) {
            const key = `${chest.x},${chest.y},${chest.z}`;
            if (!scannedKeys.has(key)) {
              await this.db.delete(schema.chestLocations).where(eq(chestLocations.id, chest.id));
              if (chest.name) {
                try { chestService.delete(chest.name); } catch (_) {}
              }
            }
          }
        }
      }

      this.emit('complete', results);
      return results;
    } finally {
      this.scanning = false;
      this.abortController = null;
    }
  }

  /**
   * Find all chest and trapped_chest blocks within radius, sorted nearest to farthest.
   */
  findChestBlocks(radius) {
    const botPos = this.bot.entity?.position;
    const blocks = [];
    
    for (let x = -radius; x <= radius; x++) {
      for (let y = -radius; y <= radius; y++) {
        for (let z = -radius; z <= radius; z++) {
          const pos = botPos.offset(x, y, z);
          const block = this.bot.blockAt(pos);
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

  /**
   * Scan a single chest: pathfind, open, read contents, check for sign.
   */
  async scanSingleChest(block, options) {
    const pos = block.position;
    
    // Pathfind to chest
    await this.pathTo(pos);
    
    // Check for sign (Scan Marked mod)
    let signData = null;
    let chestName = null;
    
    const signBlock = this.findAttachedSign(block);
    if (signBlock) {
      const lines = this.readSignLines(signBlock);
      signData = parseSignText(lines);
      chestName = extractChestName(signData);
      
      if (options.scanMarkedOnly && !chestName) {
        return; // Skip unnamed chests when scanMarkedOnly
      }
    }
    
    // Open container and read contents safely
    const container = await openChestSafely(this.bot, block);
    if (!container) throw new Error(`Could not open container at (${pos.x}, ${pos.y}, ${pos.z})`);
    const contents = this.readContainerContents(container);
    container.close();
    
    // Determine chest name
    if (!chestName) {
      const primaryItem = contents.items[0]?.name;
      if (primaryItem) {
        chestName = `unnamed:${primaryItem}`;
      } else {
        // IN-03: Use coordinates as unique name for empty chests
        chestName = `empty:${pos.x},${pos.y},${pos.z}`;
      }
    }
    
    // Save to database
    await this.saveChestToDb({
      name: chestName,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      item: contents.items[0]?.name || 'unknown',
      itemCount: contents.items[0]?.count || 0,
      allItems: contents.items,
      source: signData ? 'sign' : 'scan',
      signData,
      status: 'active',
      lastScanned: Date.now(),
      botId: this.bot._botId,
    });
  }

  /**
   * Pathfind to a chest position with distance pre-check, GoalGetToBlock, movement tuning, and fallback pathing.
   */
  async pathTo(pos, range = 2.0, timeoutMs = 25000) {
    if (!this.bot || !this.bot.pathfinder) {
      throw new Error('Bot pathfinder is not initialized');
    }

    const targetVec = { x: Number(pos.x), y: Number(pos.y), z: Number(pos.z) };

    // 1. Distance pre-check: if bot is already standing next to target (<= 2.3 blocks), no pathing needed
    if (this.bot.entity?.position) {
      const currentDist = this.bot.entity.position.distanceTo(targetVec);
      if (currentDist <= Math.max(range, 2.0) + 0.3) {
        if (this.bot.pathfinder.isMoving()) {
          this.bot.pathfinder.stop();
        }
        return;
      }
    }

    // Tune pathfinder movements
    if (this.bot.pathfinder.movements) {
      this.bot.pathfinder.movements.canDig = false;
      this.bot.pathfinder.movements.scafoldingBlocks = [];
      this.bot.pathfinder.movements.allowSprinting = false;
      this.bot.pathfinder.movements.allowFreeMotion = true;
      this.bot.pathfinder.movements.allowParkour = true;
    }

    const attemptPathing = (goal, timeoutMs) => {
      return new Promise((resolve, reject) => {
        let settled = false;

        const finish = (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (this.bot) {
            this.bot.removeListener('goal_reached', onGoalReached);
            this.bot.removeListener('path_stop', onPathStop);
            this.bot.removeListener('path_reset', onPathReset);
          }
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        };

        const onGoalReached = () => finish();

        const onPathStop = () => {
          if (this.bot?.entity?.position && this.bot.entity.position.distanceTo(targetVec) <= Math.max(range, 2.0) + 0.5) {
            finish();
          } else {
            finish(new Error('Pathfinding stopped before reaching goal'));
          }
        };

        const onPathReset = (reason) => {
          if (reason === 'goal_updated' || reason === 'did_not_converge') {
            finish(new Error(`Pathfinding reset: ${reason}`));
          }
        };

        const timer = setTimeout(() => {
          if (this.bot?.pathfinder) {
            this.bot.pathfinder.stop();
          }
          finish(new Error(`Pathfinding timeout after ${timeoutMs}ms`));
        }, timeoutMs);

        this.bot.once('goal_reached', onGoalReached);
        this.bot.once('path_stop', onPathStop);
        this.bot.once('path_reset', onPathReset);

        this.bot.pathfinder.setGoal(goal);
      });
    };

    // 2. Primary attempt: GoalGetToBlock or GoalNear(2.0)
    const primaryGoal = (typeof goals.GoalGetToBlock === 'function')
      ? new goals.GoalGetToBlock(targetVec.x, targetVec.y, targetVec.z)
      : new goals.GoalNear(targetVec.x, targetVec.y, targetVec.z, range);

    try {
      await attemptPathing(primaryGoal, Math.floor(timeoutMs * 0.6));
      return;
    } catch (primaryErr) {
      if (this.bot.entity?.position && this.bot.entity.position.distanceTo(targetVec) <= Math.max(range, 2.0) + 0.5) {
        if (this.bot.pathfinder.isMoving()) this.bot.pathfinder.stop();
        return;
      }

      // 3. Fallback attempt: GoalNear with larger range (2.5)
      const fallbackGoal = new goals.GoalNear(targetVec.x, targetVec.y, targetVec.z, Math.max(range, 2.5));
      try {
        await attemptPathing(fallbackGoal, Math.floor(timeoutMs * 0.4));
        return;
      } catch (_) {
        if (this.bot.entity?.position && this.bot.entity.position.distanceTo(targetVec) <= 3.0) {
          if (this.bot.pathfinder.isMoving()) this.bot.pathfinder.stop();
          return;
        }
        throw new Error(`Could not pathfind to (${targetVec.x}, ${targetVec.y}, ${targetVec.z}): ${primaryErr.message}`);
      }
    }
  }

  /**
   * Find a sign block attached to the chest's front or back face.
   */
  findAttachedSign(chestBlock) {
    const pos = chestBlock.position;
    
    // Check north and south faces (z-1 and z+1)
    const faces = [
      { dx: 0, dy: 0, dz: -1 }, // north
      { dx: 0, dy: 0, dz: 1 },  // south
    ];
    
    for (const face of faces) {
      const signPos = pos.offset(face.dx, face.dy, face.dz);
      const block = this.bot.blockAt(signPos);
      if (block && block.name.includes('sign')) {
        return block;
      }
    }
    
    return null;
  }

  /**
   * Read sign text lines from a sign block.
   */
  readSignLines(signBlock) {
    // Mineflayer stores sign text in block entity data
    const entity = signBlock?.entity;
    if (!entity) return [];
    
    return [
      entity.Text1 || '',
      entity.Text2 || '',
      entity.Text3 || '',
      entity.Text4 || '',
    ];
  }

  /**
   * Read all items from an open container.
   */
  readContainerContents(container) {
    const items = container.slots
      .filter(slot => slot !== null)
      .map(slot => ({
        name: this.bot.registry.items[slot.type]?.name || 'unknown',
        count: slot.count,
        slot: slot.slot,
      }));
    
    return { items, totalSlots: container.slots.length };
  }

  /**
   * Save or update chest in database.
   */
  async saveChestToDb(chestData) {
    const { chestService } = await import('./chest.js');

    // Query existing chests by (x,y,z) OR by name for this bot to prevent duplicate entries
    const existingList = await this.db.query.chestLocations.findMany({
      where: (chestLocations, { and, eq, or }) =>
        and(
          eq(chestLocations.botId, chestData.botId),
          or(
            and(
              eq(chestLocations.x, chestData.x),
              eq(chestLocations.y, chestData.y),
              eq(chestLocations.z, chestData.z)
            ),
            eq(chestLocations.name, chestData.name)
          )
        ),
    });

    const primary = existingList[0];

    if (primary) {
      await this.db.update(schema.chestLocations)
        .set({
          name: chestData.name,
          x: chestData.x,
          y: chestData.y,
          z: chestData.z,
          itemName: chestData.item,
          itemCount: chestData.itemCount,
          allItems: JSON.stringify(chestData.allItems),
          lastScanned: chestData.lastScanned,
          status: chestData.status,
        })
        .where(eq(chestLocations.id, primary.id));

      // Remove extra duplicate rows
      for (let i = 1; i < existingList.length; i++) {
        await this.db.delete(schema.chestLocations).where(eq(chestLocations.id, existingList[i].id));
      }
    } else {
      await this.db.insert(schema.chestLocations).values({
        id: crypto.randomUUID(),
        userId: this.bot._userId,
        serverId: this.bot._serverId,
        name: chestData.name,
        x: chestData.x,
        y: chestData.y,
        z: chestData.z,
        itemName: chestData.item,
        itemCount: chestData.itemCount,
        allItems: JSON.stringify(chestData.allItems),
        source: chestData.source,
        signData: chestData.signData ? JSON.stringify(chestData.signData) : null,
        status: chestData.status,
        lastScanned: chestData.lastScanned,
        botId: chestData.botId,
        createdAt: Date.now(),
      });
    }

    // Save/update in chestData.json
    if (chestData.name && chestData.item && !chestData.name.startsWith('empty:')) {
      chestService.save(chestData.name, {
        x: chestData.x,
        y: chestData.y,
        z: chestData.z,
        item: chestData.item,
      });
    }
  }

  /**
   * Rescan a single chest after delivery.
   */
  async rescanChest(x, y, z) {
    const pos = new Vec3(x, y, z);
    const block = this.bot.blockAt(pos);
    
    if (!block || (block.name !== 'chest' && block.name !== 'trapped_chest')) {
      // Chest missing or moved
      await this.markChestUnavailable(x, y, z);
      return { status: 'unavailable', reason: 'Chest not found at position' };
    }
    
    // Read contents safely
    await this.pathTo(pos);
    const container = await openChestSafely(this.bot, block);
    if (!container) return { status: 'unavailable', reason: 'Failed to open chest container safely' };
    const contents = this.readContainerContents(container);
    container.close();
    
    // Update database
    await this.updateChestCount(x, y, z, contents.items[0]?.count || 0);
    
    return { status: 'active', itemCount: contents.items[0]?.count || 0 };
  }

  async markChestUnavailable(x, y, z) {
    const botId = this.bot._botId;
    await this.db.update(schema.chestLocations)
      .set({ status: 'unavailable' })
      .where(
        and(
          eq(chestLocations.botId, botId),
          eq(chestLocations.x, x),
          eq(chestLocations.y, y),
          eq(chestLocations.z, z)
        )
      );
  }

  async updateChestCount(x, y, z, count) {
    const botId = this.bot._botId;
    await this.db.update(schema.chestLocations)
      .set({ 
        itemCount: count,
        lastScanned: Date.now()
      })
      .where(
        and(
          eq(chestLocations.botId, botId),
          eq(chestLocations.x, x),
          eq(chestLocations.y, y),
          eq(chestLocations.z, z)
        )
      );
  }

  /**
   * Abort the current scan.
   */
  abort() {
    if (this.abortController) {
      this.abortController.abort();
    }
  }
}