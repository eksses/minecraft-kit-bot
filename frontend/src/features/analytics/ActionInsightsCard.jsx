import { useEffect, useMemo, useState } from 'react';
import { Activity, MousePointer2, RefreshCw } from 'lucide-react';
import { api } from '@/services/apiClient';
import { Button, Card, CardHeader, Select } from '@/components/ui';

const GRID_SIZE = 20;
const PAGE_OPTIONS = [
  ['/dashboard', 'Dashboard'], ['/bots', 'Bots'], ['/bots/:id', 'Bot details'],
  ['/deliveries', 'Deliveries'], ['/storage', 'Storage'], ['/groups', 'Bot groups'],
  ['/servers', 'Servers'], ['/tasks', 'Tasks'], ['/plugin-store', 'Plugin store'],
  ['/plugins', 'Plugins'], ['/settings', 'Settings'],
].map(([value, label]) => ({ value, label }));

const ACTION_LABELS = {
  'theme.toggle': 'Theme toggle',
  'navigation.dashboard': 'Open dashboard',
  'navigation.bots': 'Open bots',
  'navigation.deliveries': 'Open deliveries',
  'navigation.storage': 'Open storage',
  'navigation.groups': 'Open bot groups',
  'navigation.servers': 'Open servers',
  'navigation.tasks': 'Open tasks',
  'navigation.plugin_store': 'Open plugin store',
  'navigation.plugins': 'Open plugins',
  'navigation.settings': 'Open settings',
  'navigation.more': 'Open more tools',
  'dashboard.refresh': 'Refresh dashboard',
  'dashboard.add_bot': 'Add bot from dashboard',
  'dashboard.start_all': 'Start all offline bots',
  'dashboard.stop_all': 'Stop all online bots',
  'dashboard.view_bots': 'View all bots',
  'dashboard.open_bot': 'Open bot details',
  'bots.add_bot': 'Add bot',
  'bots.create': 'Create bot',
  'bots.start_bot': 'Start bot',
  'bots.stop_bot': 'Stop bot',
  'bots.open_details': 'Open bot details',
  'deliveries.create': 'Start a delivery',
  'storage.scan': 'Scan storage',
  'storage.save': 'Save storage changes',
  'plugins.install': 'Install plugin',
  'groups.create': 'Create bot group',
  'groups.queue_delivery': 'Queue group delivery',
  'groups.start_all': 'Start all bots in group',
  'groups.stop_all': 'Stop all bots in group',
  'groups.open_bot': 'Open bot from group',
  'groups.send_broadcast': 'Send group broadcast',
  'settings.link_microsoft': 'Link Microsoft account',
  'settings.unlink_microsoft': 'Disconnect Microsoft account',
};

function formatAction(action) {
  return ACTION_LABELS[action] || String(action || 'Action').replace(/[._:-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function ActionInsightsCard() {
  const [days, setDays] = useState('30');
  const [page, setPage] = useState('/dashboard');
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.analytics.getSummary(days, page)
      .then((result) => { if (active) setSummary(result); })
      .catch((requestError) => { if (active) setError(requestError.message || 'Could not load interaction insights.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [days, page, refreshVersion]);

  const heatmap = useMemo(() => {
    const cells = new Map((summary?.heatmap || []).map(({ x, y, clicks }) => [`${x}:${y}`, clicks]));
    const max = Math.max(1, ...cells.values());
    return Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, index) => {
      const x = index % GRID_SIZE;
      const y = Math.floor(index / GRID_SIZE);
      const clicks = cells.get(`${x}:${y}`) || 0;
      return { x, y, clicks, opacity: clicks ? Math.max(0.18, clicks / max) : 0 };
    });
  }, [summary]);

  const topActions = summary?.topActions || [];
  const highestActionCount = Math.max(1, ...topActions.map(({ clicks }) => clicks));
  const pageLabel = PAGE_OPTIONS.find((option) => option.value === page)?.label || 'Dashboard';

  return (
    <Card padding="none" className="overflow-hidden">
      <CardHeader
        title="Usage insights"
        subtitle="Most-used controls and coarse click activity"
        action={(
          <div className="grid w-full grid-cols-2 gap-2 sm:w-auto sm:grid-cols-[minmax(8rem,1fr)_minmax(9rem,1fr)_auto]">
            <Select
              label="Time period"
              value={days}
              onChange={(event) => setDays(event.target.value)}
              options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]}
            />
            <Select
              label="Heatmap page"
              value={page}
              onChange={(event) => setPage(event.target.value)}
              options={PAGE_OPTIONS}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={RefreshCw}
              loading={loading}
              disabled={loading}
              onClick={() => setRefreshVersion((version) => version + 1)}
              className="col-span-2 sm:col-span-1 sm:self-end"
            >
              Refresh insights
            </Button>
          </div>
        )}
      />

      <div className="grid gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <section aria-labelledby="usage-actions-title">
          <div className="mb-3 flex items-center gap-2">
            <Activity size={16} className="text-mdb-primary" aria-hidden="true" />
            <h3 id="usage-actions-title" className="text-sm font-semibold text-mdb-text">Most clicked actions</h3>
            <span className="ml-auto text-xs text-mdb-text-muted">{summary?.total || 0} clicks</span>
          </div>
          {loading ? (
            <p className="py-8 text-center text-sm text-mdb-text-muted" role="status">Loading insights…</p>
          ) : error ? (
            <p className="rounded-lg bg-mdb-error-light p-3 text-sm text-mdb-error" role="alert">{error}</p>
          ) : topActions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-mdb-border p-5 text-center">
              <MousePointer2 size={19} className="mx-auto text-mdb-text-muted" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-mdb-text">No tracked clicks yet</p>
              <p className="mt-1 text-xs text-mdb-text-muted">Use a tracked navigation or primary action to start building this report.</p>
            </div>
          ) : (
            <ol className="space-y-3">
              {topActions.map(({ action, clicks }, index) => (
                <li key={action} className="grid grid-cols-[1.5rem_minmax(0,1fr)_3rem] items-center gap-2">
                  <span className="text-xs font-semibold tabular-nums text-mdb-text-muted">{index + 1}</span>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-mdb-text">{formatAction(action)}</div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-mdb-surface-high" aria-hidden="true">
                      <div className="h-full rounded-full bg-mdb-primary" style={{ width: `${Math.max(4, (clicks / highestActionCount) * 100)}%` }} />
                    </div>
                  </div>
                  <span className="text-right text-xs tabular-nums text-mdb-text-muted">{clicks}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section aria-labelledby="usage-heatmap-title">
          <div className="mb-3 flex items-center gap-2">
            <MousePointer2 size={16} className="text-mdb-primary" aria-hidden="true" />
            <h3 id="usage-heatmap-title" className="text-sm font-semibold text-mdb-text">Click heatmap</h3>
            <span className="ml-auto truncate text-xs text-mdb-text-muted">{pageLabel}</span>
          </div>
          <div className="rounded-xl border border-mdb-border bg-mdb-surface-low p-3 sm:p-4">
            {loading ? (
              <div className="flex aspect-[4/3] items-center justify-center text-sm text-mdb-text-muted" role="status">Loading heatmap…</div>
            ) : (
              <div
                role="img"
                aria-label={`Coarse click heatmap for ${pageLabel}; greater color intensity indicates more clicks.`}
                className="grid aspect-[4/3] gap-1"
                style={{ gridTemplateColumns: `repeat(${GRID_SIZE}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${GRID_SIZE}, minmax(0, 1fr))` }}
              >
                {heatmap.map(({ x, y, clicks, opacity }) => (
                  <span
                    key={`${x}:${y}`}
                    className="rounded-[3px] bg-mdb-surface-high"
                    title={`${clicks} click${clicks === 1 ? '' : 's'} in this area`}
                    style={clicks ? { backgroundColor: 'var(--color-mdb-primary)', opacity } : undefined}
                  />
                ))}
              </div>
            )}
            <div className="mt-2 flex items-center justify-between text-[10px] text-mdb-text-muted" aria-hidden="true">
              <span>Top row: viewport top</span><span>Bottom row: viewport bottom</span>
            </div>
          </div>
          <p className="mt-2 text-[10px] leading-4 text-mdb-text-muted">Aggregate only: action keys and 20×20 viewport cells. No button text, form values, or account identifiers are stored. Events older than {summary?.retentionDays || 90} days are excluded and cleaned during analytics ingestion.</p>
        </section>
      </div>
    </Card>
  );
}
