import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '@/services/apiClient';
import { useToast } from '@/components/ToastContainer';
import { ListTodo, XCircle, RefreshCw, MapPin, Package, Bot } from 'lucide-react';
import {
  Card, Button, Tabs, EmptyState, LoadingState, StatusBadge, PageHeader, IconButton
} from '@/components/ui';
import { useConfirm } from '@/components/ui/ConfirmDialog.jsx';

const TAB_ITEMS = [
  { id: 'ALL', label: 'All' },
  { id: 'PENDING', label: 'Pending' },
  { id: 'LOCKED', label: 'Locked' },
  { id: 'IN_PROGRESS', label: 'In Progress' },
  { id: 'COMPLETED', label: 'Completed' },
  { id: 'FAILED', label: 'Failed' },
];

const getTaskGroupId = (task) => task.groupId ?? task.swarmId ?? null;
const formatCreatedAt = (value) => {
  if (!value) return 'Date unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString();
};

export default function TasksPage() {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [searchParams] = useSearchParams();
  const selectedGroupId = searchParams.get('group') || searchParams.get('swarm');
  const { addToast } = useToast();
  const { confirm, dialog } = useConfirm();
  const loadRequestRef = useRef(0);

  const loadTasks = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++loadRequestRef.current;
    if (!silent) setRefreshing(true);
    try {
      const result = await api.tasks.list();
      if (requestId !== loadRequestRef.current) return false;
      setTasks(Array.isArray(result) ? result : []);
      setLoadError('');
      return true;
    } catch (error) {
      if (requestId !== loadRequestRef.current) return false;
      const message = error?.message || 'Check the server connection and try again.';
      setLoadError(message);
      if (!silent) addToast({ type: 'error', title: 'Failed to load tasks', message });
      return false;
    } finally {
      if (requestId === loadRequestRef.current) {
        setLoading(false);
        if (!silent) setRefreshing(false);
      }
    }
  }, [addToast]);

  useEffect(() => {
    let active = true;
    let timerId;
    const poll = async (initial = false) => {
      await loadTasks({ silent: !initial });
      if (active) timerId = setTimeout(() => { void poll(false); }, 10000);
    };
    void poll(true);
    return () => {
      active = false;
      clearTimeout(timerId);
      loadRequestRef.current += 1;
    };
  }, [loadTasks]);

  const handleCancel = async (taskId) => {
    if (!(await confirm({ title: 'Cancel delivery?', message: 'The queued delivery will be stopped.', confirmLabel: 'Cancel delivery' }))) return;
    try {
      await api.tasks.cancel(taskId);
      loadTasks();
      addToast({ type: 'success', title: 'Task cancelled' });
    } catch (err) {
      addToast({ type: 'error', title: 'Failed to cancel task' });
    }
  };

  const scopedTasks = selectedGroupId
    ? tasks.filter((task) => getTaskGroupId(task) === selectedGroupId)
    : tasks;
  const filteredTasks = scopedTasks.filter((task) => filter === 'ALL' || task.status === filter);

  const tabsWithCounts = TAB_ITEMS.map((tab) => ({
    ...tab,
    label: tab.id === 'ALL'
      ? `All (${scopedTasks.length})`
      : `${tab.label} (${scopedTasks.filter((task) => task.status === tab.id).length})`,
  }));

  if (loading) return <LoadingState text="Loading tasks..." />;

  return (
    <>
      {dialog}
    <div>
      <PageHeader
        title={selectedGroupId ? 'Group tasks' : 'Tasks'}
        description={`${scopedTasks.length} delivery ${scopedTasks.length === 1 ? 'task' : 'tasks'}`}
        icon={ListTodo}
        actions={<IconButton icon={RefreshCw} loading={refreshing} onClick={() => loadTasks()} tooltip="Refresh tasks" aria-label="Refresh tasks" />}
        className="mb-5"
      />

      {loadError && (
        <div role="status" className="mb-4 flex flex-col gap-3 rounded-lg border border-mdb-warning/25 bg-mdb-warning-light px-4 py-3 text-sm text-mdb-warning sm:flex-row sm:items-center sm:justify-between">
          <span>Task data may be out of date. {loadError}</span>
          <Button variant="secondary" size="sm" loading={refreshing} onClick={() => loadTasks()}>Retry</Button>
        </div>
      )}

      <Tabs items={tabsWithCounts} value={filter} onChange={setFilter} variant="pills" ariaLabel="Filter delivery tasks" className="mb-6" />

      {filteredTasks.length === 0 ? (
        <EmptyState
          icon={ListTodo}
          title={scopedTasks.length === 0 ? 'No tasks yet' : 'No matching tasks'}
          description={scopedTasks.length === 0 ? 'Delivery tasks will appear here when they are queued.' : 'No tasks match this status filter.'}
        />
      ) : (
        <div className="space-y-2">
          {filteredTasks.map((task) => (
            <Card key={task.id}>
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-mdb-text"><Package size={15} className="shrink-0 text-mdb-primary" /><span className="min-w-0 break-words">{task.itemName || 'Delivery task'}</span><span className="shrink-0 text-mdb-text-muted font-normal">× {task.itemCount || 1}</span></div>
                  <div className="mt-0.5 text-xs text-mdb-text-muted">{formatCreatedAt(task.createdAt)}</div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
                  <StatusBadge status={task.status} />
                  {task.status === 'PENDING' && (
                    <Button variant="danger" size="sm" icon={<XCircle size={12} />} onClick={() => handleCancel(task.id)}>
                      Cancel
                    </Button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
                {task.assignedBotId && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1 text-mdb-text-muted"><Bot size={12} /> Bot</span>
                    <span className="text-mdb-text-secondary font-mono truncate max-w-[65%] text-right">{task.assignedBotId.slice(0, 8)}</span>
                  </div>
                )}
                {getTaskGroupId(task) && (
                  <div className="flex justify-between">
                    <span className="text-mdb-text-muted">Bot group</span>
                    <span className="max-w-[65%] truncate text-right font-mono text-mdb-text-secondary" title={getTaskGroupId(task)}>{getTaskGroupId(task)}</span>
                  </div>
                )}
                {task.sourceChestName && (
                  <div className="flex min-w-0 justify-between gap-2 sm:col-span-2">
                    <span className="text-mdb-text-muted">Storage location</span>
                    <span className="text-mdb-text-secondary truncate text-right">{task.sourceChestName}</span>
                  </div>
                )}
                <div className="flex min-w-0 items-start justify-between gap-3 sm:col-span-2">
                  <span className="flex shrink-0 items-center gap-1 text-mdb-text-muted"><MapPin size={12} aria-hidden="true" /> Target</span>
                  <span className="min-w-0 break-words text-right font-mono text-mdb-text-secondary">{task.targetX}, {task.targetY}, {task.targetZ}{task.targetPlayer ? ` · ${task.targetPlayer}` : ''}</span>
                </div>
                {task.errorMessage && (
                  <div className="flex min-w-0 justify-between gap-2 sm:col-span-2">
                    <span className="shrink-0 text-mdb-text-muted">Error</span>
                    <span className="min-w-0 break-words text-right text-mdb-error">{task.errorMessage}</span>
                  </div>
                )}
                {task.retryCount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-mdb-text-muted">Retries</span>
                    <span className="text-mdb-text-secondary">{task.retryCount}</span>
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
    </>
  );
}
