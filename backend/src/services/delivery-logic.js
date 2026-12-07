const PLAYER_NAME_PATTERN = /^[A-Za-z0-9_]{1,16}$/;
const MAX_COORDINATE = 29_999_984;

function parseWholeNumber(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value.trim());
  return NaN;
}

export function normalizeItemName(name) {
  if (typeof name !== 'string') return '';
  return name
    .trim()
    .toLowerCase()
    .replace(/^minecraft:/, '')
    .replace(/[\s-]+/g, '_');
}

export function findRegistryItem(registry, itemName) {
  const normalized = normalizeItemName(itemName);
  if (!normalized || !registry?.itemsByName) return null;

  return registry.itemsByName[normalized]
    || Object.values(registry.itemsByName).find((item) => normalizeItemName(item?.name) === normalized)
    || null;
}

export function countItems(items, itemType) {
  return (items || []).reduce((total, item) => {
    if (item && item.type === itemType) return total + (Number(item.count) || 0);
    return total;
  }, 0);
}

export function validatePlayerName(playerName) {
  const name = typeof playerName === 'string' ? playerName.trim() : '';
  if (!PLAYER_NAME_PATTERN.test(name)) {
    throw new Error('Enter a valid Minecraft username (1–16 letters, numbers, or underscores).');
  }
  return name;
}

export function validateDeliveryCount(count, maxCount = 64) {
  const value = parseWholeNumber(count);
  const configuredLimit = Number(maxCount);
  const limit = Math.max(1, Math.min(64, Number.isSafeInteger(configuredLimit) && configuredLimit > 0 ? configuredLimit : 64));
  if (!Number.isSafeInteger(value) || value < 1 || value > limit) {
    throw new Error(`Quantity must be a whole number from 1 to ${limit}.`);
  }
  return value;
}

export function validateTargetCoordinates(x, z) {
  const targetX = parseWholeNumber(x);
  const targetZ = parseWholeNumber(z);
  if (!Number.isSafeInteger(targetX) || !Number.isSafeInteger(targetZ)) {
    throw new Error('Target coordinates must be whole numbers.');
  }
  if (Math.abs(targetX) > MAX_COORDINATE || Math.abs(targetZ) > MAX_COORDINATE) {
    throw new Error(`Coordinates must be between -${MAX_COORDINATE} and ${MAX_COORDINATE}.`);
  }
  return { x: targetX, z: targetZ };
}

/**
 * Parse the whisper syntax: !kit <name> [X Z]. Kit names may contain spaces;
 * optional coordinates are recognized only when the final two tokens are integers.
 */
export function parseKitCommand(message) {
  if (typeof message !== 'string') return null;
  const commandMatch = message.trim().match(/^(?:!kit|!deliver|!get|!trade|\/trade)\s+(.+)$/i);
  if (!commandMatch) return null;

  let args = commandMatch[1].trim();
  if (!args) return null;

  let targetX;
  let targetZ;
  const coordsMatch = args.match(/(?:^|\s)(-?\d+)\s+(-?\d+)$/);
  if (coordsMatch) {
    targetX = Number(coordsMatch[1]);
    targetZ = Number(coordsMatch[2]);
    if (Math.abs(targetX) > MAX_COORDINATE || Math.abs(targetZ) > MAX_COORDINATE) {
      return { error: `Coordinates must be between -${MAX_COORDINATE} and ${MAX_COORDINATE}.` };
    }
    args = args.slice(0, coordsMatch.index).trim();
  }

  if (args.startsWith('"') && args.endsWith('"')) args = args.slice(1, -1).trim();
  if (args.startsWith("'") && args.endsWith("'")) args = args.slice(1, -1).trim();
  if (!args || args.length > 64) return null;

  return {
    chestName: args,
    ...(targetX !== undefined ? { targetX, targetZ, hasExplicitCoords: true } : { hasExplicitCoords: false }),
  };
}
