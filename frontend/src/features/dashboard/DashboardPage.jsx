import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '@/services/apiClient';
import { useToast } from '@/components/ToastContainer';
import { useRealtime } from '@/hooks/useRealtime';
import { Button, Card, CardHeader, StatCard, StatusBadge, EmptyState, LoadingState, Avatar } from '@/components/ui';
import { RefreshCw, Play, Square, Bot, Activity, Layers, Server, Plus } from 'lucide-react';
import { getBotStatus, isBotOnline } from '@/utils/botStatus';
import { PATHS } from '@/app/paths';

export default function DashboardPage() {
  const [dashboard, setDashboard] = useState(null);
  const [bots, setBots] = useState([]);
  const [groups, setGroups] = useState([]);
  const [servers, setServers] = useState([]);
  const [loading, setLoading] = useState(true);
  const { addToast } = useToast();
  const navigate = useNavigate();

  const loadDashboard = useCallback(async () => {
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
    } catch {
      addToast({ type: 'error', title: 'Failed to load dashboard' });
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => { loadDashboard(); }, [loadDashboard]);

  const rt = useRealtime(bots.map(b => b.id), groups.map(group => group.id));

  useEffect(() => {
    if (!rt?.on) return;
    const unsubs = [
      rt.on('bot:status', () => loadDashboard()),
      rt.on('bot:status_update', () => loadDashboard()),
      rt.on('group:task_created', () => loadDashboard()),
    ];
    return () => unsubs.forEach(fn => fn());
  }, [rt, loadDashboard]);

  const handleStartAll = async () => {
    const offline = bots.filter(b => !isBotOnline(getBotStatus(b)));
    for (const bot of offline) {
      try { await api.bots.start(bot.id); } catch {}
    }
    addToast({ type: 'success', title: `Starting ${offline.length} bots` });
    setTimeout(loadDashboard, 2000);
  };

  const handleStopAll = async () => {
    const online = bots.filter(b => isBotOnline(getBotStatus(b)));
    for (const bot of online) {
      try { await api.bots.stop(bot.id); } catch {}
    }
    addToast({ type: 'success', title: `Stopping ${online.length} bots` });
    setTimeout(loadDashboard, 2000);
  };

  const onlineBots = bots.filter(b => isBotOnline(getBotStatus(b)));
  const offlineBots = bots.filter(b => !isBotOnline(getBotStatus(b)));

  if (loading) return <LoadingState text="Loading dashboard..." />;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-mdb-text">Overview</h1>
          <p className="text-sm text-mdb-text-muted mt-0.5">{bots.length} bots · {onlineBots.length} online</p>
        </div>
        <div className="flex items-center gap-4">
          <Button variant="ghost" icon={RefreshCw} onClick={loadDashboard} aria-label="Refresh" />
          <Button onClick={() => navigate(`${PATHS.bots}?add=true`)} icon={Plus}>Add Bot</Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Bots Online" value={`${onlineBots.length}/${bots.length}`} icon={Bot} />
        <StatCard label="Active Tasks" value={dashboard?.tasks?.active || 0} icon={Activity} color="warning" />
        <StatCard label="Bot groups" value={groups.length} icon={Layers} />
        <StatCard label="Servers" value={servers.length} icon={Server} />
      </div>

      <div className="flex gap-4">
        <Button variant="success" icon={Play} onClick={handleStartAll} disabled={offlineBots.length === 0}>
          Start All ({offlineBots.length})
        </Button>
        <Button variant="danger" icon={Square} onClick={handleStopAll} disabled={onlineBots.length === 0}>
          Stop All ({onlineBots.length})
        </Button>
      </div>

      <Card padding="none">
        <CardHeader
          title="Bots"
          action={<Button variant="ghost" size="sm" as={Link} to={PATHS.bots}>View All</Button>}
        />
        {bots.length === 0 ? (
          <EmptyState
            icon={Bot}
            title="No bots yet"
            description="Add your first bot to get started"
            action={<Button as={Link} to={PATHS.bots} icon={Plus}>Add bot</Button>}
          />
        ) : (
          <div className="divide-y divide-mdb-border">
            {bots.slice(0, 6).map(bot => {
              const status = bot.liveStatus?.status || bot.status;
              return (
                <button
                  type="button"
                  key={bot.id}
                  className="w-full text-left px-6 py-3.5 flex items-center gap-4 cursor-pointer hover:bg-mdb-surface-high transition-colors"
                  onClick={() => navigate(PATHS.botDetails(bot.id))}
                >
                  <Avatar name={bot.name} size="sm" />
                  <span className="flex-1 text-sm font-medium truncate">{bot.name}</span>
                  <StatusBadge status={status} />
                </button>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
