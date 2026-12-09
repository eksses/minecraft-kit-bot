import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '@/services/apiClient';
import { useToast } from '@/components/ToastContainer';
import { useRealtime } from '@/hooks/useRealtime';
import { useAuth } from '@/context/AuthContext';
import ActionInsightsCard from '@/features/analytics/ActionInsightsCard';
import { useConfirm } from '@/components/ui/ConfirmDialog.jsx';
import { Button, Card, CardHeader, StatCard, StatusBadge, EmptyState, LoadingState, Avatar, IconButton, PageHeader } from '@/components/ui';
import { Activity, AlertCircle, ArrowRight, Bot, Layers, Plus, Play, RefreshCw, Server, Square, Wifi } from 'lucide-react';
import { getBotStatus, isBotOnline } from '@/utils/botStatus';
import { PATHS } from '@/app/paths';

const BULK_ACTION_BATCH_SIZE = 5;

export default function DashboardPage() {
  const [dashboard, setDashboard] = useState(null);
  const [bots, setBots] = useState([]);
  const [groups, setGroups] = useState([]);
  const [servers, setServers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [bulkAction, setBulkAction] = useState(null);
  const bulkActionRef = useRef(null);
  const { addToast } = useToast();
  const { user } = useAuth();
  const { confirm, dialog } = useConfirm();
  const navigate = useNavigate();

  const loadDashboard = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setRefreshing(true);
    try {
      const [dashData, botsData, groupsData, serversData] = await Promise.all([
        api.dashboard.get(),
        api.bots.list(),
        api.groups.list(),
        api.servers.list(),
      ]);
      setDashboard(dashData);
      setBots(botsData);
      setGroups(groupsData);
      setServers(serversData);
      setLoadError('');
    } catch (error) {
      const message = error?.message || 'Check the server connection and try again.';
      setLoadError(message);
      if (!silent) addToast({ type: 'error', title: 'Could not load dashboard', message });
    } finally {
      setLoading(false);
      if (!silent) setRefreshing(false);
    }
  }, [addToast]);

  useEffect(() => { void loadDashboard(); }, [loadDashboard]);

  const rt = useRealtime(bots.map((bot) => bot.id), groups.map((group) => group.id));
  useEffect(() => {
    if (!rt?.on) return undefined;
    const refreshQuietly = () => { void loadDashboard({ silent: true }); };
    const unsubs = [
      rt.on('bot:status', refreshQuietly),
      rt.on('bot:status_update', refreshQuietly),
      rt.on('group:task_created', refreshQuietly),
    ];
    return () => unsubs.forEach((unsubscribe) => unsubscribe());
  }, [rt, loadDashboard]);

  const onlineBots = bots.filter((bot) => isBotOnline(getBotStatus(bot)));
  const offlineBots = bots.filter((bot) => !isBotOnline(getBotStatus(bot)));

  const runBulkAction = async (type, targetBots) => {
    if (!targetBots.length || bulkActionRef.current) return;
    bulkActionRef.current = type;

    let completed = 0;
    const failures = [];
    setBulkAction({ type, completed, total: targetBots.length });

    try {
      for (let index = 0; index < targetBots.length; index += BULK_ACTION_BATCH_SIZE) {
        const batch = targetBots.slice(index, index + BULK_ACTION_BATCH_SIZE);
        const results = await Promise.allSettled(batch.map((bot) => (
          type === 'start' ? api.bots.start(bot.id) : api.bots.stop(bot.id)
        )));

        results.forEach((result, resultIndex) => {
          if (result.status === 'rejected') failures.push(batch[resultIndex]);
        });
        completed += batch.length;
        setBulkAction({ type, completed, total: targetBots.length });
      }

      await loadDashboard({ silent: true });
      const requested = targetBots.length - failures.length;
      const actionLabel = type === 'start' ? 'Start' : 'Stop';
      if (failures.length === 0) {
        addToast({
          type: 'success',
          title: `${actionLabel} request sent to ${requested} ${requested === 1 ? 'bot' : 'bots'}`,
          message: 'Connection state will update as each bot responds.',
        });
      } else if (requested === 0) {
        addToast({ type: 'error', title: `Could not ${type} any bots`, message: `${failures.length} requests failed.` });
      } else {
        addToast({ type: 'warning', title: `${actionLabel} request sent to ${requested} of ${targetBots.length} bots`, message: `${failures.length} requests failed.` });
      }
    } finally {
      bulkActionRef.current = null;
      setBulkAction(null);
    }
  };

  const handleStopAll = async () => {
    if (onlineBots.length === 0 || bulkAction) return;
    const approved = await confirm({
      title: 'Stop all online bots?',
      message: `This will disconnect ${onlineBots.length} ${onlineBots.length === 1 ? 'bot' : 'bots'} currently online. You can start them again at any time.`,
      confirmLabel: 'Stop bots',
    });
    if (approved) await runBulkAction('stop', onlineBots);
  };

  if (loading) return <LoadingState text="Loading your workspace…" />;

  if (loadError && !dashboard) {
    return (
      <Card className="mx-auto flex min-h-[55vh] max-w-xl flex-col items-center justify-center p-6 text-center sm:p-10">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-mdb-warning-light text-mdb-warning">
          <AlertCircle size={26} aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-xl font-bold tracking-tight text-mdb-text">Your dashboard couldn’t load</h1>
        <p className="mt-2 max-w-sm text-sm text-mdb-text-muted">{loadError}</p>
        <Button className="mt-5" icon={RefreshCw} loading={refreshing} onClick={() => loadDashboard()}>
          Try again
        </Button>
      </Card>
    );
  }

  return (
    <>
      {dialog}
      <div className="space-y-6 sm:space-y-7">
        <PageHeader
          title="Dashboard"
          description="Your bot fleet and workspace at a glance"
          icon={Activity}
          actions={(
            <>
              <IconButton icon={RefreshCw} loading={refreshing} onClick={() => loadDashboard()} tooltip="Refresh dashboard" aria-label="Refresh dashboard" data-analytics-action="dashboard.refresh" className="bg-mdb-surface" />
              <Button onClick={() => navigate(`${PATHS.bots}?add=true`)} data-analytics-action="dashboard.add_bot" icon={Plus} className="hidden sm:inline-flex">Add bot</Button>
              <Button onClick={() => navigate(`${PATHS.bots}?add=true`)} data-analytics-action="dashboard.add_bot" icon={Plus} aria-label="Add bot" className="sm:hidden" />
            </>
          )}
        />

        {loadError && (
          <div role="status" className="flex flex-col gap-3 rounded-xl border border-mdb-warning/25 bg-mdb-warning-light px-4 py-3 text-sm text-mdb-warning sm:flex-row sm:items-center sm:justify-between">
            <span>Some dashboard data may be out of date. {loadError}</span>
            <Button variant="secondary" size="sm" loading={refreshing} onClick={() => loadDashboard()}>Retry</Button>
          </div>
        )}

        <Card padding="none" className="overflow-hidden">
          <div className="flex flex-col gap-5 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-8 sm:p-5">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-mdb-primary-light text-mdb-primary">
                <Wifi size={19} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-medium text-mdb-text-muted">Fleet status</p>
                <p className="mt-0.5 text-xl font-semibold leading-tight tracking-tight text-mdb-text">
                  {onlineBots.length}<span className="ml-1.5 text-sm font-medium text-mdb-text-secondary">of {bots.length} bots online</span>
                </p>
                <p className="mt-0.5 text-xs text-mdb-text-muted">
                  {bots.length ? `${offlineBots.length} ${offlineBots.length === 1 ? 'bot is' : 'bots are'} offline` : 'Add your first bot to get started.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 sm:shrink-0">
              <Button
                variant="primary"
                icon={Play}
                onClick={() => runBulkAction('start', offlineBots)}
                data-analytics-action="dashboard.start_all"
                disabled={offlineBots.length === 0 || !!bulkAction}
                loading={bulkAction?.type === 'start'}
              >
                {bulkAction?.type === 'start'
                  ? `Starting ${bulkAction.completed}/${bulkAction.total}…`
                  : `Start${offlineBots.length ? ` (${offlineBots.length})` : ''}`}
              </Button>
              <Button
                variant="secondary"
                icon={Square}
                onClick={handleStopAll}
                data-analytics-action="dashboard.stop_all"
                disabled={onlineBots.length === 0 || !!bulkAction}
                loading={bulkAction?.type === 'stop'}
              >
                {bulkAction?.type === 'stop'
                  ? `Stopping ${bulkAction.completed}/${bulkAction.total}…`
                  : 'Stop all'}
              </Button>
            </div>
          </div>
          <div className="h-1.5 bg-mdb-surface-high" role="progressbar" aria-label="Bots online" aria-valuemin={0} aria-valuemax={bots.length || 1} aria-valuenow={onlineBots.length}>
            <div className="h-full bg-mdb-primary transition-[width]" style={{ width: `${bots.length ? (onlineBots.length / bots.length) * 100 : 0}%` }} />
          </div>
        </Card>

        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          <StatCard label="Active tasks" value={dashboard?.tasks?.active || 0} icon={Activity} color="warning" />
          <StatCard label="Bot groups" value={groups.length} icon={Layers} />
          <StatCard label="Servers" value={servers.length} icon={Server} className="col-span-2 sm:col-span-1" />
        </div>

        {user?.role === 'admin' && <ActionInsightsCard />}

        <Card padding="none" className="overflow-hidden">
          <CardHeader
            title="Your bots"
            subtitle={bots.length ? `${onlineBots.length} online · ${offlineBots.length} offline` : 'Get started with your first bot'}
            action={<Button variant="ghost" size="sm" as={Link} to={PATHS.bots} data-analytics-action="dashboard.view_bots" icon={ArrowRight}>All bots</Button>}
          />
          {bots.length === 0 ? (
            <EmptyState
              icon={Bot}
              title="No bots yet"
              description="Add a bot to connect your Minecraft server."
              action={<Button as={Link} to={`${PATHS.bots}?add=true`} icon={Plus}>Add your first bot</Button>}
            />
          ) : (
            <div className="divide-y divide-mdb-border">
              {bots.slice(0, 5).map((bot) => {
                const status = getBotStatus(bot);
                return (
                  <button
                    type="button"
                    key={bot.id}
                    aria-label={`Open ${bot.name} details, status ${status}`}
                    data-analytics-action="dashboard.open_bot"
                    className="flex min-h-[68px] w-full items-center gap-3 px-4 text-left transition-colors hover:bg-mdb-surface-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mdb-primary sm:px-5"
                    onClick={() => navigate(PATHS.botDetails(bot.id))}
                  >
                    <Avatar name={bot.name} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-mdb-text">{bot.name}</span>
                    <StatusBadge status={status} />
                  </button>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
