import { useState, useEffect, useRef } from 'react';
import { Navigation, Zap, Compass, ShieldCheck } from 'lucide-react';
import { api } from '@/services/apiClient';
import { useToast } from './ToastContainer';
import {
  Modal, Input, Button, Badge, Toggle
} from './ui';

export default function DeliverModal({ isOpen, onClose, chestName, botId, onDeliverSuccess }) {
  const [username, setUsername] = useState('');
  const [count, setCount] = useState('1');
  const [targetX, setTargetX] = useState('');
  const [targetZ, setTargetZ] = useState('');
  const [useCustomCoords, setUseCustomCoords] = useState(false);
  const [deliveryConfig, setDeliveryConfig] = useState(null);
  const [loading, setLoading] = useState(false);
  const settingsRequestRef = useRef(0);
  const { addToast } = useToast();

  useEffect(() => {
    if (!isOpen) return undefined;
    const requestId = ++settingsRequestRef.current;
    setUsername('');
    setCount('1');
    setTargetX('');
    setTargetZ('');
    setUseCustomCoords(false);
    setDeliveryConfig(null);

    api.deliveries.getSettings()
      .then((config) => {
        if (requestId !== settingsRequestRef.current) return;
        setDeliveryConfig(config);
        if (config?.TARGET_COORD_MODE === 'USER') setUseCustomCoords(true);
      })
      .catch(() => {});

    return () => { settingsRequestRef.current += 1; };
  }, [isOpen]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    const quantity = Number(count);
    if (!username.trim()) {
      addToast({ type: 'error', title: 'Enter a Minecraft username' });
      return;
    }
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      addToast({ type: 'error', title: 'Enter a whole-number quantity of at least 1' });
      return;
    }

    const options = {};
    const hasAnyCoordinate = targetX !== '' || targetZ !== '';
    if (useCustomCoords && hasAnyCoordinate) {
      if (targetX === '' || targetZ === '') {
        addToast({ type: 'error', title: 'Enter both target coordinates' });
        return;
      }
      const x = Number(targetX);
      const z = Number(targetZ);
      const maxWorldCoordinate = 29999984;
      if (!Number.isInteger(x) || !Number.isInteger(z) || Math.abs(x) > maxWorldCoordinate || Math.abs(z) > maxWorldCoordinate) {
        addToast({ type: 'error', title: 'Enter valid whole-number X and Z coordinates' });
        return;
      }
      options.targetX = x;
      options.targetZ = z;
      options.hasExplicitCoords = true;
    }

    setLoading(true);
    try {
      await api.deliveries.orderKit(botId, chestName, quantity, username.trim(), options);
      addToast({ type: 'success', title: `Delivery started for ${username.trim()} (${chestName})` });
      if (onDeliverSuccess) onDeliverSuccess();
      onClose();
    } catch (error) {
      addToast({ type: 'error', title: error.message || 'Failed to start delivery' });
    } finally {
      setLoading(false);
    }
  };

  const deliveryMode = deliveryConfig?.DELIVERY_MODE || 'TPA';
  const coordMode = deliveryConfig?.TARGET_COORD_MODE || 'USER';

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Deliver Item" size="md">
      <p className="text-xs text-mdb-text-muted mb-5">{chestName}</p>

      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="grid grid-cols-2 gap-4 p-3 bg-mdb-bg rounded-lg border border-mdb-border">
          <div className="flex items-center gap-2">
            <Zap size={14} className={deliveryMode === 'ELYTRA' ? 'text-mdb-warning' : 'text-mdb-primary'} />
            <div>
              <span className="text-[11px] text-mdb-text-muted block">Transport</span>
              <Badge variant={deliveryMode === 'ELYTRA' ? 'warning' : 'info'} size="sm">
                {deliveryMode === 'ELYTRA' ? 'Elytra Flight' : 'TPA'}
              </Badge>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Compass size={14} className="text-mdb-success" />
            <div>
              <span className="text-[11px] text-mdb-text-muted block">Coord Mode</span>
              <Badge variant="success" size="sm">
                {coordMode === 'RANDOM_REGION' ? 'Random Region' : 'User Input'}
              </Badge>
            </div>
          </div>
        </div>

        <Input
          label="Minecraft Username *"
          required
          autoFocus
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="e.g. Notch or PlayerName"
        />

        <Input
          label="Quantity / Kit Count"
          type="number"
          inputMode="numeric"
          step="1"
          required
          min="1"
          value={count}
          onChange={(e) => setCount(e.target.value)}
        />

        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-medium text-mdb-text-secondary flex items-center gap-2">
              <Navigation size={12} className="text-mdb-primary" />
              Custom Coordinates
            </label>
            <Toggle
              checked={useCustomCoords}
              onChange={setUseCustomCoords}
              label={useCustomCoords ? 'Hide' : 'Specify'}
            />
          </div>

          {useCustomCoords ? (
            <div className="grid grid-cols-2 gap-4 p-3 bg-mdb-bg rounded-lg border border-mdb-border">
              <Input
                label="Target X"
                type="number"
                step="1"
                min="-29999984"
                max="29999984"
                value={targetX}
                onChange={(e) => setTargetX(e.target.value)}
                placeholder="e.g. 1500"
              />
              <Input
                label="Target Z"
                type="number"
                step="1"
                min="-29999984"
                max="29999984"
                value={targetZ}
                onChange={(e) => setTargetZ(e.target.value)}
                placeholder="e.g. -2300"
              />
              <p className="col-span-2 text-[11px] text-mdb-text-muted flex items-center gap-1 mt-1">
                <ShieldCheck size={12} className="text-mdb-success shrink-0" />
                {targetX !== '' && targetZ !== ''
                  ? `Bot will deliver to (${targetX}, ${targetZ})`
                  : 'In USER mode, bot will whisper player for coords.'}
              </p>
            </div>
          ) : (
            <p className="text-[11px] text-mdb-text-muted italic">
              {deliveryMode === 'ELYTRA' && coordMode === 'USER'
                ? 'Bot will whisper the target player for delivery coordinates.'
                : 'Coordinates are resolved automatically from your delivery settings.'}
            </p>
          )}
        </div>

        <div className="pt-4 flex gap-4 border-t border-mdb-border">
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            loading={loading}
            disabled={!username.trim()}
            data-analytics-action="deliveries.create"
            className="flex-1"
          >
            Dispatch
          </Button>
        </div>
      </form>
    </Modal>
  );
}
