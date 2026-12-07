export const PATHS = Object.freeze({
  login: '/login',
  home: '/',
  dashboard: '/dashboard',
  deliveries: '/deliveries',
  storage: '/storage',
  bots: '/bots',
  botDetailsPattern: '/bots/:botId',
  botDetails: (botId) => `/bots/${encodeURIComponent(botId)}`,
  groups: '/groups',
  servers: '/servers',
  tasks: '/tasks',
  pluginStore: '/plugin-store',
  plugins: '/plugins',
  settings: '/settings',
});

// Keep saved bookmarks and older links working while the UI uses clean URLs.
export const LEGACY_PATHS = Object.freeze({
  dashboard: '/fleet',
  deliveries: '/fleet/delivery',
  storage: '/fleet/chests',
  chests: '/chests',
  bots: '/fleet/bots',
  botDetailsPattern: '/fleet/bots/:botId',
  groups: '/fleet/swarms',
  servers: '/fleet/servers',
  tasks: '/fleet/tasks',
});
