import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '@/services/apiClient';
import { HealthBar, FoodBar } from '@/components/ui/StatusComponents';
import { useToast } from '@/components/ToastContainer';
import { useRealtime } from '@/hooks/useRealtime';
import { ArrowLeft, Send, RefreshCw, Scan, Package, Settings, Terminal, Play, Square, ChevronDown, Box, Trash2, Shield, Plus, ChevronRight, Search, RotateCcw, Edit2 } from 'lucide-react';
import { Button, Card, CardHeader, Input, Select, EmptyState, LoadingState, IconButton, Modal, Progress, Toggle, StatusBadge, ConfirmAction } from '@/components/ui';
import DeliverModal from '@/components/DeliverModal';
import ThemeToggle from '@/components/ThemeToggle';
import { PATHS } from '@/app/paths';
import { getBotStatus, isBotOnline } from '@/utils/botStatus';

const TAB_ITEMS = [
  { id: 'console', label: 'Console', icon: Terminal },
  { id: 'delivery', label: 'Bot Deliveries', mobileLabel: 'Deliveries', icon: Box },
  { id: 'inventory', label: 'Inventory', icon: Package },
  { id: 'whitelist', label: 'Whitelist', icon: Shield },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function BotDetailsPage() {
  const { botId } = useParams();
  const navigate = useNavigate();
  const [bot, setBot] = useState(null);
  const [inventory, setInventory] = useState([]);
  const [chests, setChests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('console');
  const [chatMessages, setChatMessages] = useState([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [botAction, setBotAction] = useState(null);
  const [savingWhitelist, setSavingWhitelist] = useState(false);
  const chatEndRef = useRef(null);
  const loadRequestRef = useRef(0);
  const scanPollTimeoutRef = useRef(null);
  const scanPollGenerationRef = useRef(0);
  const restartTimerRef = useRef(null);
  const { addToast } = useToast();

  // Console
  const [consoleMode, setConsoleMode] = useState('chat');
  const [consoleInput, setConsoleInput] = useState('');

  // Delivery
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(null);
  const [deliverChest, setDeliverChest] = useState(null);

  // Settings - scan
  const [scanConfig, setScanConfig] = useState({ scanRadius: 16, autoRescan: true });
  const [savingScan, setSavingScan] = useState(false);

  // Settings - delivery
  const [deliveryConfig, setDeliveryConfig] = useState({
    DELIVERY_MODE: 'TPA',
    TARGET_COORD_MODE: 'USER',
    POST_DELIVERY_ACTION: 'FLY_HOME',
    STORAGE_KEYS: { ender: 'ender', chest: 'chest', elytra: 'elytra', rocket: 'rocket' },
    BASE_COORDINATES: { x: 0, y: 64, z: 0 },
    RANDOM_REGION_BOUNDS: { x1: -1000, z1: -1000, x2: 1000, z2: 1000 }
  });
  const [savingDelivery, setSavingDelivery] = useState(false);
  const [showDeliveryAdvanced, setShowDeliveryAdvanced] = useState(false);

  // Whitelist
  const [whitelist, setWhitelist] = useState([]);
  const [showAddWhitelist, setShowAddWhitelist] = useState(false);
  const [editingPlayer, setEditingPlayer] = useState(null);
  const [whitelistForm, setWhitelistForm] = useState({ playerName: '', role: 'normal' });
  const [searchQuery, setSearchQuery] = useState('');

  // Realtime subscription for chat
  const rt = useRealtime([botId], []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  useEffect(() => {
    if (!botId || !rt?.on) return;
    const unsub = rt.on('chat', (msg) => {
      if (msg.botId === botId) {
        setChatMessages(prev => [...prev.slice(-100), { ...msg, timestamp: Date.now() }]);
      }
    });
    return unsub;
  }, [botId, rt]);

  const loadBotData = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    try {
      const [botData, invData, chestData, scanCfg, delivCfg, wlistData] = await Promise.all([
        api.bots.get(botId),
        api.bots.getInventory(botId),
        api.storage.listForBot(botId).catch(() => []),
        api.storage.getScanSettings(botId).catch(() => ({ scanRadius: 16, autoRescan: true })),
        api.deliveries.getSettings().catch(() => null),
        api.whitelist.list(botId).catch(() => []),
      ]);
      if (requestId !== loadRequestRef.current) return false;
      setBot(botData);
      setInventory(Array.isArray(invData) ? invData : []);
      setChests(Array.isArray(chestData) ? chestData : []);
      setScanConfig(scanCfg || { scanRadius: 16, autoRescan: true });
      if (delivCfg) setDeliveryConfig(delivCfg);
      setWhitelist(Array.isArray(wlistData) ? wlistData : []);
      setLoadError('');
      return true;
    } catch (error) {
      if (requestId === loadRequestRef.current) {
        const message = error?.message || 'Check the server connection and try again.';
        setLoadError(message);
        addToast({ type: 'error', title: 'Failed to load bot data', message });
      }
      return false;
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }, [botId, addToast]);

  useEffect(() => {
    setLoading(true);
    setBot(null);
    setLoadError('');
    setBotAction(null);
    setScanning(false);
    setScanProgress(null);
    setChatMessages([]);
    void loadBotData();
    return () => {
      loadRequestRef.current += 1;
      scanPollGenerationRef.current += 1;
      if (scanPollTimeoutRef.current) clearTimeout(scanPollTimeoutRef.current);
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    };
  }, [botId, loadBotData]);

  const handleConsoleSubmit = async (e) => {
    e.preventDefault();
    if (!consoleInput.trim()) return;
    try {
      const cmd = consoleMode === 'command' ? consoleInput : `say ${consoleInput}`;
      await api.bots.sendCommand(botId, cmd);
      setChatMessages(prev => [...prev, { sender: 'you', message: consoleInput, mode: consoleMode, timestamp: Date.now() }]);
      setConsoleInput('');
    } catch {
      addToast({ type: 'error', title: 'Failed to send' });
    }
  };

  const handleStart = async () => {
    if (botAction) return false;
    setBotAction('start');
    try {
      await api.bots.start(botId);
      await loadBotData();
      addToast({ type: 'success', title: 'Start request sent' });
      return true;
    } catch (error) {
      addToast({ type: 'error', title: 'Failed to start bot', message: error?.message });
      return false;
    } finally {
      setBotAction(null);
    }
  };

  const handleStop = async () => {
    if (botAction) return false;
    setBotAction('stop');
    try {
      await api.bots.stop(botId);
      await loadBotData();
      addToast({ type: 'success', title: 'Stop request sent' });
      return true;
    } catch (error) {
      addToast({ type: 'error', title: 'Failed to stop bot', message: error?.message });
      return false;
    } finally {
      setBotAction(null);
    }
  };

  const handleRestart = async () => {
    if (botAction) return;
    setBotAction('restart');
    try {
      await api.bots.stop(botId);
      addToast({ type: 'info', title: 'Restart requested', message: 'The bot will start again shortly.' });
      await loadBotData();
      restartTimerRef.current = setTimeout(async () => {
        restartTimerRef.current = null;
        try {
          await api.bots.start(botId);
          void loadBotData();
          addToast({ type: 'success', title: 'Start request sent' });
        } catch (error) {
          addToast({ type: 'error', title: 'Could not start bot after restart', message: error?.message });
        } finally {
          setBotAction(null);
        }
      }, 1500);
    } catch (error) {
      setBotAction(null);
      addToast({ type: 'error', title: 'Could not stop bot for restart', message: error?.message });
    }
  };

  const handleScan = async () => {
    setScanning(true);
    setScanProgress({ phase: 'Starting...', percent: 0 });
    try {
      await api.storage.startScan(botId, scanConfig.scanRadius);
      addToast({ type: 'success', title: 'Scan started' });
      pollScanStatus();
    } catch {
      addToast({ type: 'error', title: 'Failed to start scan' });
      setScanning(false);
      setScanProgress(null);
    }
  };

  const pollScanStatus = useCallback(() => {
    const generation = ++scanPollGenerationRef.current;
    if (scanPollTimeoutRef.current) clearTimeout(scanPollTimeoutRef.current);

    const poll = async () => {
      if (generation !== scanPollGenerationRef.current) return;
      try {
        const status = await api.storage.getScanStatus(botId);
        if (generation !== scanPollGenerationRef.current) return;
        setScanProgress({ phase: status.phase, percent: status.percent || 0, found: status.found });
        if (status.running) {
          scanPollTimeoutRef.current = setTimeout(poll, 1500);
        } else {
          setScanning(false);
          scanPollTimeoutRef.current = null;
          await loadBotData();
        }
      } catch (error) {
        if (generation !== scanPollGenerationRef.current) return;
        setScanning(false);
        setScanProgress(null);
        scanPollTimeoutRef.current = null;
        addToast({ type: 'error', title: 'Could not check scan progress', message: error?.message || 'Refresh bot data to check the scan result.' });
      }
    };

    void poll();
  }, [botId, loadBotData, addToast]);

  const handleRescan = async (x, y, z) => {
    try {
      await api.storage.rescan(botId, x, y, z);
      addToast({ type: 'success', title: 'Rescan triggered' });
      loadBotData();
    } catch {
      addToast({ type: 'error', title: 'Failed to rescan' });
    }
  };

  const handleSaveScanConfig = async () => {
    setSavingScan(true);
    try {
      await api.storage.updateScanSettings(botId, scanConfig);
      addToast({ type: 'success', title: 'Scan config saved' });
    } catch {
      addToast({ type: 'error', title: 'Failed to save config' });
    } finally {
      setSavingScan(false);
    }
  };

  const handleSaveDeliveryConfig = async () => {
    setSavingDelivery(true);
    try {
      const res = await api.deliveries.updateSettings(deliveryConfig);
      if (res?.config) setDeliveryConfig(res.config);
      addToast({ type: 'success', title: 'Delivery config saved' });
    } catch (err) {
      addToast({ type: 'error', title: 'Failed to save: ' + (err.message || 'Error') });
    } finally {
      setSavingDelivery(false);
    }
  };

  if (loading) return <LoadingState text="Loading bot…" className="p-12" />;
  if (!bot) {
    return loadError ? (
      <Card className="mx-auto flex min-h-[45vh] max-w-xl flex-col items-center justify-center p-6 text-center">
        <h1 className="text-lg font-semibold text-mdb-text">Bot details couldn’t load</h1>
        <p role="alert" className="mt-2 max-w-sm text-sm text-mdb-text-muted">{loadError}</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button variant="secondary" onClick={() => navigate(PATHS.bots)}>Back to bots</Button>
          <Button icon={RefreshCw} onClick={() => { setLoading(true); void loadBotData(); }}>Try again</Button>
        </div>
      </Card>
    ) : (
      <EmptyState
        title="Bot not found"
        description="This bot may have been deleted or you may no longer have access."
        action={<Button onClick={() => navigate(PATHS.bots)}>Back to bots</Button>}
      />
    );
  }

  const status = getBotStatus(bot);
  const isOnline = isBotOnline(status);

  const renderConsole = () => (
    <div className="flex flex-col flex-1 min-h-0 max-w-[800px] mx-auto w-full">
      <div className="flex-1 overflow-y-auto bg-mdb-bg border border-mdb-border rounded-lg p-4 mb-3 font-mono text-xs text-mdb-text-secondary min-h-[200px]">
        {chatMessages.length === 0 ? (
          <div className="text-mdb-text-muted py-8 text-center">No messages yet. Send a message or command below.</div>
        ) : (
          chatMessages.map((msg, i) => (
            <div key={i} className="py-0.5 hover:bg-mdb-surface-high rounded px-1 -mx-1">
              <span className="text-mdb-text-muted mr-2">[{new Date(msg.timestamp).toLocaleTimeString()}]</span>
              <span className={`font-semibold ${msg.sender === 'you' ? 'text-mdb-primary' : ''}`}>{msg.sender}:</span>
              {msg.mode === 'command' && <span className="text-mdb-warning mr-1">/</span>}
              {' '}{msg.message}
            </div>
          ))
        )}
        <div ref={chatEndRef} />
      </div>

      <form onSubmit={handleConsoleSubmit} className="w-full h-16 bg-mdb-surface border border-mdb-border-hover rounded-lg p-1.5 flex items-center gap-2 focus-within:border-mdb-primary/60 transition-colors shadow-sm shrink-0">
        <button
          type="button"
          aria-pressed={consoleMode === 'command'}
          aria-label={`Switch to ${consoleMode === 'chat' ? 'command' : 'chat'} mode`}
          onClick={() => setConsoleMode(m => m === 'chat' ? 'command' : 'chat')}
          className="h-full px-3 bg-mdb-primary hover:bg-mdb-primary-hover text-mdb-on-primary font-bold text-xs rounded-lg flex items-center justify-center shrink-0 transition-all"
        >
          {consoleMode === 'chat' ? 'Say' : '/'}
        </button>
        <input
          type="text"
          value={consoleInput}
          onChange={(e) => setConsoleInput(e.target.value)}
          placeholder={consoleMode === 'chat' ? 'Say something...' : '/command args...'}
          aria-label={consoleMode === 'chat' ? 'Chat message' : 'Console command'}
          disabled={!isOnline}
          className="min-w-0 flex-1 h-full bg-transparent text-mdb-text text-sm placeholder:text-mdb-text-muted px-2 border-none focus:outline-none focus:ring-0"
        />
        <button
          type="submit"
          aria-label={consoleMode === 'chat' ? 'Send chat message' : 'Send console command'}
          disabled={!isOnline || !consoleInput.trim()}
          className="h-full w-11 bg-mdb-primary hover:bg-mdb-primary-hover text-mdb-on-primary rounded-lg flex items-center justify-center shrink-0 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Send size={16} />
        </button>
      </form>
    </div>
  );

  const renderDelivery = () => (
    <div className="max-w-[800px] mx-auto w-full space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold flex items-center gap-2">
          <Box size={16} /> Chests ({chests.length})
        </h2>
        <Button size="sm" icon={Scan} onClick={handleScan} disabled={scanning || !isOnline} loading={scanning} data-analytics-action="storage.scan">
          {scanning ? 'Scanning...' : 'Scan'}
        </Button>
      </div>

      {scanning && scanProgress && (
        <Card padding="sm">
          <Progress
            value={scanProgress.percent}
            label={scanProgress.phase}
            showValue
          />
          {scanProgress.found != null && (
            <p className="text-xs text-mdb-text-muted mt-2">{scanProgress.found} chests found</p>
          )}
        </Card>
      )}

      {chests.length === 0 ? (
        <EmptyState
          icon={Box}
          title="No chests found"
          description="Run a scan to discover nearby chests."
          action={isOnline ? <Button icon={Scan} onClick={handleScan} disabled={scanning}>Scan Now</Button> : null}
        />
      ) : (
        <div className="space-y-2">
          {chests.map((chest, i) => (
            <Card key={i} padding="sm" className="flex items-center justify-between">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium truncate">{chest.name}</div>
                <div className="text-xs text-mdb-text-muted font-mono">
                  {chest.x}, {chest.y}, {chest.z}
                  {chest.itemName && <span className="ml-2 text-mdb-text-secondary">{chest.itemName}{chest.itemCount != null ? ` x${chest.itemCount}` : ''}</span>}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 ml-3">
                <Button size="sm" icon={Send} onClick={() => setDeliverChest(chest)} disabled={!isOnline}>
                  Deliver
                </Button>
                <IconButton icon={RefreshCw} size="sm" onClick={() => handleRescan(chest.x, chest.y, chest.z)} tooltip="Rescan" />
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );

  const renderInventory = () => (
    <div className="max-w-[800px] mx-auto w-full">
      <h2 className="text-xl font-bold mb-4 flex items-center gap-2">
        <Package size={16} /> Inventory ({inventory.length} items)
      </h2>
      <div className="overflow-x-auto pb-2">
        <div className="grid grid-cols-9 gap-px bg-mdb-surface-high rounded-lg border border-mdb-border overflow-hidden min-w-[460px]">
          {Array.from({ length: 36 }, (_, i) => {
            const item = inventory.find(inv => inv.slot === i);
            return (
              <div key={i} className={`aspect-square bg-mdb-bg flex items-center justify-center flex-col p-0.5 min-h-[44px] ${item ? 'bg-mdb-surface-low' : ''}`}>
                {item ? (
                  <>
                    <span className="font-mono text-[9px] text-mdb-text-muted text-center overflow-hidden text-ellipsis whitespace-nowrap w-full">{item.name}</span>
                    {item.count > 1 && <span className="font-mono text-[11px] font-bold text-mdb-text">{item.count}</span>}
                  </>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  // Whitelist
  const loadWhitelist = async () => {
    try {
      const data = await api.whitelist.list(botId);
      setWhitelist(data || []);
    } catch (_) {}
  };

  const handleAddWhitelist = async (e) => {
    e.preventDefault();
    if (savingWhitelist) return;
    setSavingWhitelist(true);
    try {
      if (editingPlayer) {
        await api.whitelist.update(botId, editingPlayer.playerName, { role: whitelistForm.role });
        addToast({ type: 'success', title: 'Player role updated' });
      } else {
        await api.whitelist.add(botId, { playerName: whitelistForm.playerName.trim(), role: whitelistForm.role });
        addToast({ type: 'success', title: 'Player added to whitelist' });
      }
      setShowAddWhitelist(false);
      setEditingPlayer(null);
      setWhitelistForm({ playerName: '', role: 'normal' });
      await loadWhitelist();
    } catch (err) {
      addToast({ type: 'error', title: err.message || err.error || 'Failed to save whitelist player' });
    } finally {
      setSavingWhitelist(false);
    }
  };

  const handleRemoveWhitelist = async (playerName) => {
    try {
      await api.whitelist.remove(botId, playerName);
      loadWhitelist();
      addToast({ type: 'success', title: `Removed ${playerName} from whitelist` });
    } catch (_) {
      addToast({ type: 'error', title: 'Failed to remove player' });
    }
  };

  const handleResetCooldown = async (playerName) => {
    try {
      await api.whitelist.resetCooldown(botId, playerName);
      addToast({ type: 'success', title: `Reset cooldowns for ${playerName}` });
    } catch (_) {
      addToast({ type: 'error', title: 'Failed to reset cooldown' });
    }
  };

  const getRoleBadge = (role) => {
    const r = (role || 'normal').toLowerCase();
    if (r === 'admin') {
      return (
        <span className="inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full bg-mdb-error/10 text-mdb-error border border-mdb-error/30">
          ADMIN
        </span>
      );
    }
    if (r === 'vip') {
      return (
        <span className="inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full bg-mdb-warning/10 text-mdb-warning border border-mdb-warning/30">
          VIP
        </span>
      );
    }
    return (
      <span className="inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full bg-mdb-primary/10 text-mdb-primary border border-mdb-primary/30">
        NORMAL
      </span>
    );
  };

  const filteredWhitelist = whitelist.filter((p) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      (p.playerName && p.playerName.toLowerCase().includes(q)) ||
      (p.role && p.role.toLowerCase().includes(q)) ||
      (p.addedBy && p.addedBy.toLowerCase().includes(q))
    );
  });

  const renderWhitelist = () => (
    <div className="max-w-[800px] mx-auto w-full space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h2 className="text-xl font-bold flex items-center gap-2">
          <Shield size={16} /> Whitelist ({whitelist.length})
        </h2>
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1 sm:w-64">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-mdb-text-muted pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search whitelist players"
              placeholder="Search players..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-mdb-bg border border-mdb-border rounded-lg pl-9 pr-3 py-1.5 text-xs text-mdb-text placeholder:text-mdb-text-muted focus:outline-none focus:border-mdb-primary/50"
            />
          </div>
          <Button size="sm" icon={Plus} onClick={() => { setEditingPlayer(null); setWhitelistForm({ playerName: '', role: 'normal' }); setShowAddWhitelist(true); }}>
            Add Player
          </Button>
        </div>
      </div>

      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="text-xs font-semibold uppercase tracking-wider text-mdb-text-muted text-left px-4 h-9 border-b border-mdb-border">Player Name</th>
                <th className="text-xs font-semibold uppercase tracking-wider text-mdb-text-muted text-left px-4 h-9 border-b border-mdb-border">Role</th>
                <th className="text-xs font-semibold uppercase tracking-wider text-mdb-text-muted text-left px-4 h-9 border-b border-mdb-border">Added By</th>
                <th className="text-xs font-semibold uppercase tracking-wider text-mdb-text-muted text-left px-4 h-9 border-b border-mdb-border">Date Added</th>
                <th className="text-xs font-semibold uppercase tracking-wider text-mdb-text-muted border-b border-mdb-border"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-mdb-border">
              {filteredWhitelist.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-sm text-mdb-text-muted">
                    {searchQuery ? 'No matching whitelisted players found.' : 'No players whitelisted for this bot. Click "Add Player" above to grant access.'}
                  </td>
                </tr>
              ) : (
                filteredWhitelist.map((p) => (
                  <tr key={p.id || p.playerName} className="hover:bg-mdb-surface-high transition-colors">
                    <td className="font-medium px-4 h-11 text-sm text-mdb-text">{p.playerName}</td>
                    <td className="px-4 h-11 text-sm">
                      {getRoleBadge(p.role)}
                    </td>
                    <td className="text-mdb-text-muted text-sm px-4 h-11">{p.addedBy || 'system'}</td>
                    <td className="text-mdb-text-muted text-sm px-4 h-11">{p.createdAt ? new Date(p.createdAt).toLocaleDateString() : 'N/A'}</td>
                    <td className="text-right px-4 h-11 space-x-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={Edit2}
                        onClick={() => {
                          setEditingPlayer(p);
                          setWhitelistForm({ playerName: p.playerName, role: p.role || 'normal' });
                          setShowAddWhitelist(true);
                        }}
                      >
                        Edit Role
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={RotateCcw}
                        onClick={() => handleResetCooldown(p.playerName)}
                      >
                        Reset Cooldowns
                      </Button>
                      <ConfirmAction
                        title="Remove Player"
                        message={`Remove ${p.playerName} from whitelist?`}
                        confirmLabel="Remove"
                        onConfirm={() => handleRemoveWhitelist(p.playerName)}
                      >
                        <Button variant="danger" size="sm" icon={Trash2}>
                          Remove
                        </Button>
                      </ConfirmAction>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal isOpen={showAddWhitelist} onClose={() => { setShowAddWhitelist(false); setEditingPlayer(null); }} title={editingPlayer ? `Edit Role: ${editingPlayer.playerName}` : 'Add Player to Whitelist'} size="sm">
        <form onSubmit={handleAddWhitelist} className="space-y-4">
          <Input
            label="Player Name"
            value={whitelistForm.playerName}
            onChange={(e) => setWhitelistForm({ ...whitelistForm, playerName: e.target.value })}
            placeholder="e.g. FitMC"
            disabled={!!editingPlayer}
            required
          />
          <Select
            label="Role"
            value={whitelistForm.role}
            onChange={(e) => setWhitelistForm({ ...whitelistForm, role: e.target.value })}
            options={[
              { value: 'normal', label: 'NORMAL' },
              { value: 'vip', label: 'VIP' },
              { value: 'admin', label: 'ADMIN' },
            ]}
          />
          <div className="flex gap-4 pt-2">
            <Button variant="secondary" type="button" onClick={() => { setShowAddWhitelist(false); setEditingPlayer(null); }}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={savingWhitelist}>
              {editingPlayer ? 'Save Role' : 'Add Player'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );

  const renderSettings = () => (
    <div className="max-w-[800px] mx-auto w-full space-y-6">
      <SettingsSection title="Scan Config" defaultOpen>
        <div className="space-y-4">
          <Input
            label="Scan Radius (blocks)"
            type="number"
            value={scanConfig.scanRadius}
            onChange={(e) => setScanConfig({ ...scanConfig, scanRadius: parseInt(e.target.value) || 16 })}
            min={8} max={128}
          />
          <Toggle
            checked={scanConfig.autoRescan}
            onChange={(v) => setScanConfig({ ...scanConfig, autoRescan: v })}
            label="Auto-rescan after delivery"
          />
          <Button onClick={handleSaveScanConfig} loading={savingScan}>Save Scan Config</Button>
        </div>
      </SettingsSection>

      <SettingsSection title="Delivery Config" defaultOpen={false}>
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Select
              label="Transport Mode"
              value={deliveryConfig.DELIVERY_MODE}
              onChange={(e) => setDeliveryConfig({ ...deliveryConfig, DELIVERY_MODE: e.target.value })}
              options={[
                { value: 'TPA', label: 'TPA (Teleport Request)' },
                { value: 'ELYTRA', label: 'ELYTRA (Autonomous Flight)' },
              ]}
            />
            <Select
              label="Target Coords Mode"
              value={deliveryConfig.TARGET_COORD_MODE}
              onChange={(e) => setDeliveryConfig({ ...deliveryConfig, TARGET_COORD_MODE: e.target.value })}
              options={[
                { value: 'USER', label: 'USER (Direct Coordinates)' },
                { value: 'RANDOM_REGION', label: 'RANDOM_REGION (Bounded Region)' },
              ]}
            />
          </div>

          <Toggle
            checked={!!deliveryConfig.WHITELIST_ENABLED}
            onChange={(v) => setDeliveryConfig({ ...deliveryConfig, WHITELIST_ENABLED: v })}
            label="Enforce In-Game Whitelist for Ordering"
          />

          <Select
            label="Post-Delivery Action"
            value={deliveryConfig.POST_DELIVERY_ACTION}
            onChange={(e) => setDeliveryConfig({ ...deliveryConfig, POST_DELIVERY_ACTION: e.target.value })}
            options={[
              { value: 'FLY_HOME', label: 'Fly home to base' },
              { value: 'ECHEST_SAVE_AND_DIE', label: 'Stash gear in EChest then die' },
              { value: 'DIRECT_DIE', label: 'Immediate respawn (skip stash)' },
            ]}
          />

          <Button
            variant="ghost"
            size="sm"
            icon={showDeliveryAdvanced ? ChevronDown : ChevronRight}
            onClick={() => setShowDeliveryAdvanced(!showDeliveryAdvanced)}
            className="px-0"
          >
            Advanced
          </Button>

          {showDeliveryAdvanced && (
            <div className="space-y-3 pl-1">
              <div className="grid grid-cols-2 gap-4">
                <Input label="Key: Ender Chest" value={deliveryConfig.STORAGE_KEYS?.ender || 'ender'} onChange={(e) => setDeliveryConfig({ ...deliveryConfig, STORAGE_KEYS: { ...deliveryConfig.STORAGE_KEYS, ender: e.target.value } })} />
                <Input label="Key: Chest" value={deliveryConfig.STORAGE_KEYS?.chest || 'chest'} onChange={(e) => setDeliveryConfig({ ...deliveryConfig, STORAGE_KEYS: { ...deliveryConfig.STORAGE_KEYS, chest: e.target.value } })} />
                <Input label="Key: Elytra" value={deliveryConfig.STORAGE_KEYS?.elytra || 'elytra'} onChange={(e) => setDeliveryConfig({ ...deliveryConfig, STORAGE_KEYS: { ...deliveryConfig.STORAGE_KEYS, elytra: e.target.value } })} />
                <Input label="Key: Rockets" value={deliveryConfig.STORAGE_KEYS?.rocket || 'rocket'} onChange={(e) => setDeliveryConfig({ ...deliveryConfig, STORAGE_KEYS: { ...deliveryConfig.STORAGE_KEYS, rocket: e.target.value } })} />
              </div>
            </div>
          )}

          <Button onClick={handleSaveDeliveryConfig} loading={savingDelivery}>Save Delivery Config</Button>
        </div>
      </SettingsSection>

      <SettingsSection title="Danger Zone" variant="danger" defaultOpen>
        <div className="space-y-3">
          <p className="text-xs text-mdb-text-muted">Force-stop or restart the bot. Use only when the bot is stuck.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" icon={Square} onClick={handleStop} loading={botAction === 'stop'} disabled={!isOnline || botAction !== null}>Force Stop</Button>
            <Button variant="secondary" icon={RefreshCw} onClick={handleRestart} loading={botAction === 'restart'} disabled={!isOnline || botAction !== null}>Restart</Button>
          </div>
        </div>
      </SettingsSection>
    </div>
  );

  return (
    <div className="bot-details-shell flex w-full flex-col overflow-hidden bg-mdb-bg text-mdb-text">
      <a href="#bot-details-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-[calc(env(safe-area-inset-top,0px)+1rem)] focus:z-[100] focus:rounded-lg focus:bg-mdb-primary focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-mdb-on-primary focus:shadow-lg">
        Skip to bot content
      </a>

      {/* MOBILE TOP HEADER with Contextual Dropdown */}
      <header className="bot-details-mobile-header md:hidden fixed inset-x-0 top-0 z-50 flex shrink-0 items-center justify-between border-b border-mdb-border bg-mdb-surface px-4">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <IconButton icon={ArrowLeft} size="sm" onClick={() => navigate(PATHS.bots)} tooltip="Back to bots" />

          {/* Context Switcher Trigger */}
          <div className="relative flex-1 min-w-0">
            <button
              type="button"
              aria-expanded={dropdownOpen}
              aria-label={`${bot.name}, ${TAB_ITEMS.find(t => t.id === activeTab)?.label}. Choose bot section`}
              onClick={() => setDropdownOpen(!dropdownOpen)}
              className="w-full min-w-0 flex items-center gap-2 text-sm font-medium transition-colors hover:bg-mdb-surface-high bg-mdb-surface border border-mdb-border rounded-lg pl-3 pr-2 py-1.5 text-left"
            >
              <span className="min-w-0 flex-1 text-mdb-text-secondary truncate">{bot.name}</span>
              <span className="text-mdb-text-muted shrink-0">/</span>
              <span className="text-mdb-primary flex items-center gap-1.5 shrink-0">
                {TAB_ITEMS.find(t => t.id === activeTab) && (() => {
                  const TabIcon = TAB_ITEMS.find(t => t.id === activeTab).icon;
                  return <TabIcon size={14} className="text-mdb-primary shrink-0" aria-hidden="true" />;
                })()}
                {TAB_ITEMS.find(t => t.id === activeTab)?.mobileLabel || TAB_ITEMS.find(t => t.id === activeTab)?.label}
              </span>
              <ChevronDown size={14} className={`ml-auto text-mdb-text-secondary shrink-0 transition-transform duration-200 ${dropdownOpen ? 'rotate-180' : ''}`} />
            </button>

            {/* OPAQUE DROPDOWN MENU */}
            {dropdownOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setDropdownOpen(false)} />
                <div className="absolute top-full left-1/2 -translate-x-1/2 mt-2 w-56 max-w-[calc(100vw-2rem)] bg-mdb-surface border border-mdb-border rounded-lg shadow-lg z-50 overflow-hidden py-1" role="group" aria-label="Bot sections">
                  {TAB_ITEMS.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={activeTab === id}
                      onClick={() => { setActiveTab(id); setDropdownOpen(false); }}
                      className={`w-full h-11 px-4 flex items-center justify-between text-xs font-medium transition-colors ${
                        activeTab === id
                          ? 'bg-mdb-primary/10 text-mdb-primary border-l-2 border-mdb-primary'
                          : 'text-mdb-text-secondary hover:bg-mdb-surface-high'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <Icon size={16} className={activeTab === id ? 'text-mdb-primary' : 'text-mdb-text-secondary'} />
                        <span>{label}</span>
                      </div>
                      {id === 'delivery' && chests.length > 0 && (
                        <span className="px-1.5 py-0.5 text-[10px] bg-mdb-primary/15 text-mdb-primary rounded-full font-bold">{chests.length}</span>
                      )}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Status Pill & Power Button */}
        <div className="ml-2 flex shrink-0 items-center gap-2">
          <ThemeToggle className="h-9 w-9" />
          <div className="flex items-center gap-1.5 rounded-full border border-mdb-border px-2 py-1 text-[10px] font-medium text-mdb-text-secondary">
            <span className={`h-1.5 w-1.5 rounded-full ${isOnline ? 'bg-mdb-success' : 'bg-mdb-text-muted'}`} aria-hidden="true" />
            {isOnline ? 'Online' : 'Offline'}
          </div>
          <Button
            size="sm"
            variant={isOnline ? 'danger' : 'primary'}
            icon={isOnline ? Square : Play}
            loading={botAction !== null}
            disabled={botAction !== null}
            aria-label={isOnline ? 'Stop bot' : 'Start bot'}
            onClick={isOnline ? handleStop : handleStart}
          />
        </div>
      </header>

      <div className="bot-details-content flex min-h-0 flex-1 overflow-hidden">
        {/* DESKTOP SIDEBAR */}
        <aside className="hidden w-[280px] shrink-0 flex-col border-r border-mdb-border bg-mdb-surface md:flex">
          <div className="flex items-center gap-2 p-4 border-b border-mdb-border">
            <IconButton icon={ArrowLeft} size="sm" onClick={() => navigate(PATHS.bots)} tooltip="Back" />
            <div className="flex-1 min-w-0">
              <div className="font-medium text-sm truncate">{bot.name}</div>
              <div className="font-mono text-xs text-mdb-text-muted">{bot.username}</div>
            </div>
            <ThemeToggle className="h-9 w-9" />
          </div>
          <div className="flex items-center justify-between py-2.5 px-4 border-b border-mdb-border">
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-mdb-surface-high border border-mdb-border-hover rounded-full text-[11px] font-medium text-mdb-text-secondary">
              <span className={`w-2 h-2 rounded-full ${isOnline ? 'bg-mdb-primary' : 'bg-mdb-text-muted'}`}></span>
              {isOnline ? 'ONLINE' : 'OFFLINE'}
            </div>
            {isOnline ? (
              <Button size="sm" variant="danger" icon={Square} loading={botAction === 'stop'} disabled={botAction !== null} onClick={handleStop}>Stop</Button>
            ) : (
              <Button size="sm" variant="primary" icon={Play} loading={botAction === 'start'} disabled={botAction !== null} onClick={handleStart}>Start</Button>
            )}
          </div>
          {isOnline && (
            <div className="py-2.5 px-4 border-b border-mdb-border space-y-1.5">
              {bot.liveStatus?.health != null && <HealthBar value={bot.liveStatus.health} />}
              {bot.liveStatus?.food != null && <FoodBar value={bot.liveStatus.food} />}
              {bot.liveStatus?.position && (
                <div className="text-xs text-mdb-text-muted font-mono">
                  {Math.round(bot.liveStatus.position.x)}, {Math.round(bot.liveStatus.position.y)}, {Math.round(bot.liveStatus.position.z)}
                </div>
              )}
            </div>
          )}
          <nav className="flex-1 overflow-y-auto py-2" aria-label="Bot sections">
            {TAB_ITEMS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={activeTab === id}
                className={`flex min-h-[44px] w-full items-center gap-2.5 border-l-2 px-4 py-2 text-left text-sm transition-colors ${
                  activeTab === id
                    ? 'border-mdb-primary bg-mdb-primary-light text-mdb-primary font-medium'
                    : 'border-transparent text-mdb-text-secondary hover:bg-mdb-surface-high hover:text-mdb-text'
                }`}
                onClick={() => setActiveTab(id)}
              >
                <Icon size={16} className={activeTab === id ? 'text-mdb-primary' : 'text-mdb-text-secondary'} />
                <span>{label}</span>
                {id === 'delivery' && chests.length > 0 && (
                  <span className="ml-auto bg-mdb-primary/15 text-mdb-primary text-[10px] font-mono px-1.5 py-0.5 rounded-full">{chests.length}</span>
                )}
              </button>
            ))}
          </nav>
          <div className="py-2 px-4 border-t border-mdb-border">
            <Button variant="ghost" size="sm" icon={RefreshCw} onClick={loadBotData} className="w-full">Refresh</Button>
          </div>
        </aside>

        {/* CONTENT AREA */}
        <main id="bot-details-content" tabIndex={-1} className="bot-details-main min-h-0 flex-1 overflow-y-auto p-3 focus:outline-none md:p-6">
          {activeTab === 'console' && renderConsole()}
          {activeTab === 'delivery' && renderDelivery()}
          {activeTab === 'inventory' && renderInventory()}
          {activeTab === 'whitelist' && renderWhitelist()}
          {activeTab === 'settings' && renderSettings()}
        </main>
      </div>

      {/* MOBILE BOTTOM NAV - only visible on mobile, not on BotDetail */}
      {/* BottomNav is handled by Layout - hidden on BotDetail */}

      {deliverChest && (
        <DeliverModal
          isOpen={!!deliverChest}
          onClose={() => setDeliverChest(null)}
          botId={botId}
          chestName={deliverChest.name}
          onDeliverSuccess={loadBotData}
        />
      )}
    </div>
  );
}

/* Collapsible settings section */
function SettingsSection({ title, variant = 'default', defaultOpen = true, children }) {
  const [open, setOpen] = useState(defaultOpen);
  const isDanger = variant === 'danger';

  return (
    <Card>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`flex w-full items-center justify-between px-5 py-4 text-left transition-colors hover:bg-mdb-surface-high ${open ? 'border-b border-mdb-border' : ''}`}
      >
        <h3 className={`text-sm font-semibold ${isDanger ? 'text-mdb-error' : 'text-mdb-text'}`}>{title}</h3>
        {open ? <ChevronDown size={16} className="text-mdb-text-muted" /> : <ChevronRight size={16} className="text-mdb-text-muted" />}
      </button>
      {open && <div className="p-5">{children}</div>}
    </Card>
  );
}