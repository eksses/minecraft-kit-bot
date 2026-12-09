import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Truck, Package, MapPin, Bot, RefreshCw, Search, AlertCircle } from 'lucide-react';
import { api } from '@/services/apiClient';
import { useToast } from '@/components/ToastContainer';
import DeliverModal from '@/components/DeliverModal';
import { Card, Button, IconButton, SearchInput, Select, EmptyState, LoadingState, Badge, PageHeader } from '@/components/ui';
import { PATHS } from '@/app/paths';

export default function DeliveriesPage() {
  const [bots, setBots] = useState([]);
  const [chests, setChests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [botFilter, setBotFilter] = useState('all');
  const [deliver, setDeliver] = useState(null);
  const { addToast } = useToast();

  const loadData = useCallback(async () => {
    setRefreshing(true);
    try {
      const [botData, chestData] = await Promise.all([api.bots.list(), api.storage.list()]);
      setBots(Array.isArray(botData) ? botData : []);
      setChests(Array.isArray(chestData) ? chestData : []);
      setLoadError('');
    } catch (error) {
      const message = error?.message || 'Check the server connection and try again.';
      setLoadError(message);
      addToast({ type: 'error', title: 'Could not load delivery storage', message });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [addToast]);

  useEffect(() => { void loadData(); }, [loadData]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return chests.filter((chest) => {
      const matchesSearch = !query
        || [chest.name, chest.itemName].some((value) => String(value ?? '').toLowerCase().includes(query));
      const matchesBot = botFilter === 'all' || chest.botId === botFilter;
      return matchesSearch && matchesBot;
    });
  }, [chests, search, botFilter]);

  const botName = (id) => bots.find((bot) => bot.id === id)?.name || id || 'Unassigned';

  if (loading) return <LoadingState text="Loading delivery storage…" />;

  if (loadError && chests.length === 0) {
    return (
      <Card className="mx-auto flex min-h-[50vh] max-w-xl flex-col items-center justify-center p-6 text-center sm:p-10">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-mdb-warning-light text-mdb-warning">
          <AlertCircle size={26} aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-xl font-bold tracking-tight text-mdb-text">Delivery storage couldn’t load</h1>
        <p className="mt-2 max-w-sm text-sm text-mdb-text-muted">{loadError}</p>
        <Button className="mt-5" icon={RefreshCw} loading={refreshing} onClick={() => loadData()}>Try again</Button>
      </Card>
    );
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title="Deliveries"
        description={`${filtered.length} of ${chests.length} storage locations`}
        icon={Truck}
        actions={<IconButton icon={RefreshCw} loading={refreshing} onClick={() => loadData()} tooltip="Refresh storage" aria-label="Refresh storage" />}
      />

      {loadError && (
        <div role="status" className="flex flex-col gap-3 rounded-xl border border-mdb-warning/25 bg-mdb-warning-light px-4 py-3 text-sm text-mdb-warning sm:flex-row sm:items-center sm:justify-between">
          <span>Showing saved results; some data may be out of date. {loadError}</span>
          <Button variant="secondary" size="sm" loading={refreshing} onClick={() => loadData()}>Retry</Button>
        </div>
      )}

      {chests.length > 0 && (
        <div className="grid grid-cols-1 gap-3 rounded-2xl border border-mdb-border bg-mdb-surface p-3 sm:grid-cols-[minmax(0,1fr)_220px] sm:gap-4 sm:p-4">
          <SearchInput
            value={search}
            onChange={setSearch}
            label="Search delivery storage"
            placeholder="Search kits or item names"
          />
          <Select
            label="Filter by bot"
            value={botFilter}
            onChange={(event) => setBotFilter(event.target.value)}
            options={[{ value: 'all', label: 'All bots' }, ...bots.map((bot) => ({ value: bot.id, label: bot.name }))]}
          />
        </div>
      )}

      {filtered.length === 0 ? (
        chests.length === 0 ? (
          <EmptyState
            icon={Package}
            title="No delivery storage yet"
            description="Scan a bot’s storage to find kits and items that can be delivered."
            action={<Button as={Link} to={PATHS.bots} icon={Bot}>View bots</Button>}
          />
        ) : (
          <EmptyState
            icon={Search}
            title="No matching storage"
            description="Try a different search or reset the bot filter."
            action={<Button variant="secondary" onClick={() => { setSearch(''); setBotFilter('all'); }}>Clear filters</Button>}
          />
        )
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((chest, index) => (
            <Card key={chest.id || `${chest.botId || 'shared'}-${index}`} padding="none" className="overflow-hidden transition-shadow hover:shadow-md">
              <div className="p-4 sm:p-5">
                <div className="mb-2 flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-mdb-primary-light text-mdb-primary">
                      <Package size={17} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-mdb-text">{chest.name || 'Unnamed chest'}</p>
                      <p className="truncate text-xs text-mdb-text-muted">{chest.itemName || 'Unknown item'}</p>
                    </div>
                  </div>
                  <Badge variant="default" className="shrink-0">×{chest.itemCount ?? 0}</Badge>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-mdb-border pt-3 text-xs text-mdb-text-muted">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <Bot size={13} className="shrink-0" aria-hidden="true" />
                    <span className="truncate">{botName(chest.botId)}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <MapPin size={13} aria-hidden="true" />
                    {chest.x}, {chest.y}, {chest.z}
                  </span>
                </div>
              </div>

              <div className="border-t border-mdb-border bg-mdb-surface-low p-3 sm:px-4">
                <Button
                  icon={Truck}
                  className="w-full"
                  onClick={() => setDeliver({ chestName: chest.name || chest.itemName, botId: chest.botId })}
                >
                  Deliver
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {deliver && (
        <DeliverModal
          isOpen={!!deliver}
          onClose={() => setDeliver(null)}
          chestName={deliver.chestName}
          botId={deliver.botId}
          onDeliverSuccess={() => { void loadData(); }}
        />
      )}
    </div>
  );
}
