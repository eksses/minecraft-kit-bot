import { useState, useEffect } from 'react';
import { api } from '@/services/apiClient';
import { useToast } from '@/components/ToastContainer';
import { useConfirm } from '@/components/ui/ConfirmDialog.jsx';
import { AlertCircle, Plus, Globe, RefreshCw, Trash2 } from 'lucide-react';
import {
  Card, Button, IconButton, Input, Select, Drawer, EmptyState, LoadingState, StatusBadge, PageHeader
} from '@/components/ui';

const AUTH_OPTIONS = [
  { value: 'offline', label: 'Offline' },
  { value: 'microsoft', label: 'Microsoft' },
];

const VERSION_OPTIONS = [
  { value: '1.17', label: '1.17' },
  { value: '1.18', label: '1.18' },
  { value: '1.19', label: '1.19' },
  { value: '1.20', label: '1.20' },
  { value: '1.21', label: '1.21' },
];

export default function ServersPage() {
  const [servers, setServers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState({ name: '', host: '', port: '25565', version: '1.17', authType: 'offline' });
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const { addToast } = useToast();
  const { confirm, dialog } = useConfirm();

  useEffect(() => { loadServers(); }, []);

  const loadServers = async () => {
    setRefreshing(true);
    try {
      setServers(await api.servers.list());
      setLoadError('');
    } catch (error) {
      const message = error?.message || 'Check the server connection and try again.';
      setLoadError(message);
      addToast({ type: 'error', title: 'Failed to load servers', message });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    const port = Number(form.port);
    if (!form.name.trim() || !form.host.trim()) {
      addToast({ type: 'error', title: 'Enter a server name and host' });
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      addToast({ type: 'error', title: 'Enter a valid port from 1 to 65535' });
      return;
    }

    setSubmitting(true);
    try {
      await api.servers.create({ ...form, name: form.name.trim(), host: form.host.trim(), port });
      setDrawerOpen(false);
      setForm({ name: '', host: '', port: '25565', version: '1.17', authType: 'offline' });
      await loadServers();
      addToast({ type: 'success', title: 'Server created' });
    } catch (err) {
      addToast({ type: 'error', title: 'Failed to create server', message: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (server) => {
    const approved = await confirm({
      title: 'Delete server?',
      message: `Remove “${server.name}” (${server.host}:${server.port}) from your saved servers?`,
      confirmLabel: 'Delete server',
    });
    if (!approved) return;

    setDeleting(server.id);
    try {
      await api.servers.delete(server.id);
      await loadServers();
      addToast({ type: 'success', title: 'Server deleted' });
    } catch (err) {
      addToast({ type: 'error', title: 'Failed to delete server', message: err.message });
    } finally {
      setDeleting(null);
    }
  };

  if (loading) return <LoadingState text="Loading servers..." />;

  return (
    <>
      {dialog}
      <div className="space-y-5">
      <PageHeader
        title="Servers"
        description={`${servers.length} saved`}
        icon={Globe}
        actions={<><IconButton icon={RefreshCw} loading={refreshing} onClick={() => loadServers()} tooltip="Refresh servers" aria-label="Refresh servers" /><Button icon={Plus} onClick={() => setDrawerOpen(true)}>Add server</Button></>}
      />

      {loadError && servers.length > 0 && (
        <div role="status" className="flex flex-col gap-3 rounded-xl border border-mdb-warning/25 bg-mdb-warning-light px-4 py-3 text-sm text-mdb-warning sm:flex-row sm:items-center sm:justify-between">
          <span>Showing saved servers; data may be out of date. {loadError}</span>
          <Button variant="secondary" size="sm" loading={refreshing} onClick={() => loadServers()}>Retry</Button>
        </div>
      )}

      <Drawer isOpen={drawerOpen} onClose={() => setDrawerOpen(false)} title="Add Server">
        <form onSubmit={handleAdd} className="space-y-4">
          <Input
            label="Server Name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
            placeholder="My Server"
          />
          <Input
            label="Host / IP"
            value={form.host}
            onChange={(e) => setForm({ ...form, host: e.target.value })}
            required
            placeholder="mc.example.com"
          />
          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Port"
              type="number"
              min="1"
              max="65535"
              step="1"
              value={form.port}
              onChange={(e) => setForm({ ...form, port: e.target.value })}
              required
            />
            <Select
              label="Version"
              options={VERSION_OPTIONS}
              value={form.version}
              onChange={(e) => setForm({ ...form, version: e.target.value })}
            />
          </div>
          <Select
            label="Auth Type"
            options={AUTH_OPTIONS}
            value={form.authType}
            onChange={(e) => setForm({ ...form, authType: e.target.value })}
          />
          <div className="flex gap-4 pt-4 border-t border-mdb-border">
            <Button variant="secondary" type="button" className="flex-1" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting} className="flex-1">
              Add Server
            </Button>
          </div>
        </form>
      </Drawer>

      {loadError && servers.length === 0 ? (
        <Card className="p-6 text-center sm:p-8">
          <div role="alert" className="flex flex-col items-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-mdb-warning-light text-mdb-warning">
              <AlertCircle size={22} aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-lg font-bold text-mdb-text">Servers couldn’t load</h2>
            <p className="mt-1 max-w-sm text-sm text-mdb-text-muted">{loadError}</p>
            <Button className="mt-4" icon={RefreshCw} loading={refreshing} onClick={() => loadServers()}>Try again</Button>
          </div>
        </Card>
      ) : servers.length === 0 ? (
        <EmptyState
          icon={Globe}
          title="No servers yet"
          description="Save a Minecraft server to make it easier to reuse connection settings."
          action={<Button icon={Plus} onClick={() => setDrawerOpen(true)}>Add your first server</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {servers.map((server) => (
            <Card key={server.id}>
              <div className="mb-4 flex min-w-0 items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-mdb-border bg-mdb-surface-high text-mdb-text-secondary">
                    <Globe size={18} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-mdb-text" title={server.name}>{server.name}</div>
                    <div className="break-all font-mono text-xs text-mdb-text-muted">{server.host}:{server.port}</div>
                  </div>
                </div>
                {server.status && <StatusBadge status={server.status} className="shrink-0" />}
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-mdb-border">
                <div className="text-xs text-mdb-text-muted">
                  v{server.version} · {server.authType}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Trash2 size={12} />}
                  className="text-mdb-text-muted hover:text-mdb-error hover:border-mdb-error/30"
                  loading={deleting === server.id}
                  disabled={Boolean(deleting)}
                  onClick={() => handleDelete(server)}
                >
                  Delete
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      </div>
    </>
  );
}
