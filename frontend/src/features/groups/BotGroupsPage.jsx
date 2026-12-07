import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '@/services/apiClient';
import { useToast } from '@/components/ToastContainer';
import { useRealtime } from '@/hooks/useRealtime';
import { Button, Card, Input, StatusBadge, EmptyState, IconButton, Badge, Modal, Select, LoadingState } from '@/components/ui';
import { RefreshCw, Plus, Play, Square, Send, ChevronRight, ChevronLeft, ExternalLink, ArrowDown, Trash2, PackagePlus } from 'lucide-react';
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

  const handleStartBot = async (botId) => {
    try { await api.bots.start(botId); loadGroupData(); addToast({ type: 'success', title: 'Bot started' }); }
    catch (err) { addToast({ type: 'error', title: 'Failed to start bot' }); }
  };

  const handleStopBot = async (botId) => {
    try { await api.bots.stop(botId); loadGroupData(); addToast({ type: 'success', title: 'Bot stopped' }); }
    catch (err) { addToast({ type: 'error', title: 'Failed to stop bot' }); }
  };

  const handleStartAll = async () => {
    const offline = getGroupBots(selectedGroup.id).filter(b => !isBotOnline(getBotStatus(b)));
    for (const bot of offline) { try { await api.bots.start(bot.id); } catch {} }
    addToast({ type: 'success', title: `Starting ${offline.length} bots` });
    setTimeout(loadGroupData, 2000);
  };

  const handleStopAll = async () => {
    const online = getGroupBots(selectedGroup.id).filter(b => isBotOnline(getBotStatus(b)));
    for (const bot of online) { try { await api.bots.stop(bot.id); } catch {} }
    addToast({ type: 'success', title: `Stopping ${online.length} bots` });
    setTimeout(loadGroupData, 2000);
  };

  const handleBroadcast = async (e) => {
    e.preventDefault();
    if (!broadcastCmd.trim()) return;
    const online = getGroupBots(selectedGroup.id).filter(b => isBotOnline(getBotStatus(b)));
    for (const bot of online) { try { await api.bots.sendCommand(bot.id, broadcastCmd); } catch {} }
    addToast({ type: 'success', title: `Command sent to ${online.length} bots` });
    setBroadcastCmd('');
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
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-mdb-text tracking-tight">Bot groups</h1>
          <p className="text-sm text-mdb-text-muted mt-0.5">{groups.length} groups · {bots.length} total bots</p>
        </div>
        <div className="flex gap-2">
          <IconButton icon={RefreshCw} onClick={loadData} />
          <Button icon={<Plus size={16} />} onClick={() => setShowCreate(true)}>Create group</Button>
        </div>
      </div>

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
            <Button type="submit" className="flex-1">Create</Button>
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
              action={<Button icon={<Plus size={16} />} onClick={() => setShowCreate(true)}>Create group</Button>}
            />
          ) : (
            <div className="space-y-2">
              {groups.map((group) => {
                const stats = getGroupStats(group.id);
                const isActive = selectedGroup?.id === group.id;
                return (
                  <div
                    key={group.id}
                    onClick={() => setSelectedGroup(group)}
                    className={`flex items-center justify-between p-3 rounded-lg border cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-mdb-surface border-mdb-primary'
                        : 'bg-mdb-surface border-mdb-border hover:border-mdb-primary/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{group.name}</div>
                      <div className="flex items-center gap-4 text-xs text-mdb-text-muted mt-1">
                        <span>{stats.totalBots} bots</span>
                        <span>{stats.activeTasks} tasks</span>
                      </div>
                    </div>
                    <IconButton
                      icon={ChevronRight}
                      size="sm"
                      onClick={(e) => { e.stopPropagation(); setSelectedGroup(group); }}
                    />
                  </div>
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
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold">{selectedGroup.name}</h2>
                  <div className="flex items-center gap-4 text-sm text-mdb-text-muted mt-1">
                    <Badge variant="success" dot>{getGroupStats(selectedGroup.id).onlineBots} online</Badge>
                    <Badge>{getGroupStats(selectedGroup.id).totalBots} bots</Badge>
                    <Badge>{getGroupStats(selectedGroup.id).activeTasks} active tasks</Badge>
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="secondary" size="sm" icon={PackagePlus} onClick={() => setShowCreateTask(true)} disabled={getGroupStorage(selectedGroup.id).length === 0}>Queue delivery</Button>
                  <Button variant="success" size="sm" icon={Play} onClick={handleStartAll} disabled={getGroupBots(selectedGroup.id).every((bot) => isBotOnline(getBotStatus(bot)))}>Start all</Button>
                  <Button variant="danger" size="sm" icon={Square} onClick={handleStopAll} disabled={getGroupBots(selectedGroup.id).every((bot) => !isBotOnline(getBotStatus(bot)))}>Stop all</Button>
                  <IconButton icon={Trash2} size="sm" tooltip="Delete group" onClick={() => handleDeleteGroup(selectedGroup.id)} />
                </div>
              </div>

              {/* Bot list */}
              <Card padding="none">
                <div className="px-5 py-4 border-b border-mdb-border flex items-center justify-between">
                  <span className="text-sm font-semibold">Bots</span>
                  <Select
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
                        <div
                          key={bot.id}
                          onClick={() => navigate(PATHS.botDetails(bot.id))}
                          className="flex items-center gap-4 px-5 py-3 hover:bg-mdb-surface-high/50 cursor-pointer transition-colors"
                        >
                          <StatusBadge status={status} />
                          <div className="flex-1 min-w-0">
                            <span className="text-sm font-medium truncate">{bot.name}</span>
                          </div>
                          <div className="flex gap-1">
                            {isOnline ? (
                              <IconButton icon={Square} size="sm" className="text-mdb-error hover:text-mdb-error" onClick={(e) => { e.stopPropagation(); handleStopBot(bot.id); }} />
                            ) : (
                              <IconButton icon={Play} size="sm" className="text-mdb-primary hover:text-mdb-primary" onClick={(e) => { e.stopPropagation(); handleStartBot(bot.id); }} />
                            )}
                            <IconButton
                              icon={ExternalLink}
                              size="sm"
                              onClick={(e) => { e.stopPropagation(); navigate(PATHS.botDetails(bot.id)); }}
                            />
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
                  variant="ghost"
                  size="sm"
                  icon={broadcastOpen ? ArrowDown : ArrowDown}
                  onClick={() => setBroadcastOpen(o => !o)}
                  className="w-full justify-between px-0"
                >
                  <span className="text-sm font-semibold">Broadcast Command</span>
                  <ArrowDown size={16} className={`text-mdb-text-muted transition-transform ${broadcastOpen ? 'rotate-180' : ''}`} />
                </Button>
                {broadcastOpen && (
                  <form onSubmit={handleBroadcast} className="flex gap-2 mt-3">
                    <Input
                      value={broadcastCmd}
                      onChange={(e) => setBroadcastCmd(e.target.value)}
                      placeholder="/say Hello group!"
                      className="flex-1 font-mono"
                    />
                    <Button type="submit" icon={<Send size={14} />}>Send</Button>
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
