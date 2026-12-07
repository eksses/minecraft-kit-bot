import assert from 'node:assert/strict';
import {
  countItems,
  findRegistryItem,
  normalizeItemName,
  parseKitCommand,
  validateDeliveryCount,
  validatePlayerName,
  validateTargetCoordinates,
} from './delivery-logic.js';

assert.equal(normalizeItemName('minecraft:Diamond Sword'), 'diamond_sword');
assert.equal(findRegistryItem({ itemsByName: { diamond_sword: { id: 276, name: 'diamond_sword' } } }, 'Diamond Sword')?.id, 276);
assert.equal(countItems([{ type: 276, count: 2 }, { type: 276, count: 3 }, { type: 1, count: 4 }], 276), 5);

assert.deepEqual(parseKitCommand('!kit PvP Kit'), {
  chestName: 'PvP Kit',
  hasExplicitCoords: false,
});
assert.deepEqual(parseKitCommand('!kit "End Kit" -1250 640'), {
  chestName: 'End Kit',
  targetX: -1250,
  targetZ: 640,
  hasExplicitCoords: true,
});
assert.equal(parseKitCommand('hello there'), null);
assert.ok(parseKitCommand('!kit kit1 30000000 0').error);
assert.equal(validatePlayerName('Mine_Bot9'), 'Mine_Bot9');
assert.throws(() => validatePlayerName('name with spaces'));
assert.equal(validateDeliveryCount(64), 64);
assert.throws(() => validateDeliveryCount(65));
assert.throws(() => validateDeliveryCount(true));
for (const invalidInteger of ['1.0', '1e2', '0x10']) {
  assert.throws(() => validateDeliveryCount(invalidInteger));
}
assert.deepEqual(validateTargetCoordinates('-200', 300), { x: -200, z: 300 });
assert.throws(() => validateTargetCoordinates('', 300));
assert.throws(() => validateTargetCoordinates(true, 300));
for (const invalidCoordinate of ['12.0', '1e2', '0x10']) {
  assert.throws(() => validateTargetCoordinates(invalidCoordinate, 300));
}

console.log('Delivery logic tests passed');
