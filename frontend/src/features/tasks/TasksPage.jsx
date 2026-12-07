import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '@/services/apiClient';
import { useToast } from '@/components/ToastContainer';
import { ListTodo, XCircle, RefreshCw, MapPin, Package, Bot } from 'lucide-react';
import {
  Card, Button, Tabs, EmptyState, LoadingState, StatusBadge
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

export default function TasksPage() {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('ALL');
  const [searchParams] = useSearchParams();
  const selectedGroupId = searchParams.get('group') || searchParams.get('swarm');
  const { addToast } = useToast();
  const { confirm, dialog } = useConfirm();

  useEffect(() => { loadTasks(); }, []);
  useEffect(() => {
    const interval = setInterval(loadTasks, 10000);
    return () => clearInterval(interval);
  }, []);

  const loadTasks = async () => {
    try { setTasks(await api.tasks.list()); }
    catch (err) { addToast({ type: 'error', title: 'Failed to load tasks' }); }
    finally { setLoading(false); }
  };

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

  const filteredTasks = tasks.filter((task) =>
    (filter === 'ALL' || task.status === filter)
    && (!selectedGroupId || getTaskGroupId(task) === selectedGroupId),
  );

  const tabsWithCounts = TAB_ITEMS.map(tab => ({
    ...tab,
    label: tab.id === 'ALL'
      ? `All (${tasks.length})`
      : `${tab.label.replace('_', ' ')} (${tasks.filter(t => t.status === tab.id).length})`
  }));

  if (loading) return <LoadingState text="Loading tasks..." />;

  return (
    <>
      {dialog}
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-mdb-text tracking-tight">{selectedGroupId ? 'Group tasks' : 'Task queue'}</h1>
          <p className="text-sm text-mdb-text-muted mt-0.5">Monitor and manage delivery tasks</p>
        </div>
        <Button variant="secondary" icon={RefreshCw} onClick={loadTasks} aria-label="Refresh tasks" />
      </div>

      <Tabs items={tabsWithCounts} value={filter} onChange={setFilter} variant="pills" className="mb-6" />

      {filteredTasks.length === 0 ? (
        <EmptyState
          icon={ListTodo}
          title="No tasks"
          description="No tasks match the current filter"
        />
      ) : (
        <div className="space-y-2">
          {filteredTasks.map((task) => (
            <Card key={task.id}>
              <div className="flex justify-between items-start mb-4">
                <div>
                  <div className="flex items-center gap-2 font-medium text-sm text-mdb-text"><Package size={15} className="text-mdb-primary" />{task.itemName || 'Delivery task'} <span className="text-mdb-text-muted font-normal">× {task.itemCount || 1}</span></div>
                  <div className="text-xs text-mdb-text-muted mt-0.5">{new Date(task.createdAt).toLocaleString()}</div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={task.status} />
                  {task.status === 'PENDING' && (
                    <Button variant="danger" size="sm" icon={<XCircle size={12} />} onClick={() => handleCancel(task.id)}>
                      Cancel
                    </Button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                {task.assignedBotId && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1 text-mdb-text-muted"><Bot size={12} /> Bot</span>
                    <span className="text-mdb-text-secondary font-mono truncate max-w-[65%] text-right">{task.assignedBotId.slice(0, 8)}</span>
                  </div>
                )}
                {getTaskGroupId(task) && (
                  <div className="flex justify-between">
                    <span className="text-mdb-text-muted">Bot group</span>
                    <span className="text-mdb-text-secondary font-mono">{getTaskGroupId(task)}</span>
                  </div>
                )}
                {task.sourceChestName && (
                  <div className="col-span-2 flex justify-between gap-2">
                    <span className="text-mdb-text-muted">Storage location</span>
                    <span className="text-mdb-text-secondary truncate text-right">{task.sourceChestName}</span>
                  </div>
                )}
                <div className="col-span-2 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1 text-mdb-text-muted"><MapPin size={12} /> Target</span>
                  <span className="font-mono text-mdb-text-secondary">{task.targetX}, {task.targetY}, {task.targetZ}{task.targetPlayer ? ` · ${task.targetPlayer}` : ''}</span>
                </div>
                {task.errorMessage && (
                  <div className="col-span-2 flex justify-between">
                    <span className="text-mdb-text-muted">Error</span>
                    <span className="text-mdb-error truncate max-w-[60%] text-right">{task.errorMessage}</span>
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
