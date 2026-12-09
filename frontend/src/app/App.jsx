import { Navigate, Outlet, Route, Routes, useParams } from 'react-router-dom';
import { ToastContainer } from '@/components/ToastContainer';
import AppShell from '@/components/layout/AppShell';
import LoginPage from '@/features/auth/LoginPage';
import BotsPage from '@/features/bots/BotsPage';
import BotDetailsPage from '@/features/bots/BotDetailsPage';
import DashboardPage from '@/features/dashboard/DashboardPage';
import DeliveriesPage from '@/features/deliveries/DeliveriesPage';
import BotGroupsPage from '@/features/groups/BotGroupsPage';
import StoragePage from '@/features/inventory/StoragePage';
import InstalledPluginsPage from '@/features/plugins/InstalledPluginsPage';
import PluginStorePage from '@/features/plugins/PluginStorePage';
import ServersPage from '@/features/servers/ServersPage';
import SettingsPage from '@/features/settings/SettingsPage';
import TasksPage from '@/features/tasks/TasksPage';
import { useAuth } from '@/context/AuthContext';
import ActionAnalyticsTracker from '@/features/analytics/ActionAnalyticsTracker';
import { LEGACY_PATHS, PATHS } from './paths';

function PrivateRoute() {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return (
      <div className="fixed inset-0 flex items-center justify-center gap-3 bg-mdb-bg text-sm text-mdb-text-secondary" role="status">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-mdb-border border-t-mdb-primary" />
        Loading account...
      </div>
    );
  }

  return isAuthenticated ? <Outlet /> : <Navigate to={PATHS.login} replace />;
}

function RedirectOldBotDetails() {
  const { botId } = useParams();
  return <Navigate to={PATHS.botDetails(botId)} replace />;
}

export default function App() {
  return (
    <>
      <ActionAnalyticsTracker />
      <Routes>
        <Route path={PATHS.login} element={<LoginPage />} />
        <Route element={<PrivateRoute />}>
          <Route path={PATHS.botDetailsPattern} element={<BotDetailsPage />} />
          <Route path={LEGACY_PATHS.botDetailsPattern} element={<RedirectOldBotDetails />} />
          <Route element={<AppShell />}>
            <Route path={PATHS.home} element={<Navigate to={PATHS.dashboard} replace />} />
            <Route path={PATHS.dashboard} element={<DashboardPage />} />
            <Route path={PATHS.deliveries} element={<DeliveriesPage />} />
            <Route path={PATHS.storage} element={<StoragePage />} />
            <Route path={PATHS.bots} element={<BotsPage />} />
            <Route path={PATHS.groups} element={<BotGroupsPage />} />
            <Route path={PATHS.servers} element={<ServersPage />} />
            <Route path={PATHS.tasks} element={<TasksPage />} />
            <Route path={PATHS.pluginStore} element={<PluginStorePage />} />
            <Route path={PATHS.plugins} element={<InstalledPluginsPage />} />
            <Route path={PATHS.settings} element={<SettingsPage />} />
          </Route>

          <Route path={LEGACY_PATHS.dashboard} element={<Navigate to={PATHS.dashboard} replace />} />
          <Route path={LEGACY_PATHS.deliveries} element={<Navigate to={PATHS.deliveries} replace />} />
          <Route path={LEGACY_PATHS.storage} element={<Navigate to={PATHS.storage} replace />} />
          <Route path={LEGACY_PATHS.chests} element={<Navigate to={PATHS.storage} replace />} />
          <Route path={LEGACY_PATHS.bots} element={<Navigate to={PATHS.bots} replace />} />
          <Route path={LEGACY_PATHS.groups} element={<Navigate to={PATHS.groups} replace />} />
          <Route path={LEGACY_PATHS.servers} element={<Navigate to={PATHS.servers} replace />} />
          <Route path={LEGACY_PATHS.tasks} element={<Navigate to={PATHS.tasks} replace />} />
        </Route>
        <Route path="*" element={<Navigate to={PATHS.dashboard} replace />} />
      </Routes>
      <ToastContainer />
    </>
  );
}
