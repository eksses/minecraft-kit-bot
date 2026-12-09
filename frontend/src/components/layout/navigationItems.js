import {
  Bot,
  Box,
  Layers,
  LayoutDashboard,
  ListTodo,
  Puzzle,
  Server,
  Settings,
  ShoppingCart,
  Truck,
} from 'lucide-react';
import { PATHS } from '../../app/paths';

// Four familiar actions remain one tap away on both large and small screens.
export const primaryNavigationItems = [
  { path: PATHS.dashboard, label: 'Dashboard', mobileLabel: 'Home', icon: LayoutDashboard, end: true, analyticsAction: 'navigation.dashboard' },
  { path: PATHS.bots, label: 'Bots', icon: Bot, analyticsAction: 'navigation.bots' },
  { path: PATHS.deliveries, label: 'Deliveries', mobileLabel: 'Deliver', icon: Truck, analyticsAction: 'navigation.deliveries' },
  { path: PATHS.storage, label: 'Storage', icon: Box, analyticsAction: 'navigation.storage' },
];

export const moreNavigationItems = [
  { path: PATHS.groups, label: 'Bot groups', icon: Layers, analyticsAction: 'navigation.groups' },
  { path: PATHS.servers, label: 'Servers', icon: Server, analyticsAction: 'navigation.servers' },
  { path: PATHS.tasks, label: 'Tasks', icon: ListTodo, analyticsAction: 'navigation.tasks' },
  { path: PATHS.pluginStore, label: 'Plugin store', icon: ShoppingCart, analyticsAction: 'navigation.plugin_store' },
  { path: PATHS.plugins, label: 'Plugins', icon: Puzzle, analyticsAction: 'navigation.plugins' },
  { path: PATHS.settings, label: 'Settings', icon: Settings, analyticsAction: 'navigation.settings' },
];
