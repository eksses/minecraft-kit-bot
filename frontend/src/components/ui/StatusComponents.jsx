export function HealthBar({ value, max = 20 }) {
  const pct = Math.round((value / max) * 100);
  const color = pct > 60 ? 'bg-mdb-success' : pct > 30 ? 'bg-mdb-warning' : 'bg-mdb-error';
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 overflow-hidden rounded-full bg-mdb-surface-high">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-6 text-right text-[10px] text-mdb-text-muted">{value}</span>
    </div>
  );
}

export function FoodBar({ value, max = 20 }) {
  const pct = Math.round((value / max) * 100);
  const color = pct > 60 ? 'bg-mdb-success' : pct > 30 ? 'bg-mdb-warning' : 'bg-mdb-error';
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 overflow-hidden rounded-full bg-mdb-surface-high">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-6 text-right text-[10px] text-mdb-text-muted">{value}</span>
    </div>
  );
}

export function LiveStatusDot({ status }) {
  const isOnline = ['ONLINE', 'IDLE', 'COMPLETED'].includes(status);
  const isWorking = ['CONNECTING', 'WORKING', 'ON_DELIVERY', 'ACTIVE', 'IN_PROGRESS'].includes(status);
  const isError = ['BUSY', 'ERROR', 'FAILED'].includes(status);
  const color = isOnline ? 'bg-mdb-success' : isWorking ? 'bg-mdb-warning' : isError ? 'bg-mdb-error' : 'bg-mdb-text-muted';

  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${color}`} aria-hidden="true" />;
}

export function StatusBadge({ status, className = '' }) {
  const map = {
    IDLE: 'success', ONLINE: 'success', COMPLETED: 'success',
    CONNECTING: 'warning', WORKING: 'warning', ON_DELIVERY: 'warning', ACTIVE: 'warning', IN_PROGRESS: 'warning', PENDING: 'info',
    BUSY: 'error', ERROR: 'error', FAILED: 'error',
    OFFLINE: 'default',
  };
  const variant = map[status] || 'default';
  const variants = {
    default: 'bg-mdb-surface-high text-mdb-text-secondary',
    success: 'bg-mdb-success/15 text-mdb-success',
    error: 'bg-mdb-error/15 text-mdb-error',
    warning: 'bg-mdb-warning/15 text-mdb-warning',
    info: 'bg-mdb-primary/15 text-mdb-primary',
  };

  return (
    <span className={`inline-flex items-center gap-2 rounded-full px-2.5 py-0.5 text-xs font-medium ${variants[variant]} ${className}`}>
      <LiveStatusDot status={status} />
      {status}
    </span>
  );
}
