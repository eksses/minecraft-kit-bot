import assert from 'assert';
import { EventEmitter } from 'events';
import { after } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tempDir = mkdtempSync(join(tmpdir(), 'minecraft-kit-delivery-engine-'));
process.env.DATABASE_PATH = join(tempDir, 'delivery-engine-test.db');
const dbModule = await import('../db/index.js');
dbModule.initDatabase();
const { DeliveryEngine } = await import('./delivery-engine.js');
after(() => {
  dbModule.db.$client.close();
  rmSync(tempDir, { recursive: true, force: true });
});

console.log('Testing DeliveryEngine core config & supply calculation...');

const engine = new DeliveryEngine();

// Config defaults check
const config = engine.getConfig();
assert.strictEqual(config.DELIVERY_MODE, 'TPA');
assert.strictEqual(config.POST_DELIVERY_ACTION, 'FLY_HOME');
assert.strictEqual(config.STORAGE_KEYS.ender, 'ender');
assert.strictEqual(config.STORAGE_KEYS.chest, 'chest');

// Supply calculation for round-trip (FLY_HOME: multiplier = 2)
const basePos = { x: 0, y: 64, z: 0 };
const targetPos = { x: 600, y: 64, z: 800 }; // distance = 1000 blocks
const suppliesFlyHome = engine.calculateSupplies(basePos, targetPos, 'FLY_HOME');

assert.strictEqual(suppliesFlyHome.distance, 1000);
assert.strictEqual(suppliesFlyHome.totalDistance, 2000); // 2x round trip
assert.ok(suppliesFlyHome.rockets >= 20); // ~2000/120 + 5 buffer
assert.ok(suppliesFlyHome.elytraDurability > 0);

// Supply calculation for one-way (DIRECT_DIE: multiplier = 1)
const suppliesDirectDie = engine.calculateSupplies(basePos, targetPos, 'DIRECT_DIE');
assert.strictEqual(suppliesDirectDie.totalDistance, 1000);
assert.ok(suppliesDirectDie.rockets < suppliesFlyHome.rockets);

console.log('✅ Task 1: DeliveryEngine core unit tests passed!');

// Task 2: Inventory purification test
const mockInventoryItems = [
  { name: 'firework_rocket', count: 64 },
  { name: 'elytra', count: 1 },
  { name: 'ender_chest', count: 1 },
  { name: 'cobblestone', count: 32 },
  { name: 'diamond_sword', count: 1 }
];

const purified = engine.filterPurifiedItems(mockInventoryItems);
assert.strictEqual(purified.kept.length, 3);
assert.strictEqual(purified.toDeposit.length, 2);
assert.deepStrictEqual(purified.toDeposit.map(i => i.name), ['cobblestone', 'diamond_sword']);
console.log('✅ Task 2: Inventory purification unit test passed!');

// Task 3: Delivery notification string format test
const dropPos = { x: 125, y: 64, z: -350 };
const msg = engine.formatDeliveryMessage(dropPos);
assert.strictEqual(msg, 'Delivery complete! Chest placed at X: 125 Y: 64 Z: -350.');
console.log('✅ Task 3: Delivery notification string format test passed!');

// Task 4: Suicide waterfall hazard selection test
const hazards = [
  { type: 'water', pos: { x: 5, y: 64, z: 5 } },
  { type: 'lava', pos: { x: 10, y: 64, z: 10 } },
  { type: 'mob', pos: { x: 2, y: 64, z: 2 } }
];

const selected = engine.selectSuicideHazard(hazards);
assert.strictEqual(selected.type, 'lava'); // Lava highest priority
console.log('✅ Task 4: Suicide waterfall hazard selection priority test passed!');

// Task 5: resolveTargetCoordinates & runPreFlightChecklist test
async function testTargetAndPreflight() {
  engine.updateConfig({ TARGET_COORD_MODE: 'USER' });
  const explicitTarget = await engine.resolveTargetCoordinates({ x: 500, z: -800, hasExplicitCoords: true });
  assert.strictEqual(explicitTarget.x, 500);
  assert.strictEqual(explicitTarget.z, -800);

  const inventorySlots = Array(46).fill(null);
  inventorySlots[6] = { name: 'elytra', maxDurability: 432, durabilityUsed: 0 };
  inventorySlots[44] = { name: 'firework_rocket', count: 64 };
  inventorySlots[45] = { name: 'firework_rocket', count: 64 };
  const mockBot = Object.assign(new EventEmitter(), {
    entity: { position: { x: 0, y: 64, z: 0 } },
    inventory: { slots: inventorySlots },
  });
  const preflight = await engine.runPreFlightChecklist(mockBot, null, [], explicitTarget);
  assert.strictEqual(preflight.ok, true);
  assert.strictEqual(preflight.supplies.distance, 943);
  assert.ok(preflight.flightCheck.rockets.need > 20, 'preflight should calculate rockets for the requested target');
  console.log('✅ Task 5: resolveTargetCoordinates & runPreFlightChecklist passed!');
}

await testTargetAndPreflight();
const savedConfig = engine.updateConfig({ POST_DELIVERY_ACTION: 'DIRECT_DIE' });
assert.equal(savedConfig.POST_DELIVERY_ACTION, 'DIRECT_DIE');
assert.equal(new DeliveryEngine().getConfig().POST_DELIVERY_ACTION, 'DIRECT_DIE');
console.log('✅ Delivery configuration persists across service instances');
console.log('🎉 ALL DeliveryEngine unit tests passed successfully!');
