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

// Keep the everyday links identical across the desktop and mobile navigation.
export const primaryNavigationItems = [
  { path: PATHS.dashboard, label: 'Dashboard', icon: LayoutDashboard, end: true },
  { path: PATHS.bots, label: 'Bots', icon: Bot },
  { path: PATHS.deliveries, label: 'Deliveries', icon: Truck },
  { path: PATHS.storage, label: 'Storage', icon: Box },
];

// Less frequent destinations stay available without crowding the main navigation.
export const moreNavigationItems = [
  { path: PATHS.groups, label: 'Bot groups', icon: Layers },
  { path: PATHS.servers, label: 'Servers', icon: Server },
  { path: PATHS.tasks, label: 'Tasks', icon: ListTodo },
  { path: PATHS.pluginStore, label: 'Plugin store', icon: ShoppingCart },
  { path: PATHS.plugins, label: 'Plugins', icon: Puzzle },
  { path: PATHS.settings, label: 'Settings', icon: Settings },
];
