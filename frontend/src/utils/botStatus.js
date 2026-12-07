const ONLINE_STATUSES = new Set(['ONLINE', 'CONNECTING', 'IDLE', 'WORKING', 'ON_DELIVERY', 'BUSY']);
const BUSY_STATUSES = new Set(['WORKING', 'ON_DELIVERY', 'BUSY']);

export function isBotOnline(status) {
  return ONLINE_STATUSES.has(String(status || '').toUpperCase());
}

export function isBotBusy(status) {
  return BUSY_STATUSES.has(String(status || '').toUpperCase());
}

export function getBotStatus(bot) {
  return bot?.liveStatus?.status || bot?.status || 'OFFLINE';
}
