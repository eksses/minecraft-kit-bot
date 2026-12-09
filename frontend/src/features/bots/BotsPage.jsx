import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Bot, Play, Plus, RefreshCw, Search, Square } from 'lucide-react';
import { useToast } from '@/components/ToastContainer';
import { Avatar, Button, Card, Drawer, EmptyState, IconButton, Input, LoadingState, SearchInput, Select, StatusBadge, PageHeader } from '@/components/ui';
import { api } from '@/services/apiClient';
import { getBotStatus, isBotOnline } from '@/utils/botStatus';
import { PATHS } from '@/app/paths';

const initialForm = {
  name: '',
  username: '',
  serverHost: '',
  serverPort: '25565',
  serverVersion: 'auto',
  authMode: 'ONLINE',
  authPassword: '',
};

const serverVersions = [
  '1.21.4', '1.21.3', '1.21.2', '1.21.1', '1.21', '1.20.6', '1.20.4',
  '1.20.2', '1.20.1', '1.20', '1.19.4', '1.19.3', '1.19.2', '1.18.2',
  '1.17.1', '1.16.5', '1.12.2',
];

export default function BotsPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const [bots, setBots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(() => new URLSearchParams(location.search).get('add') === 'true');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState(initialForm);
  const [submitting, setSubmitting] = useState(false);
  const [actionLoading, setActionLoading] = useState({});
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');

  const loadData = useCallback(async () => {
    setRefreshing(true);
    try {
      setBots(await api.bots.list());
      setLoadError('');
      return true;
    } catch (error) {
      const message = error?.message || 'Check the server connection and try again.';
      setLoadError(message);
      addToast({ type: 'error', title: 'Failed to load bots', message });
      return false;
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [addToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredBots = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return bots;
    return bots.filter((bot) => [bot.name, bot.username].some((value) => String(value ?? '').toLowerCase().includes(query)));
  }, [bots, search]);

  const onlineCount = bots.filter((bot) => isBotOnline(getBotStatus(bot))).length;

  const handleAddBot = async (event) => {
    event.preventDefault();
    const serverPort = Number(form.serverPort);
    if (!form.name.trim() || !form.username.trim() || !form.serverHost.trim()) {
      addToast({ type: 'error', title: 'Complete the required bot and server details' });
      return;
    }
    if (!Number.isInteger(serverPort) || serverPort < 1 || serverPort > 65535) {
      addToast({ type: 'error', title: 'Enter a valid server port from 1 to 65535' });
      return;
    }
    setSubmitting(true);
    try {
      await api.bots.create({
        ...form,
        name: form.name.trim(),
        username: form.username.trim(),
        serverHost: form.serverHost.trim(),
        serverPort,
      });
      setShowAdd(false);
      setForm(initialForm);
      await loadData();
      addToast({ type: 'success', title: 'Bot added' });
    } catch (error) {
      addToast({ type: 'error', title: 'Failed to add bot', message: error.message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleBotAction = async (id, action) => {
    setActionLoading((previous) => ({ ...previous, [id]: action }));
    try {
      if (action === 'start') await api.bots.start(id);
      else await api.bots.stop(id);
      await loadData();
      addToast({ type: 'success', title: `${action === 'start' ? 'Start' : 'Stop'} request sent` });
    } catch (error) {
      addToast({ type: 'error', title: `Failed to ${action} bot`, message: error.message });
    } finally {
      setActionLoading((previous) => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
    }
  };

  const pageClass = 'mx-auto w-full max-w-7xl space-y-5';

  if (loading) {
    return (
      <div className={pageClass}>
        <PageHeader title="Bots" icon={Bot} />
        <LoadingState text="Loading bots…" className="py-12" />
      </div>
    );
  }

  return (
    <div className={pageClass}>
      <PageHeader
        title="Bots"
        description="Manage your server connections"
        icon={Bot}
        actions={<><IconButton icon={RefreshCw} loading={refreshing} onClick={() => loadData()} tooltip="Refresh bots" aria-label="Refresh bots" /><Button icon={Plus} onClick={() => setShowAdd(true)} data-analytics-action="bots.add_bot">Add bot</Button></>}
      />

      {loadError && bots.length > 0 && (
        <div role="status" className="flex flex-col gap-3 rounded-xl border border-mdb-warning/25 bg-mdb-warning-light px-4 py-3 text-sm text-mdb-warning sm:flex-row sm:items-center sm:justify-between">
          <span>Bot data may be out of date. {loadError}</span>
          <Button variant="secondary" size="sm" loading={refreshing} onClick={() => loadData()}>Retry</Button>
        </div>
      )}

      {bots.length > 0 && (
        <div className="flex flex-col gap-3 rounded-xl border border-mdb-border bg-mdb-surface p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1">
            <span className="text-sm font-semibold text-mdb-text">{bots.length} {bots.length === 1 ? 'bot' : 'bots'}</span>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-mdb-success">
              <span className="h-2 w-2 rounded-full bg-mdb-success" aria-hidden="true" />{onlineCount} online
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-mdb-text-muted">
              <span className="h-2 w-2 rounded-full bg-mdb-text-muted/50" aria-hidden="true" />{bots.length - onlineCount} offline
            </span>
          </div>
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search bots…"
            className="w-full sm:max-w-sm"
          />
        </div>
      )}

      <Drawer isOpen={showAdd} onClose={() => setShowAdd(false)} title="Add bot">
        <form onSubmit={handleAddBot} className="space-y-4">
          <Input label="Bot name" required placeholder="Delivery Bot 1" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          <Input label="Minecraft username" required placeholder="bot_username" value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} />

          <div className="border-t border-mdb-border pt-3">
            <p className="text-xs font-medium text-mdb-text-secondary">Server connection</p>
          </div>
          <Input label="Server host" required placeholder="play.example.com" value={form.serverHost} onChange={(event) => setForm({ ...form, serverHost: event.target.value })} />
          <div className="grid grid-cols-2 gap-4">
            <Input label="Port" type="number" min="1" max="65535" step="1" required placeholder="25565" value={form.serverPort} onChange={(event) => setForm({ ...form, serverPort: event.target.value })} />
            <Select
              label="Version"
              value={form.serverVersion}
              onChange={(event) => setForm({ ...form, serverVersion: event.target.value })}
              options={[
                { value: 'auto', label: 'Auto detect' },
                ...serverVersions.map((version) => ({ value: version, label: version })),
              ]}
            />
          </div>

          <div className="border-t border-mdb-border pt-3">
            <p className="text-xs font-medium text-mdb-text-secondary">Authentication</p>
          </div>
          <Select
            label="Sign-in mode"
            value={form.authMode}
            onChange={(event) => setForm({ ...form, authMode: event.target.value })}
            options={[
              { value: 'ONLINE', label: 'Online (Microsoft account)' },
              { value: 'OFFLINE', label: 'Offline (server login)' },
            ]}
          />
          {form.authMode === 'OFFLINE' && (
            <Input
              label="Login password"
              type="password"
              placeholder="Server login password"
              helperText="The bot will run /login with this password after joining."
              value={form.authPassword}
              onChange={(event) => setForm({ ...form, authPassword: event.target.value })}
            />
          )}

          <div className="flex gap-3 border-t border-mdb-border pt-4">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => setShowAdd(false)}>Cancel</Button>
            <Button type="submit" className="flex-1" loading={submitting} data-analytics-action="bots.create">Add bot</Button>
          </div>
        </form>
      </Drawer>

      {loadError && bots.length === 0 ? (
        <Card className="p-6 text-center sm:p-8">
          <div role="alert" className="flex flex-col items-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-mdb-warning-light text-mdb-warning">
            <AlertCircle size={22} aria-hidden="true" />
          </span>
            <h2 className="mt-4 text-lg font-bold text-mdb-text">Bots couldn’t load</h2>
            <p className="mt-1 max-w-sm text-sm text-mdb-text-muted">{loadError}</p>
            <Button className="mt-4" icon={RefreshCw} loading={refreshing} onClick={() => loadData()}>Try again</Button>
          </div>
        </Card>
      ) : bots.length === 0 ? (
        <EmptyState
          icon={Bot}
          title="No bots yet"
          description="Add a bot to connect your Minecraft server."
          action={<Button icon={Plus} onClick={() => setShowAdd(true)} data-analytics-action="bots.add_bot">Add bot</Button>}
        />
      ) : filteredBots.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching bots"
          description={`No bots match “${search}”.`}
          action={<Button variant="secondary" onClick={() => setSearch('')}>Clear search</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredBots.map((bot) => {
            const status = getBotStatus(bot);
            const isOnline = isBotOnline(status);
            const isBusy = Boolean(actionLoading[bot.id]);
            return (
              <Card key={bot.id} padding="sm" className="space-y-4 transition-colors hover:border-mdb-border-hover">
                <div className="flex items-center gap-3">
                  <Avatar name={bot.name} className="bg-mdb-primary-light font-semibold text-mdb-primary ring-4 ring-mdb-surface" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-mdb-text">{bot.name}</div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-mdb-text-muted">{bot.username}</div>
                  </div>
                  <StatusBadge status={status} />
                </div>

                <div className="flex items-center justify-between border-t border-mdb-border pt-3">
                  <Button variant="secondary" size="sm" onClick={() => navigate(PATHS.botDetails(bot.id))} data-analytics-action="bots.open_details">Details</Button>
                  <Button
                    variant={isOnline ? 'danger' : 'primary'}
                    size="sm"
                    icon={isOnline ? Square : Play}
                    loading={isBusy}
                    disabled={isBusy}
                    onClick={() => handleBotAction(bot.id, isOnline ? 'stop' : 'start')}
                    data-analytics-action={isOnline ? 'bots.stop_bot' : 'bots.start_bot'}
                  >
                    {isBusy ? `${actionLoading[bot.id] === 'start' ? 'Starting' : 'Stopping'}…` : isOnline ? 'Stop' : 'Start'}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
