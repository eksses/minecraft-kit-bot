function MeterBar({ label, value, max = 20 }) {
  const numericValue = Number(value);
  const numericMax = Number(max);
  const safeMax = Number.isFinite(numericMax) && numericMax > 0 ? numericMax : 20;
  const safeValue = Number.isFinite(numericValue) ? Math.max(0, Math.min(safeMax, numericValue)) : 0;
  const pct = Math.round((safeValue / safeMax) * 100);
  const color = pct > 60 ? 'bg-mdb-success' : pct > 30 ? 'bg-mdb-warning' : 'bg-mdb-error';

  return (
    <div className="flex items-center gap-2">
      <div
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-mdb-surface-high"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-valuenow={safeValue}
        aria-valuetext={`${safeValue} of ${safeMax}`}
      >
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-6 text-right text-[10px] text-mdb-text-muted">{value}</span>
    </div>
  );
}

export function HealthBar({ value, max = 20 }) {
  return <MeterBar label="Health" value={value} max={max} />;
}

export function FoodBar({ value, max = 20 }) {
  return <MeterBar label="Food" value={value} max={max} />;
}

export function LiveStatusDot({ status }) {
  const normalizedStatus = String(status || '').toUpperCase();
  const isOnline = ['ONLINE', 'IDLE', 'COMPLETED'].includes(normalizedStatus);
  const isWorking = ['CONNECTING', 'WORKING', 'ON_DELIVERY', 'ACTIVE', 'IN_PROGRESS', 'LOCKED', 'BUSY'].includes(normalizedStatus);
  const isError = ['ERROR', 'FAILED'].includes(normalizedStatus);
  const color = isOnline ? 'bg-mdb-success' : isWorking ? 'bg-mdb-warning' : isError ? 'bg-mdb-error' : 'bg-mdb-text-muted';

  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${color}`} aria-hidden="true" />;
}

export function StatusBadge({ status, className = '' }) {
  const normalizedStatus = String(status || 'UNKNOWN').toUpperCase();
  const map = {
    IDLE: 'success', ONLINE: 'success', COMPLETED: 'success',
    CONNECTING: 'warning', WORKING: 'warning', ON_DELIVERY: 'warning', ACTIVE: 'warning', IN_PROGRESS: 'warning', LOCKED: 'warning', BUSY: 'warning', PENDING: 'info',
    ERROR: 'error', FAILED: 'error',
    OFFLINE: 'default',
  };
  const labels = {
    IDLE: 'Online', ONLINE: 'Online', COMPLETED: 'Completed', CONNECTING: 'Connecting',
    WORKING: 'Working', ON_DELIVERY: 'Delivering', ACTIVE: 'Active', IN_PROGRESS: 'In progress',
    PENDING: 'Pending', BUSY: 'Busy', ERROR: 'Error', FAILED: 'Failed', OFFLINE: 'Offline',
  };
  const variant = map[normalizedStatus] || 'default';
  const label = labels[normalizedStatus] || normalizedStatus.toLowerCase().replace(/(^|_)\w/g, (part) => part.replace('_', ' ').toUpperCase());
  const variants = {
    default: 'bg-mdb-surface-high text-mdb-text-secondary',
    success: 'bg-mdb-success/15 text-mdb-success',
    error: 'bg-mdb-error/15 text-mdb-error',
    warning: 'bg-mdb-warning/15 text-mdb-warning',
    info: 'bg-mdb-primary/15 text-mdb-primary',
  };

  return (
    <span className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-[11px] font-semibold ${variants[variant]} ${className}`}>
      <LiveStatusDot status={normalizedStatus} />
      {label}
    </span>
  );
}
