const RAW_API_ORIGIN = import.meta.env?.VITE_API_BASE_URL?.trim() || '';
const API_ORIGIN = normalizeApiOrigin(RAW_API_ORIGIN);
const MANAGEMENT_API = '/management';
const BOT_STORAGE_API = '/storage';

function normalizeApiOrigin(value) {
  if (!value) return '';
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('VITE_API_BASE_URL must be an absolute HTTP or HTTPS origin.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('VITE_API_BASE_URL must contain only an HTTP or HTTPS origin, without a path.');
  }
  return parsed.origin;
}

const pathSegment = (value) => encodeURIComponent(String(value));

async function request(endpoint, options = {}) {
  const requestPath = endpoint === '/api' || endpoint.startsWith('/api/')
    ? endpoint
    : `/api${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const url = `${API_ORIGIN}${requestPath}`;
  const headers = new Headers(options.headers || {});
  headers.set('Accept', 'application/json');
  if (options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
    cache: 'no-store',
  });

  if (!response.ok) {
    const responseText = await response.text().catch(() => '');
    let message = responseText || `HTTP ${response.status}`;
    try {
      const errorBody = JSON.parse(responseText);
      if (typeof errorBody?.error === 'string') message = errorBody.error;
    } catch {
      // Keep the response text for plain-text and HTML error pages.
    }
    throw new Error(message);
  }

  const contentType = response.headers.get('content-type');
  return contentType?.includes('application/json') ? response.json() : response.text();
}

export const authApi = {
  login: (username, password) => request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  currentUser: () => request('/auth/me'),
  providers: () => request('/auth/providers'),
  microsoftLoginUrl: () => `${API_ORIGIN}/api/auth/microsoft`,
  identities: () => request('/auth/identities'),
  linkMicrosoft: () => request('/auth/microsoft/link', { method: 'POST', body: JSON.stringify({}) }),
  unlinkMicrosoft: () => request('/auth/microsoft/link', { method: 'DELETE' }),
};

export const analyticsApi = {
  trackActions: (events, options = {}) => request('/analytics/actions', {
    method: 'POST',
    body: JSON.stringify({ events }),
    ...options,
  }),
  getSummary: (days = 30, page = '/dashboard') => request(
    `/analytics/actions/summary?days=${encodeURIComponent(days)}&page=${encodeURIComponent(page)}`,
  ),
};

export const dashboardApi = {
  get: () => request(`${MANAGEMENT_API}/dashboard`),
};

export const botApi = {
  list: () => request(`${MANAGEMENT_API}/bots`),
  get: (botId) => request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}`),
  create: (data) => request(`${MANAGEMENT_API}/bots`, { method: 'POST', body: JSON.stringify(data) }),
  start: (botId) => request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}/start`, { method: 'POST' }),
  stop: (botId) => request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}/stop`, { method: 'POST' }),
  sendCommand: (botId, command) => request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}/command`, {
    method: 'POST',
    body: JSON.stringify({ command }),
  }),
  getInventory: (botId) => request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}/inventory`),
  getLogs: (botId) => request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}/logs`),
  listItems: (botId) => request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}/items`),
  delete: (botId) => request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}`, { method: 'DELETE' }),
};

export const serverApi = {
  list: () => request(`${MANAGEMENT_API}/servers`),
  create: (data) => request(`${MANAGEMENT_API}/servers`, { method: 'POST', body: JSON.stringify(data) }),
  update: (serverId, data) => request(`${MANAGEMENT_API}/servers/${pathSegment(serverId)}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (serverId) => request(`${MANAGEMENT_API}/servers/${pathSegment(serverId)}`, { method: 'DELETE' }),
};

export const groupApi = {
  list: () => request(`${MANAGEMENT_API}/groups`),
  create: (data) => request(`${MANAGEMENT_API}/groups`, { method: 'POST', body: JSON.stringify(data) }),
  update: (groupId, data) => request(`${MANAGEMENT_API}/groups/${pathSegment(groupId)}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (groupId) => request(`${MANAGEMENT_API}/groups/${pathSegment(groupId)}`, { method: 'DELETE' }),
  addBot: (groupId, botId) => request(`${MANAGEMENT_API}/groups/${pathSegment(groupId)}/bots`, {
    method: 'POST',
    body: JSON.stringify({ botId }),
  }),
  removeBot: (groupId, botId) => request(`${MANAGEMENT_API}/groups/${pathSegment(groupId)}/bots/${pathSegment(botId)}`, { method: 'DELETE' }),
  listBots: (groupId) => request(`${MANAGEMENT_API}/groups/${pathSegment(groupId)}/bots`),
  getStats: (groupId) => request(`${MANAGEMENT_API}/groups/${pathSegment(groupId)}/stats`),
  getMemory: (groupId) => request(`${MANAGEMENT_API}/groups/${pathSegment(groupId)}/memory`),
  setMemory: (groupId, data) => request(`${MANAGEMENT_API}/groups/${pathSegment(groupId)}/memory`, {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  deleteMemory: (groupId, key) => request(`${MANAGEMENT_API}/groups/${pathSegment(groupId)}/memory/${encodeURIComponent(key)}`, { method: 'DELETE' }),
};

export const taskApi = {
  list: () => request(`${MANAGEMENT_API}/tasks`),
  listForGroup: (groupId, status) => request(`${MANAGEMENT_API}/groups/${pathSegment(groupId)}/tasks${status ? `?status=${encodeURIComponent(status)}` : ''}`),
  createForGroup: (groupId, data) => request(`${MANAGEMENT_API}/groups/${pathSegment(groupId)}/tasks`, {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  cancel: (taskId) => request(`${MANAGEMENT_API}/tasks/${pathSegment(taskId)}`, { method: 'DELETE' }),
};

export const storageApi = {
  // Shared storage locations used as delivery sources.
  list: () => request(`${MANAGEMENT_API}/chests`),
  create: (data) => request(`${MANAGEMENT_API}/chests`, { method: 'POST', body: JSON.stringify(data) }),
  update: (storageId, data) => request(`${MANAGEMENT_API}/chests/${pathSegment(storageId)}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (storageId) => request(`${MANAGEMENT_API}/chests/${pathSegment(storageId)}`, { method: 'DELETE' }),

  // Bot-specific scanned storage and scan controls.
  listForBot: (botId) => request(`${BOT_STORAGE_API}/${pathSegment(botId)}`),
  createForBot: (botId, data) => request(`${BOT_STORAGE_API}/${pathSegment(botId)}`, { method: 'POST', body: JSON.stringify(data) }),
  startScan: (botId, radius = 32) => request(`${BOT_STORAGE_API}/${pathSegment(botId)}/scan`, {
    method: 'POST',
    body: JSON.stringify({ radius }),
  }),
  getScanStatus: (botId) => request(`${BOT_STORAGE_API}/${pathSegment(botId)}/scan/status`),
  stopScan: (botId) => request(`${BOT_STORAGE_API}/${pathSegment(botId)}/scan/abort`, { method: 'POST' }),
  getScanSettings: (botId) => request(`${BOT_STORAGE_API}/${pathSegment(botId)}/scan/config`),
  updateScanSettings: (botId, settings) => request(`${BOT_STORAGE_API}/${pathSegment(botId)}/scan/config`, {
    method: 'PUT',
    body: JSON.stringify(settings),
  }),
  rescan: (botId, x, y, z) => request(`${BOT_STORAGE_API}/${pathSegment(botId)}/rescan`, {
    method: 'POST',
    body: JSON.stringify({ x, y, z }),
  }),
  updateRules: (storageId, rules) => request(`${BOT_STORAGE_API}/${pathSegment(storageId)}/rules`, {
    method: 'PUT',
    body: typeof rules === 'string' ? rules : JSON.stringify(rules),
  }),
  resetCooldowns: (storageId) => request(`${BOT_STORAGE_API}/${pathSegment(storageId)}/reset-cooldowns`, { method: 'POST' }),
};

export const deliveryApi = {
  getSettings: () => request(`${MANAGEMENT_API}/delivery-config`),
  updateSettings: (settings) => request(`${MANAGEMENT_API}/delivery-config`, {
    method: 'POST',
    body: JSON.stringify(settings),
  }),
  orderKit: (botId, kitName, count, playerName, options = {}) => request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}/trade`, {
    method: 'POST',
    body: JSON.stringify({ itemName: kitName, count, playerName, ...options }),
  }),
};

export const settingsApi = {
  get: () => request(`${MANAGEMENT_API}/settings`),
  update: (settings) => request(`${MANAGEMENT_API}/settings`, { method: 'PUT', body: JSON.stringify(settings) }),
};

export const userApi = {
  list: () => request('/auth/users'),
  create: (data) => request('/auth/users', { method: 'POST', body: JSON.stringify(data) }),
  delete: (userId) => request(`/auth/users/${pathSegment(userId)}`, { method: 'DELETE' }),
};

export const whitelistApi = {
  list: (botId) => botId
    ? request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}/whitelist`)
    : request(`${MANAGEMENT_API}/whitelist`),
  add: (botIdOrData, data) => data !== undefined
    ? request(`${MANAGEMENT_API}/bots/${pathSegment(botIdOrData)}/whitelist`, { method: 'POST', body: JSON.stringify(data) })
    : request(`${MANAGEMENT_API}/whitelist`, { method: 'POST', body: JSON.stringify(botIdOrData) }),
  update: (botId, playerName, data) => data !== undefined
    ? request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}/whitelist/${encodeURIComponent(playerName)}`, { method: 'PUT', body: JSON.stringify(data) })
    : request(`${MANAGEMENT_API}/whitelist/${encodeURIComponent(botId)}`, { method: 'PUT', body: JSON.stringify(playerName) }),
  remove: (botId, playerName) => playerName !== undefined
    ? request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}/whitelist/${encodeURIComponent(playerName)}`, { method: 'DELETE' })
    : request(`${MANAGEMENT_API}/whitelist/${encodeURIComponent(botId)}`, { method: 'DELETE' }),
  resetCooldown: (botId, playerName) => request(`${MANAGEMENT_API}/bots/${pathSegment(botId)}/whitelist/${encodeURIComponent(playerName)}/reset-cooldown`, { method: 'POST' }),
};

export const pluginUIApi = {
  getRegistry: () => request('/plugin-ui/registry'),
};

export const pluginApi = {
  getDetails: (pluginId) => request(`/plugins/${pathSegment(pluginId)}`),
  toggle: (pluginId, enabled) => request(`/plugins/${pathSegment(pluginId)}/toggle`, {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
  }),
  getSettings: (pluginId) => request(`/plugins/${pathSegment(pluginId)}/settings`),
  updateSettings: (pluginId, settings) => request(`/plugins/${pathSegment(pluginId)}/settings`, {
    method: 'PUT',
    body: JSON.stringify(settings),
  }),
  getAvailable: () => request('/plugin-store/available'),
  getInstalled: () => request('/plugin-store/installed'),
  getRepositories: () => request('/plugin-store/repos'),
  addRepository: (name, url) => request('/plugin-store/repos', { method: 'POST', body: JSON.stringify({ name, url }) }),
  updateRepository: (repositoryId, data) => request(`/plugin-store/repos/${pathSegment(repositoryId)}`, { method: 'PUT', body: JSON.stringify(data) }),
  removeRepository: (repositoryId) => request(`/plugin-store/repos/${pathSegment(repositoryId)}`, { method: 'DELETE' }),
  install: (pluginId, downloadUrl) => request(`/plugin-store/install/${pathSegment(pluginId)}`, { method: 'POST', body: JSON.stringify({ downloadUrl }) }),
  uninstall: (pluginId) => request(`/plugin-store/uninstall/${pathSegment(pluginId)}`, { method: 'DELETE' }),
  update: (pluginId) => request(`/plugin-store/update/${pathSegment(pluginId)}`, { method: 'POST' }),
};

export class RealtimeClient {
  constructor() {
    this.ws = null;
    this.listeners = new Map();
    this.subscribedBotIds = new Set();
    this.subscribedGroupIds = new Set();
    this.reconnectTimer = null;
    this.connected = false;
    this.manuallyDisconnected = false;
  }

  connect() {
    this.manuallyDisconnected = false;
    if (this.ws && [WebSocket.CONNECTING, WebSocket.OPEN].includes(this.ws.readyState)) return;

    const url = new URL('/ws', API_ORIGIN || window.location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    try {
      this.ws = new WebSocket(url.toString());
    } catch {
      return;
    }

    this.ws.onopen = () => {
      this.connected = true;
      for (const botId of this.subscribedBotIds) {
        this.ws.send(JSON.stringify({ type: 'subscribe_bot', botId }));
      }
      for (const groupId of this.subscribedGroupIds) {
        this.ws.send(JSON.stringify({ type: 'subscribe_group', groupId }));
      }
    };

    this.ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        this.dispatch(message.type, message);
      } catch {
        // Ignore malformed WebSocket messages.
      }
    };

    this.ws.onclose = (event) => {
      this.connected = false;
      clearTimeout(this.reconnectTimer);
      if (!this.manuallyDisconnected && event.code !== 1008) {
        this.reconnectTimer = setTimeout(() => this.connect(), 3000);
      }
    };

    this.ws.onerror = () => {
      this.connected = false;
    };
  }

  dispatch(eventType, data) {
    for (const callback of this.listeners.get(eventType) || []) {
      try {
        callback(data);
      } catch {
        // A component listener must not break other realtime subscribers.
      }
    }
  }

  on(eventType, callback) {
    if (!this.listeners.has(eventType)) this.listeners.set(eventType, new Set());
    this.listeners.get(eventType).add(callback);
    return () => this.off(eventType, callback);
  }

  off(eventType, callback) {
    this.listeners.get(eventType)?.delete(callback);
  }

  subscribeBot(botId) {
    this.subscribedBotIds.add(botId);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'subscribe_bot', botId }));
    }
  }

  unsubscribeBot(botId) {
    this.subscribedBotIds.delete(botId);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'unsubscribe_bot', botId }));
    }
  }

  subscribeGroup(groupId) {
    this.subscribedGroupIds.add(groupId);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'subscribe_group', groupId }));
    }
  }

  unsubscribeGroup(groupId) {
    this.subscribedGroupIds.delete(groupId);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'unsubscribe_group', groupId }));
    }
  }

  disconnect() {
    this.manuallyDisconnected = true;
    clearTimeout(this.reconnectTimer);
    this.subscribedBotIds.clear();
    this.subscribedGroupIds.clear();
    this.listeners.clear();
    this.ws?.close();
    this.ws = null;
  }
}

export const realtimeClient = new RealtimeClient();

export const api = {
  request,
  auth: authApi,
  analytics: analyticsApi,
  dashboard: dashboardApi,
  bots: botApi,
  servers: serverApi,
  groups: groupApi,
  tasks: taskApi,
  storage: storageApi,
  deliveries: deliveryApi,
  settings: settingsApi,
  users: userApi,
  whitelist: whitelistApi,
  plugins: pluginApi,
  pluginUI: pluginUIApi,
  realtime: realtimeClient,
};
