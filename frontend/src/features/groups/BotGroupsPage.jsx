import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '@/services/apiClient';
import { useToast } from '@/components/ToastContainer';
import { useRealtime } from '@/hooks/useRealtime';
import { Button, Card, Input, StatusBadge, EmptyState, IconButton, Badge, Modal, Select, LoadingState, PageHeader } from '@/components/ui';
import { RefreshCw, Plus, Play, Square, Send, ChevronRight, ChevronLeft, ExternalLink, ArrowDown, Trash2, PackagePlus, Layers } from 'lucide-react';
import { useConfirm } from '@/components/ui/ConfirmDialog.jsx';
import { getBotStatus, isBotOnline } from '@/utils/botStatus';
import { PATHS } from '@/app/paths';

const getBotGroupId = (bot) => bot.groupId ?? bot.swarmId ?? null;
const getTaskGroupId = (task) => task.groupId ?? task.swarmId ?? null;

export default function BotGroupsPage() {
  const [groups, setGroups] = useState([]);
  const [selectedGroup, setSelectedGroup] = useState(null);
  const [bots, setBots] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [storageLocations, setStorageLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [showCreateTask, setShowCreateTask] = useState(false);
  const [broadcastCmd, setBroadcastCmd] = useState('');
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastSending, setBroadcastSending] = useState(false);
  const [bulkAction, setBulkAction] = useState(null);
  const [botActionLoading, setBotActionLoading] = useState({});
  const [form, setForm] = useState({ name: '', loadBalancing: 'nearest' });
  const [taskForm, setTaskForm] = useState({ storageId: '', targetPlayer: '', targetX: '', targetZ: '', itemCount: 1 });
  const { addToast } = useToast();
  const { confirm, dialog } = useConfirm();
  const navigate = useNavigate();

  useEffect(() => { loadData(); }, []);

  const groupIds = selectedGroup ? [selectedGroup.id] : [];
  const rt = useRealtime([], groupIds);

  useEffect(() => {
    if (!rt?.on || !selectedGroup) return;
    const unsubs = [
      rt.on('bot:status', () => loadGroupData()),
      rt.on('group:task_created', () => loadGroupData()),
      rt.on('group:task_locked', () => loadGroupData()),
      rt.on('group:task_started', () => loadGroupData()),
      rt.on('group:task_completed', () => loadGroupData()),
      rt.on('group:task_failed', () => loadGroupData()),
      rt.on('group:task_cancelled', () => loadGroupData()),
      rt.on('group:task_released', () => loadGroupData()),
    ];
    return () => unsubs.forEach(fn => fn());
  }, [rt, selectedGroup?.id]);

  const loadData = async () => {
    try {
      const [groupsData, botsData, tasksData, storageData] = await Promise.all([
        api.groups.list(), api.bots.list(), api.tasks.list(), api.storage.list(),
      ]);
      setGroups(groupsData);
      setBots(botsData);
      setTasks(tasksData);
      setStorageLocations(storageData);
    } catch (err) {
      addToast({ type: 'error', title: 'Failed to load data' });
    } finally {
      setLoading(false);
    }
  };

  const loadGroupData = async () => {
    if (!selectedGroup) return;
    try {
      const [groupBots, groupTasks] = await Promise.all([
        api.groups.listBots(selectedGroup.id),
        api.tasks.listForGroup(selectedGroup.id),
      ]);
      setBots((previous) => {
        const botsById = new Map(groupBots.map((bot) => [bot.id, bot]));
        const seen = new Set();
        const merged = previous.map((bot) => {
          const current = botsById.get(bot.id);
          if (current) {
            seen.add(bot.id);
            return { ...bot, ...current };
          }
          if (getBotGroupId(bot) === selectedGroup.id) return { ...bot, groupId: null, swarmId: null };
          return bot;
        });
        return [...merged, ...groupBots.filter((bot) => !seen.has(bot.id))];
      });
      setTasks(prev => {
        const ids = new Set(groupTasks.map(t => t.id));
        return [...prev.filter(t => !ids.has(t.id)), ...groupTasks];
      });
    } catch (err) {
      console.error('Failed to load bot group data:', err);
    }
  };

  const handleCreateGroup = async (e) => {
    e.preventDefault();
    try {
      await api.groups.create(form);
      setShowCreate(false);
      setForm({ name: '', loadBalancing: 'nearest' });
      loadData();
      addToast({ type: 'success', title: 'Bot group created' });
    } catch (err) {
      addToast({ type: 'error', title: 'Could not create bot group' });
    }
  };

  const handleDeleteGroup = async (id) => {
    if (!(await confirm({ title: 'Delete bot group?', message: 'This removes the group and its queued tasks.', confirmLabel: 'Delete group' }))) return;
    try {
      await api.groups.delete(id);
      setSelectedGroup(null);
      loadData();
      addToast({ type: 'success', title: 'Bot group deleted' });
    } catch (err) {
      addToast({ type: 'error', title: 'Could not delete bot group' });
    }
  };

  const handleAddBot = async (botId) => {
    try {
      await api.groups.addBot(selectedGroup.id, botId);
      loadGroupData();
      addToast({ type: 'success', title: 'Bot added to group' });
    } catch (err) {
      addToast({ type: 'error', title: 'Failed to add bot' });
    }
  };

  const handleRemoveBot = async (botId) => {
    try {
      await api.groups.removeBot(selectedGroup.id, botId);
      loadGroupData();
      addToast({ type: 'success', title: 'Bot removed from group' });
    } catch (err) {
      addToast({ type: 'error', title: 'Failed to remove bot' });
    }
  };

  const handleBotAction = async (botId, action) => {
    if (botActionLoading[botId]) return;
    setBotActionLoading((previous) => ({ ...previous, [botId]: action }));
    try {
      if (action === 'start') await api.bots.start(botId);
      else await api.bots.stop(botId);
      void loadGroupData();
      addToast({ type: 'success', title: `${action === 'start' ? 'Start' : 'Stop'} request sent` });
    } catch (error) {
      addToast({ type: 'error', title: `Failed to ${action} bot`, message: error?.message });
    } finally {
      setBotActionLoading((previous) => {
        const next = { ...previous };
        delete next[botId];
        return next;
      });
    }
  };

  const handleStartBot = (botId) => handleBotAction(botId, 'start');
  const handleStopBot = (botId) => handleBotAction(botId, 'stop');

  const runGroupBulkAction = async (action) => {
    if (!selectedGroup || bulkAction) return;
    const targets = getGroupBots(selectedGroup.id).filter((bot) => (
      action === 'start' ? !isBotOnline(getBotStatus(bot)) : isBotOnline(getBotStatus(bot))
    ));
    if (targets.length === 0) return;

    setBulkAction(action);
    try {
      const results = await Promise.allSettled(targets.map((bot) => (
        action === 'start' ? api.bots.start(bot.id) : api.bots.stop(bot.id)
      )));
      await loadGroupData();
      const succeeded = results.filter((result) => result.status === 'fulfilled').length;
      const failed = results.length - succeeded;
      const verb = action === 'start' ? 'Start' : 'Stop';
      if (failed === 0) addToast({ type: 'success', title: `${verb} request sent to ${succeeded} ${succeeded === 1 ? 'bot' : 'bots'}` });
      else if (succeeded === 0) addToast({ type: 'error', title: `Could not ${action} any bots`, message: `${failed} requests failed.` });
      else addToast({ type: 'warning', title: `${verb} request sent to ${succeeded} of ${results.length} bots`, message: `${failed} requests failed.` });
    } finally {
      setBulkAction(null);
    }
  };

  const handleStartAll = () => runGroupBulkAction('start');
  const handleStopAll = () => runGroupBulkAction('stop');

  const handleBroadcast = async (e) => {
    e.preventDefault();
    if (!broadcastCmd.trim() || broadcastSending || !selectedGroup) return;
    const online = getGroupBots(selectedGroup.id).filter((bot) => isBotOnline(getBotStatus(bot)));
    if (online.length === 0) {
      addToast({ type: 'warning', title: 'No online bots in this group' });
      return;
    }

    setBroadcastSending(true);
    try {
      const results = await Promise.allSettled(online.map((bot) => api.bots.sendCommand(bot.id, broadcastCmd.trim())));
      const succeeded = results.filter((result) => result.status === 'fulfilled').length;
      const failed = results.length - succeeded;
      if (failed === 0) {
        addToast({ type: 'success', title: `Command sent to ${succeeded} ${succeeded === 1 ? 'bot' : 'bots'}` });
        setBroadcastCmd('');
      } else if (succeeded === 0) {
        addToast({ type: 'error', title: 'Command could not be sent', message: `${failed} bot requests failed.` });
      } else {
        addToast({ type: 'warning', title: `Command sent to ${succeeded} of ${results.length} bots`, message: `${failed} requests failed.` });
        setBroadcastCmd('');
      }
    } finally {
      setBroadcastSending(false);
    }
  };

  const getGroupBots = (id) => bots.filter((bot) => getBotGroupId(bot) === id);
  const getGroupStorage = (id) => {
    const botIds = new Set(getGroupBots(id).map((bot) => bot.id));
    return storageLocations.filter((storage) => storage.status === 'active' && (!storage.botId || botIds.has(storage.botId)));
  };

  const handleCreateTask = async (event) => {
    event.preventDefault();
    if (!selectedGroup) return;
    const sourceStorage = storageLocations.find((storage) => storage.id === taskForm.storageId);
    const targetX = Number(taskForm.targetX);
    const targetZ = Number(taskForm.targetZ);
    const itemCount = Number(taskForm.itemCount);
    if (!sourceStorage) {
      addToast({ type: 'error', title: 'Choose a storage location' });
      return;
    }
    if (!/^[A-Za-z0-9_]{1,16}$/.test(taskForm.targetPlayer.trim())) {
      addToast({ type: 'error', title: 'Enter a valid Minecraft username' });
      return;
    }
    if (!Number.isSafeInteger(targetX) || !Number.isSafeInteger(targetZ) || Math.abs(targetX) > 29999984 || Math.abs(targetZ) > 29999984) {
      addToast({ type: 'error', title: 'Enter valid whole-number X and Z coordinates' });
      return;
    }
    if (!Number.isSafeInteger(itemCount) || itemCount < 1 || itemCount > Math.min(64, sourceStorage.maxWithdrawPerOrder || 64)) {
      addToast({ type: 'error', title: 'Choose a valid item quantity' });
      return;
    }
    try {
      await api.tasks.createForGroup(selectedGroup.id, {
        itemName: sourceStorage.itemName,
        itemCount,
        sourceChestName: sourceStorage.name,
        targetPlayer: taskForm.targetPlayer.trim(),
        targetX,
        targetY: 70,
        targetZ,
      });
      setShowCreateTask(false);
      setTaskForm({ storageId: '', targetPlayer: '', targetX: '', targetZ: '', itemCount: 1 });
      await Promise.all([loadData(), loadGroupData()]);
      addToast({ type: 'success', title: 'Delivery added to queue' });
    } catch (error) {
      addToast({ type: 'error', title: error.message || 'Could not queue delivery' });
    }
  };

  const getGroupStats = (groupId) => {
    const groupBots = getGroupBots(groupId);
    const groupTasks = tasks.filter((task) => getTaskGroupId(task) === groupId);
    const online = groupBots.filter(b => isBotOnline(getBotStatus(b)));
    return {
      totalBots: groupBots.length,
      onlineBots: online.length,
      activeTasks: groupTasks.filter(t => t.status === 'LOCKED' || t.status === 'IN_PROGRESS').length,
    };
  };

  if (loading) return <LoadingState />;

  return (
    <>
      {dialog}
      <Modal isOpen={showCreateTask} onClose={() => setShowCreateTask(false)} title="Queue a kit delivery" size="md">
        <form onSubmit={handleCreateTask} className="space-y-4">
          <Select
            label="Source kit"
            value={taskForm.storageId}
            onChange={(event) => setTaskForm({ ...taskForm, storageId: event.target.value })}
            options={[
              { value: '', label: 'Choose a storage location' },
              ...getGroupStorage(selectedGroup?.id).map((storage) => ({ value: storage.id, label: `${storage.name} · ${storage.itemName}` })),
            ]}
          />
          <Input
            label="Player username"
            value={taskForm.targetPlayer}
            onChange={(event) => setTaskForm({ ...taskForm, targetPlayer: event.target.value })}
            placeholder="Minecraft username"
            autoComplete="off"
            maxLength={16}
            required
          />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Target X" type="number" step="1" min="-29999984" max="29999984" value={taskForm.targetX} onChange={(event) => setTaskForm({ ...taskForm, targetX: event.target.value })} required />
            <Input label="Target Z" type="number" step="1" min="-29999984" max="29999984" value={taskForm.targetZ} onChange={(event) => setTaskForm({ ...taskForm, targetZ: event.target.value })} required />
          </div>
          <Input
            label="Quantity"
            type="number"
            step="1"
            min="1"
            max={Math.min(64, Number(storageLocations.find((storage) => storage.id === taskForm.storageId)?.maxWithdrawPerOrder) || 64)}
            value={taskForm.itemCount}
            onChange={(event) => setTaskForm({ ...taskForm, itemCount: event.target.value })}
            required
          />
          <p className="text-xs text-mdb-text-muted">The bot will collect the selected items and deliver them to the target coordinates.</p>
          <div className="flex gap-3 pt-2">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => setShowCreateTask(false)}>Cancel</Button>
            <Button type="submit" className="flex-1">Add to queue</Button>
          </div>
        </form>
      </Modal>
      <div>
      <PageHeader
        title="Bot groups"
        description={`${groups.length} groups · ${bots.length} bots`}
        icon={Layers}
        actions={<><IconButton icon={RefreshCw} onClick={loadData} aria-label="Refresh groups" /><Button icon={Plus} onClick={() => setShowCreate(true)} data-analytics-action="groups.create">New group</Button></>}
        className="mb-5"
      />

      {/* Create modal */}
      <Modal isOpen={showCreate} onClose={() => setShowCreate(false)} title="Create group" size="sm">
        <form onSubmit={handleCreateGroup} className="space-y-4">
          <Input
            label="Group name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
            placeholder="Delivery group"
          />
          <Select
            label="Task assignment"
            value={form.loadBalancing}
            onChange={(e) => setForm({ ...form, loadBalancing: e.target.value })}
            options={[
              { value: 'nearest', label: 'Nearest bot' },
              { value: 'least-busy', label: 'Least busy' },
              { value: 'round-robin', label: 'Round robin' },
            ]}
          />
          <div className="flex gap-4 pt-2">
            <Button variant="secondary" type="button" className="flex-1" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button type="submit" className="flex-1" data-analytics-action="groups.create">Create</Button>
          </div>
        </form>
      </Modal>

      {/* Layout: desktop side-by-side, mobile stacked */}
      <div className="flex flex-col lg:flex-row gap-6">
        {/* Left: Group list */}
        <div className={`lg:w-80 shrink-0 ${selectedGroup ? 'hidden lg:block' : ''}`}>
          {groups.length === 0 ? (
            <EmptyState
              title="No groups yet"
              description="Create a group to manage bots together"
              action={<Button icon={<Plus size={16} />} onClick={() => setShowCreate(true)} data-analytics-action="groups.create">Create group</Button>}
            />
          ) : (
            <div className="space-y-2">
              {groups.map((group) => {
                const stats = getGroupStats(group.id);
                const isActive = selectedGroup?.id === group.id;
                return (
                  <button
                    type="button"
                    key={group.id}
                    aria-pressed={isActive}
                    onClick={() => setSelectedGroup(group)}
                    className={`flex min-h-16 w-full items-center justify-between gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mdb-primary ${
                      isActive
                        ? 'border-mdb-primary bg-mdb-primary-light'
                        : 'border-mdb-border bg-mdb-surface hover:border-mdb-border-hover hover:bg-mdb-surface-low'
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-mdb-text">{group.name}</span>
                      <span className="mt-1 flex items-center gap-4 text-xs text-mdb-text-muted">
                        <span>{stats.totalBots} bots</span>
                        <span>{stats.activeTasks} tasks</span>
                      </span>
                    </span>
                    <ChevronRight size={16} className="shrink-0 text-mdb-text-muted" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Selected group detail */}
        <div className={`flex-1 min-w-0 ${!selectedGroup ? 'hidden lg:flex' : ''}`}>
          {selectedGroup ? (
            <div className="space-y-4">
              {/* Back button (mobile only) */}
              <Button
                variant="ghost"
                size="sm"
                icon={ChevronLeft}
                onClick={() => setSelectedGroup(null)}
                className="lg:hidden"
              >
                Back to groups
              </Button>

              {/* Group header */}
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <h2 className="break-words text-xl font-semibold text-mdb-text">{selectedGroup.name}</h2>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-mdb-text-muted">
                    <Badge variant="success" dot>{getGroupStats(selectedGroup.id).onlineBots} online</Badge>
                    <Badge>{getGroupStats(selectedGroup.id).totalBots} bots</Badge>
                    <Badge>{getGroupStats(selectedGroup.id).activeTasks} active tasks</Badge>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  <Button variant="secondary" size="sm" icon={PackagePlus} onClick={() => setShowCreateTask(true)} disabled={getGroupStorage(selectedGroup.id).length === 0} data-analytics-action="groups.queue_delivery">Queue delivery</Button>
                  <Button variant="primary" size="sm" icon={Play} onClick={handleStartAll} loading={bulkAction === 'start'} disabled={bulkAction !== null || getGroupBots(selectedGroup.id).every((bot) => isBotOnline(getBotStatus(bot)))} data-analytics-action="groups.start_all">Start all</Button>
                  <Button variant="secondary" size="sm" icon={Square} onClick={handleStopAll} loading={bulkAction === 'stop'} disabled={bulkAction !== null || getGroupBots(selectedGroup.id).every((bot) => !isBotOnline(getBotStatus(bot)))} data-analytics-action="groups.stop_all">Stop all</Button>
                  <IconButton icon={Trash2} size="sm" tooltip="Delete group" disabled={bulkAction !== null} onClick={() => handleDeleteGroup(selectedGroup.id)} aria-label="Delete group" />
                </div>
              </div>

              {/* Bot list */}
              <Card padding="none">
                <div className="px-5 py-4 border-b border-mdb-border flex items-center justify-between">
                  <span className="text-sm font-semibold">Bots</span>
                  <Select
                    aria-label="Add a bot to this group"
                    value=""
                    onChange={(e) => { if (e.target.value) { handleAddBot(e.target.value); e.target.value = ''; } }}
                    options={[
                      { value: '', label: '+ Add Bot' },
                      ...bots.filter(b => !getBotGroupId(b)).map(b => ({ value: b.id, label: b.name })),
                    ]}
                    className="w-40"
                  />
                </div>
                {getGroupBots(selectedGroup.id).length === 0 ? (
                  <div className="py-12 text-center text-sm text-mdb-text-muted">No bots in this group</div>
                ) : (
                  <div className="divide-y divide-mdb-border">
                    {getGroupBots(selectedGroup.id).map((bot) => {
                      const status = getBotStatus(bot);
                      const isOnline = isBotOnline(status);
                      return (
                        <div key={bot.id} className="flex min-w-0 items-center gap-1 px-2 sm:px-3">
                          <button
                            type="button"
                            aria-label={`Open ${bot.name} details, status ${status}`}
                            data-analytics-action="groups.open_bot"
                            onClick={() => navigate(PATHS.botDetails(bot.id))}
                            className="flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 text-left transition-colors hover:bg-mdb-surface-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mdb-primary"
                          >
                            <StatusBadge status={status} className="shrink-0" />
                            <span className="min-w-0 flex-1 truncate text-sm font-medium text-mdb-text">{bot.name}</span>
                            <ChevronRight size={15} className="shrink-0 text-mdb-text-muted" aria-hidden="true" />
                          </button>
                          <div className="flex shrink-0 items-center">
                            {isOnline ? (
                              <IconButton
                                icon={Square}
                                size="sm"
                                tooltip={`Stop ${bot.name}`}
                                aria-label={`Stop ${bot.name}`}
                                loading={botActionLoading[bot.id] === 'stop'}
                                disabled={Boolean(botActionLoading[bot.id])}
                                onClick={() => handleStopBot(bot.id)}
                              />
                            ) : (
                              <IconButton
                                icon={Play}
                                size="sm"
                                tooltip={`Start ${bot.name}`}
                                aria-label={`Start ${bot.name}`}
                                loading={botActionLoading[bot.id] === 'start'}
                                disabled={Boolean(botActionLoading[bot.id])}
                                onClick={() => handleStartBot(bot.id)}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>

              {/* Broadcast */}
              <Card>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  icon={ArrowDown}
                  aria-expanded={broadcastOpen}
                  aria-controls="group-broadcast-form"
                  onClick={() => setBroadcastOpen((open) => !open)}
                  className="w-full justify-between px-0"
                >
                  <span className="text-sm font-semibold">Broadcast Command</span>
                  <ArrowDown size={16} className={`text-mdb-text-muted transition-transform ${broadcastOpen ? 'rotate-180' : ''}`} />
                </Button>
                {broadcastOpen && (
                  <form id="group-broadcast-form" onSubmit={handleBroadcast} className="mt-3 flex min-w-0 gap-2">
                    <Input
                      aria-label="Command to broadcast"
                      value={broadcastCmd}
                      onChange={(e) => setBroadcastCmd(e.target.value)}
                      placeholder="/say Hello group!"
                      className="flex-1 font-mono"
                    />
                    <Button type="submit" icon={<Send size={14} />} data-analytics-action="groups.send_broadcast">Send</Button>
                  </form>
                )}
              </Card>

              {/* Tasks link */}
              <Card>
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-semibold">Tasks</h3>
                    <p className="text-xs text-mdb-text-muted mt-0.5">
                      {getGroupStats(selectedGroup.id).activeTasks} active · {tasks.filter((task) => getTaskGroupId(task) === selectedGroup.id).length} total
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<ExternalLink size={14} />}
                    onClick={() => navigate(`${PATHS.tasks}?group=${encodeURIComponent(selectedGroup.id)}`)}
                  >
                    View Tasks
                  </Button>
                </div>
              </Card>
            </div>
          ) : (
            <div className="hidden lg:flex flex-col items-center justify-center py-20 text-mdb-text-muted">
              <div className="text-lg font-medium mb-1 text-mdb-text">Select a group</div>
              <div className="text-sm">Choose a group from the list to open the controller</div>
            </div>
          )}
        </div>
      </div>
      </div>
    </>
  );
}
