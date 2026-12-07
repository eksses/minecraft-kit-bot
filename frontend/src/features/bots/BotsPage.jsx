import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Bot, Play, Plus, RefreshCw, Search, Square } from 'lucide-react';
import { useToast } from '@/components/ToastContainer';
import { Avatar, Badge, Button, Card, Drawer, EmptyState, IconButton, Input, LoadingState, SearchInput, Select, StatusBadge } from '@/components/ui';
import { api } from '@/services/apiClient';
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

  const loadData = useCallback(async () => {
    try {
      setBots(await api.bots.list());
    } catch {
      addToast({ type: 'error', title: 'Failed to load bots' });
    } finally {
      setLoading(false);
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

  const onlineCount = bots.filter((bot) => !['OFFLINE', 'ERROR'].includes(bot.liveStatus?.status || bot.status)).length;

  const handleAddBot = async (event) => {
    event.preventDefault();
    try {
      await api.bots.create({ ...form, serverPort: parseInt(form.serverPort, 10) || 25565 });
      setShowAdd(false);
      setForm(initialForm);
      await loadData();
      addToast({ type: 'success', title: 'Bot added' });
    } catch {
      addToast({ type: 'error', title: 'Failed to add bot' });
    }
  };

  const handleStart = async (id) => {
    try {
      await api.bots.start(id);
      await loadData();
      addToast({ type: 'success', title: 'Bot started' });
    } catch {
      addToast({ type: 'error', title: 'Failed to start bot' });
    }
  };

  const handleStop = async (id) => {
    try {
      await api.bots.stop(id);
      await loadData();
      addToast({ type: 'success', title: 'Bot stopped' });
    } catch {
      addToast({ type: 'error', title: 'Failed to stop bot' });
    }
  };

  const pageClass = 'mx-auto w-full max-w-7xl space-y-5';

  if (loading) {
    return (
      <div className={pageClass}>
        <h1 className="text-xl font-semibold text-mdb-text">Bots</h1>
        <LoadingState text="Loading bots..." className="py-12" />
      </div>
    );
  }

  return (
    <div className={pageClass}>
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-mdb-text">Bots</h1>
        <div className="flex shrink-0 items-center gap-2">
          <IconButton icon={RefreshCw} size="sm" onClick={loadData} tooltip="Refresh bots" aria-label="Refresh bots" />
          <Button icon={Plus} onClick={() => setShowAdd(true)}>Add bot</Button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-sm text-mdb-text-secondary">
          {bots.length} bot{bots.length === 1 ? '' : 's'}
        </span>
        <Badge variant="success" dot>{onlineCount} online</Badge>
        {bots.length - onlineCount > 0 && <Badge dot>{bots.length - onlineCount} offline</Badge>}
      </div>

      {bots.length > 0 && (
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search by bot name or username"
          className="max-w-xl"
        />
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
            <Input label="Port" type="number" placeholder="25565" value={form.serverPort} onChange={(event) => setForm({ ...form, serverPort: event.target.value })} />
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
            <Button type="submit" className="flex-1">Add bot</Button>
          </div>
        </form>
      </Drawer>

      {bots.length === 0 ? (
        <EmptyState
          icon={Bot}
          title="No bots yet"
          description="Add a bot to connect your Minecraft server."
          action={<Button icon={Plus} onClick={() => setShowAdd(true)}>Add bot</Button>}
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
            const status = bot.liveStatus?.status || bot.status;
            const isOnline = !['OFFLINE', 'ERROR'].includes(status);
            return (
              <Card key={bot.id} padding="sm" className="space-y-3">
                <div className="flex items-center gap-3">
                  <Avatar name={bot.name} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-mdb-text">{bot.name}</div>
                    <div className="truncate font-mono text-xs text-mdb-text-muted">{bot.username}</div>
                  </div>
                  <StatusBadge status={status} />
                </div>

                <div className="flex items-center justify-between border-t border-mdb-border pt-3">
                  <Button variant="secondary" size="sm" onClick={() => navigate(PATHS.botDetails(bot.id))}>Details</Button>
                  <Button
                    variant={isOnline ? 'danger' : 'primary'}
                    size="sm"
                    icon={isOnline ? Square : Play}
                    onClick={() => (isOnline ? handleStop(bot.id) : handleStart(bot.id))}
                  >
                    {isOnline ? 'Stop' : 'Start'}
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
