import { useState, useEffect, useRef, useCallback, useId, Fragment } from 'react';
import { X, Search, Copy, Check, ChevronRight, ChevronDown } from 'lucide-react';
import { HealthBar, FoodBar, LiveStatusDot, StatusBadge } from './StatusComponents';

/* ─── Button ─── */
export function Button({
  as: Component = 'button',
  type = 'button',
  variant = 'primary',
  size = 'md',
  icon: iconProp,
  loading,
  disabled,
  className = '',
  children,
  ...props
}) {
  const base = 'inline-flex items-center justify-center rounded-lg font-semibold transition-colors duration-150 select-none shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mdb-primary focus-visible:ring-offset-2 focus-visible:ring-offset-mdb-bg';
  const sizes = {
    sm: 'h-11 min-h-[44px] px-3.5 text-xs gap-2',
    md: 'h-11 min-h-[44px] px-4 text-sm gap-2',
    lg: 'h-12 min-h-[48px] px-6 text-sm font-semibold gap-2',
  };
  const iconOnlyWidths = { sm: 'w-11 px-0 aspect-square', md: 'w-11 px-0 aspect-square', lg: 'w-12 px-0 aspect-square' };
  const iconSizes = { sm: 14, md: 16, lg: 18 };
  const variants = {
    primary: 'bg-mdb-primary text-mdb-on-primary hover:bg-mdb-primary-hover',
    secondary: 'border border-mdb-border bg-mdb-surface text-mdb-text-secondary hover:bg-mdb-surface-high hover:text-mdb-text hover:border-mdb-border-hover',
    ghost: 'text-mdb-text-secondary hover:text-mdb-text hover:bg-mdb-surface-high',
    danger: 'border border-mdb-error/20 bg-mdb-error/10 text-mdb-error hover:bg-mdb-error hover:text-mdb-on-error',
    success: 'border border-mdb-success/20 bg-mdb-success/10 text-mdb-success hover:bg-mdb-success hover:text-mdb-on-success',
  };
  const disabledCls = disabled || loading ? 'opacity-50 cursor-not-allowed pointer-events-none active:scale-100' : '';
  const iconOnly = iconProp && !children;

  const renderIcon = () => {
    if (!iconProp) return null;
    if (typeof iconProp === 'function' || (typeof iconProp === 'object' && iconProp.render)) {
      const IconComponent = iconProp;
      return <IconComponent size={iconSizes[size]} className="shrink-0" />;
    }
    return <span className="flex shrink-0 items-center justify-center">{iconProp}</span>;
  };

  return (
    <Component
      type={Component === 'button' ? type : undefined}
      className={`${base} ${sizes[size]} ${variants[variant]} ${disabledCls} ${iconOnly ? iconOnlyWidths[size] : ''} ${className}`}
      disabled={Component === 'button' ? (disabled || loading) : undefined}
      {...props}
      aria-disabled={Component !== 'button' && (disabled || loading) ? true : undefined}
      aria-busy={loading || undefined}
      tabIndex={Component !== 'button' && (disabled || loading) ? -1 : props.tabIndex}
      onClick={(event) => {
        if (disabled || loading) {
          event.preventDefault();
          return;
        }
        props.onClick?.(event);
      }}
    >
      {loading ? (
        <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
      ) : (
        renderIcon()
      )}
      {children}
    </Component>
  );
}

/* ─── IconButton ─── */
export function IconButton({ icon: Icon, size = 'md', tooltip, loading = false, disabled = false, className = '', 'aria-label': ariaLabel, ...props }) {
  const iconSizes = { sm: 16, md: 18, lg: 20 };

  return (
    <Tooltip content={tooltip}>
      <button
        type="button"
        disabled={disabled || loading}
        aria-label={ariaLabel || tooltip || 'Action'}
        aria-busy={loading || undefined}
        title={tooltip}
        className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-mdb-text-secondary transition-colors hover:bg-mdb-surface-high hover:text-mdb-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mdb-primary focus-visible:ring-offset-2 focus-visible:ring-offset-mdb-bg disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
        {...props}
      >
        <Icon size={iconSizes[size]} className={loading ? 'animate-spin' : undefined} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}

/* ─── Input ─── */
export function Input({ label, error, helperText, icon: Icon, size = 'md', className = '', id: idProp, 'aria-describedby': describedByProp, ...props }) {
  const generatedId = useId();
  const inputId = idProp || generatedId;
  const errorId = error ? `${inputId}-error` : undefined;
  const helperId = !error && helperText ? `${inputId}-help` : undefined;
  const describedBy = [describedByProp, errorId, helperId].filter(Boolean).join(' ') || undefined;
  const h = size === 'lg' ? 'h-12' : 'min-h-[48px] h-12';
  const focus = error
    ? 'border-mdb-error ring-2 ring-mdb-error/20'
    : 'border-mdb-border focus:border-mdb-primary focus:ring-2 focus:ring-mdb-primary/20';

  return (
    <div className={className}>
      {label && <label htmlFor={inputId} className="mb-1.5 block text-xs font-semibold text-mdb-text-secondary">{label}</label>}
      <div className="relative">
        {Icon && <Icon size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mdb-text-muted" aria-hidden="true" />}
        <input
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`w-full rounded-xl border bg-mdb-bg px-3.5 ${Icon ? 'pl-11' : ''} ${h} text-sm text-mdb-text outline-none transition-colors placeholder:text-mdb-text-muted ${focus}`}
          {...props}
        />
      </div>
      {error && <p id={errorId} className="mt-1 text-xs text-mdb-error">{error}</p>}
      {!error && helperText && <p id={helperId} className="mt-1 text-xs text-mdb-text-muted">{helperText}</p>}
    </div>
  );
}

/* ─── Select ─── */
export function Select({ label, options = [], size = 'md', className = '', id: idProp, 'aria-describedby': describedBy, ...props }) {
  const generatedId = useId();
  const selectId = idProp || generatedId;
  const h = size === 'lg' ? 'h-12' : 'min-h-[48px] h-12';

  return (
    <div className={className}>
      {label && <label htmlFor={selectId} className="mb-1.5 block text-xs font-semibold text-mdb-text-secondary">{label}</label>}
      <select
        id={selectId}
        aria-describedby={describedBy}
        className={`w-full rounded-xl border border-mdb-border bg-mdb-surface px-3.5 ${h} text-sm text-mdb-text outline-none transition-colors focus:border-mdb-primary focus:ring-2 focus:ring-mdb-primary/20 appearance-none cursor-pointer`}
        {...props}
      >
        {options.map(o => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </div>
  );
}

/* ─── Card ─── */
export function Card({ variant = 'default', padding = 'md', className = '', children }) {
  const pads = { none: '', sm: 'p-4', md: 'p-4 sm:p-5', lg: 'p-5 sm:p-7' };
  const variants = {
    default: 'bg-mdb-surface rounded-xl border border-mdb-border',
    highlighted: 'bg-mdb-surface rounded-xl border border-mdb-primary/25',
    flat: 'bg-mdb-surface rounded-xl',
  };

  return (
    <div className={`${variants[variant]} ${pads[padding]} ${className}`}>
      {children}
    </div>
  );
}

/* ─── CardHeader ─── */
export function CardHeader({ title, subtitle, action, className = '' }) {
  return (
    <div className={`flex flex-col gap-3 border-b border-mdb-border px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 ${className}`}>
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-mdb-text">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-mdb-text-muted">{subtitle}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2 sm:ml-auto">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, description, icon: Icon, actions, className = '' }) {
  return (
    <header className={`flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${className}`}>
      <div className="flex min-w-0 items-center gap-3">
        {Icon && <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-mdb-border bg-mdb-surface text-mdb-text-secondary"><Icon size={18} strokeWidth={1.8} aria-hidden="true" /></span>}
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-mdb-text sm:text-2xl">{title}</h1>
          {description && <p className="mt-0.5 text-xs text-mdb-text-muted sm:text-sm">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2 self-end sm:self-auto">{actions}</div>}
    </header>
  );
}

/* ─── StatCard ─── */
export function StatCard({ label, value, icon: Icon, trend, color = 'default', className = '' }) {
  const colors = {
    default: 'text-mdb-text',
    success: 'text-mdb-success',
    warning: 'text-mdb-warning',
    error: 'text-mdb-error',
  };
  const iconColors = {
    default: 'text-mdb-text-muted',
    success: 'text-mdb-success',
    warning: 'text-mdb-warning',
    error: 'text-mdb-error',
  };
  const trendIcons = { up: '↑', down: '↓', neutral: '—' };
  const trendColors = { up: 'text-mdb-success', down: 'text-mdb-error', neutral: 'text-mdb-text-muted' };

  return (
    <div className={`rounded-xl border border-mdb-border bg-mdb-surface p-4 sm:p-5 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold text-mdb-text-muted sm:text-xs">{label}</p>
        {Icon && <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-mdb-surface-high ${iconColors[color]}`}><Icon size={18} aria-hidden="true" /></span>}
      </div>
      <p className={`mt-2 text-2xl font-bold tracking-tight sm:text-3xl ${colors[color]}`}>{value}</p>
      {trend && (
        <span className={`text-xs font-medium mt-1 inline-flex items-center gap-0.5 ${trendColors[trend]}`}>
          {trendIcons[trend]} {trend}
        </span>
      )}
    </div>
  );
}

/* ─── Badge ─── */
export function Badge({ variant = 'default', size = 'sm', dot, className = '', children }) {
  const variants = {
    default: 'bg-mdb-surface-high text-mdb-text-secondary',
    success: 'bg-mdb-success-light text-mdb-success',
    error: 'bg-mdb-error-light text-mdb-error',
    warning: 'bg-mdb-warning-light text-mdb-warning',
    info: 'bg-mdb-primary-light text-mdb-primary',
  };
  const sizes = { sm: 'text-[11px]', md: 'text-xs' };
  const dotColor = {
    default: 'bg-mdb-text-muted',
    success: 'bg-mdb-success',
    error: 'bg-mdb-error',
    warning: 'bg-mdb-warning',
    info: 'bg-mdb-primary',
  };

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold ${variants[variant]} ${sizes[size]} ${className}`}>
      {dot && <span className={`w-1.5 h-1.5 rounded-full ${dotColor[variant]}`} aria-hidden="true" />}
      {children}
    </span>
  );
}

/* ─── StatusBadge & LiveStatusDot ─── */
export { StatusBadge, LiveStatusDot };

/* ─── Tabs ─── */
export function Tabs({ items = [], value, onChange, variant = 'underline', ariaLabel = 'Options', className = '' }) {
  if (variant === 'pills' || variant === 'segmented') {
    const bg = variant === 'segmented' ? 'bg-mdb-surface-high' : 'bg-mdb-surface border border-mdb-border';
    return (
      <div className={`max-w-full overflow-x-auto ${className}`}>
        <div className={`flex min-w-max gap-1 rounded-xl p-1 sm:min-w-0 sm:w-full ${bg}`} role="group" aria-label={ariaLabel}>
          {items.map(item => (
            <button
              type="button"
              key={item.id}
              aria-pressed={value === item.id}
              onClick={() => onChange(item.id)}
              className={`flex min-h-[48px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition-colors sm:flex-1 sm:px-4 ${
                value === item.id
                  ? (variant === 'segmented' ? 'bg-mdb-surface text-mdb-text shadow-sm' : 'bg-mdb-primary-light text-mdb-primary shadow-sm')
                  : 'text-mdb-text-muted hover:bg-mdb-surface-low hover:text-mdb-text'
              }`}
            >
              {item.icon && <item.icon size={16} />}
              {item.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className={`max-w-full overflow-x-auto ${className}`}>
      <div className="flex min-w-max gap-1 border-b border-mdb-border sm:min-w-0" role="group" aria-label={ariaLabel}>
        {items.map(item => (
          <button
            type="button"
            key={item.id}
            aria-pressed={value === item.id}
            onClick={() => onChange(item.id)}
            className={`-mb-px flex min-h-[48px] shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold transition-colors sm:px-4 ${
              value === item.id
                ? 'border-mdb-primary text-mdb-primary'
                : 'border-transparent text-mdb-text-muted hover:text-mdb-text'
            }`}
          >
            {item.icon && <item.icon size={16} />}
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ─── TabPanel ─── */
export function TabPanel({ tabId, activeTab, children, className = '' }) {
  if (tabId !== activeTab) return null;
  return <div role="tabpanel" className={className}>{children}</div>;
}

/* ─── EmptyState ─── */
export function EmptyState({ icon: Icon, title, description, action, className = '' }) {
  return (
    <div className={`flex flex-col items-center justify-center px-4 py-12 text-center sm:py-16 ${className}`}>
      {Icon && <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-mdb-border bg-mdb-surface text-mdb-text-secondary" aria-hidden="true"><Icon size={22} strokeWidth={1.8} /></span>}
      <h3 className="mt-4 text-base font-semibold text-mdb-text">{title}</h3>
      <p className="mt-1 max-w-xs text-sm text-mdb-text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ─── LoadingState ─── */
export function LoadingState({ variant = 'spinner', text, size = 'md', className = '' }) {
  if (variant === 'skeleton') {
    return (
      <div className={`space-y-3 ${className}`} aria-hidden="true">
        {['78%', '92%', '64%'].map((width, i) => (
          <div key={i} className="h-4 animate-pulse rounded-lg bg-mdb-surface-high" style={{ width }} />
        ))}
      </div>
    );
  }

  if (variant === 'text') {
    return (
      <div className={`flex items-center gap-2 text-sm text-mdb-text-muted ${className}`} role="status" aria-live="polite">
        <Spinner size={size} />
        {text && <span>{text}</span>}
      </div>
    );
  }

  return (
    <div className={`flex flex-col items-center justify-center py-12 ${className}`} role="status" aria-live="polite">
      <Spinner size={size} />
      {text && <p className="mt-3 text-sm text-mdb-text-muted">{text}</p>}
    </div>
  );
}

export function useDialogA11y(isOpen, onClose, panelRef) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return undefined;

    const panel = panelRef.current;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    document.body.style.overflow = 'hidden';

    const getFocusable = () => Array.from(panel?.querySelectorAll(focusableSelector) || [])
      .filter((element) => !element.closest('[hidden], [aria-hidden="true"]') && element.getClientRects().length > 0);

    const focusFrame = window.requestAnimationFrame(() => {
      const focusable = getFocusable();
      const firstField = focusable.find((element) => element.matches('[data-autofocus], input:not([disabled]), select:not([disabled]), textarea:not([disabled])'));
      (firstField || focusable[0] || panel)?.focus({ preventScroll: true });
    });

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = getFocusable();
      if (focusable.length === 0) {
        event.preventDefault();
        panel?.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!panel?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [isOpen, panelRef]);
}

/* ─── Modal ─── */
export function Modal({ isOpen, onClose, title, size = 'md', children }) {
  const panelRef = useRef(null);
  const titleId = useId();
  useDialogA11y(isOpen, onClose, panelRef);

  if (!isOpen) return null;

  const widths = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-lg', full: 'max-w-2xl' };

  return (
    <div className="safe-overlay-root fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-mdb-text/20 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        className={`modal-panel-safe relative max-h-[calc(100dvh-env(safe-area-inset-top,0px)-8px)] w-full overflow-y-auto rounded-t-xl border border-mdb-border bg-mdb-surface shadow-xl animate-fade-in focus:outline-none sm:max-h-[92dvh] sm:rounded-xl ${widths[size]}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 border-b border-mdb-border bg-mdb-surface px-4 py-4 sm:px-6">
          <h2 id={titleId} className="text-base font-bold text-mdb-text">{title}</h2>
          <IconButton icon={X} size="sm" onClick={onClose} aria-label="Close dialog" />
        </div>
        <div className="p-4 sm:p-6">{children}</div>
      </div>
    </div>
  );
}

/* ─── Drawer ─── */
export function Drawer({ isOpen, onClose, title, side = 'right', children }) {
  const panelRef = useRef(null);
  const titleId = useId();
  useDialogA11y(isOpen, onClose, panelRef);

  if (!isOpen) return null;

  const pos = side === 'left' ? 'left-0 sm:rounded-r-2xl' : 'right-0 sm:rounded-l-2xl';

  return (
    <div className="safe-drawer-root fixed inset-0 z-50 flex items-end justify-center sm:items-stretch sm:justify-end">
      <div className="absolute inset-0 bg-mdb-text/20 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        className={`relative flex h-[92dvh] max-h-[calc(100dvh-env(safe-area-inset-top,0px)-8px)] w-full flex-col overflow-hidden rounded-t-xl border border-mdb-border bg-mdb-surface shadow-xl animate-slide-in-right focus:outline-none sm:h-full sm:max-h-none sm:max-w-md sm:rounded-none ${pos}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="flex items-center justify-between gap-3 border-b border-mdb-border px-4 py-4 sm:px-6">
          <h2 id={titleId} className="text-base font-bold text-mdb-text">{title}</h2>
          <IconButton icon={X} size="sm" onClick={onClose} aria-label="Close dialog" />
        </div>
        <div className="drawer-scroll-area flex-1 overflow-y-auto p-4 sm:p-6">{children}</div>
      </div>
    </div>
  );
}

/* ─── FormGroup ─── */
export function FormGroup({ label, error, required, className = '', children }) {
  return (
    <div className={className}>
      {label && (
        <label className="text-xs font-medium text-mdb-text-secondary mb-1.5 block">
          {label} {required && <span className="text-mdb-error">*</span>}
        </label>
      )}
      {children}
      {error && <p className="text-xs text-mdb-error mt-1">{error}</p>}
    </div>
  );
}

/* ─── FormRow ─── */
export function FormRow({ gap = 'md', className = '', children }) {
  const gaps = { sm: 'gap-2', md: 'gap-4', lg: 'gap-6' };
  return <div className={`grid grid-cols-1 sm:grid-cols-2 ${gaps[gap]} ${className}`}>{children}</div>;
}

/* ─── Divider ─── */
export function Divider({ vertical, className = '' }) {
  return vertical
    ? <div className={`w-px h-6 bg-mdb-border ${className}`} aria-hidden="true" />
    : <hr className={`border-t border-mdb-border ${className}`} aria-hidden="true" />;
}

/* ─── Spinner ─── */
export function Spinner({ size = 'md', className = '' }) {
  const sizes = { sm: 'h-4 w-4', md: 'h-6 w-6', lg: 'h-8 w-8' };
  return <span className={`inline-block border-2 border-mdb-border border-t-mdb-primary rounded-full animate-spin ${sizes[size]} ${className}`} aria-label="Loading" role="status" />;
}

/* ─── Avatar ─── */
export function Avatar({ src, name, size = 'md', className = '' }) {
  const sizes = { sm: 'h-8 w-8 text-xs', md: 'h-10 w-10 text-sm', lg: 'h-12 w-12 text-base' };
  const initial = name ? name.charAt(0).toUpperCase() : '?';

  if (src) {
    return <img src={src} alt={name || ''} loading="lazy" className={`${sizes[size]} aspect-square rounded-full object-cover ${className}`} />;
  }

  return (
    <div
      className={`${sizes[size]} rounded-full bg-mdb-surface-high text-mdb-text-muted font-medium flex items-center justify-center ${className}`}
      aria-label={name}
    >
      {initial}
    </div>
  );
}

/* ─── Tooltip ─── */
export function Tooltip({ content, children, side = 'top' }) {
  const [show, setShow] = useState(false);
  const ref = useRef(null);

  const positions = {
    top: 'bottom-full left-1/2 -translate-x-1/2 mb-2',
    bottom: 'top-full left-1/2 -translate-x-1/2 mt-2',
    left: 'right-full top-1/2 -translate-y-1/2 mr-2',
    right: 'left-full top-1/2 -translate-y-1/2 ml-2',
  };

  if (!content) return children;

  return (
    <span
      ref={ref}
      className="relative inline-flex"
      onMouseEnter={() => setShow(true)}
      onMouseLeave={() => setShow(false)}
      onFocus={() => setShow(true)}
      onBlur={() => setShow(false)}
    >
      {children}
      {show && (
        <span
          role="tooltip"
          className={`absolute ${positions[side]} z-50 px-3 py-1 rounded-lg bg-mdb-surface-highest text-xs text-mdb-text shadow-sm border border-mdb-border whitespace-nowrap pointer-events-none`}
        >
          {content}
        </span>
      )}
    </span>
  );
}

/* ═══════════════════════════════════════════════
   NEW COMPONENTS
   ═══════════════════════════════════════════════ */

/* ─── Dropdown ─── */
export function Dropdown({ trigger, items = [], align = 'left', className = '' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    document.addEventListener('keydown', handler);
    return () => {
      document.removeEventListener('mousedown', handler);
      document.removeEventListener('keydown', handler);
    };
  }, [open]);

  const alignCls = align === 'right' ? 'right-0' : 'left-0';

  return (
    <div className={`relative inline-flex ${className}`} ref={ref}>
      <div onClick={() => setOpen(o => !o)}>{trigger}</div>
      {open && (
        <div className={`absolute top-full mt-1 z-50 ${alignCls} bg-mdb-surface rounded-lg border border-mdb-border shadow-sm py-1 min-w-[180px]`}>
          {items.map((item, i) => {
            if (item.divider) return <div key={i} className="border-t border-mdb-border my-1" />;
            return (
              <button
                key={i}
                onClick={() => { item.onClick?.(); setOpen(false); }}
                disabled={item.disabled}
                className={`w-full px-3 py-2 text-sm flex items-center gap-2 transition-colors ${
                  item.danger
                    ? 'text-mdb-error hover:bg-mdb-error-light'
                    : 'text-mdb-text-secondary hover:bg-mdb-surface-high hover:text-mdb-text'
                } ${item.disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
              >
                {item.icon && <item.icon size={16} />}
                {item.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ─── Toggle ─── */
export function Toggle({ checked, onChange, label, disabled, className = '' }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label || 'Toggle setting'}
      disabled={disabled}
      onClick={() => onChange?.(!checked)}
      className={`inline-flex min-h-[48px] min-w-[48px] items-center gap-2 rounded-xl text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mdb-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      <span className={`relative h-5 w-10 shrink-0 rounded-full transition-colors ${checked ? 'bg-mdb-success' : 'bg-mdb-surface-high'}`} aria-hidden="true">
        <span className={`absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${checked ? 'translate-x-5' : 'translate-x-0.5'}`} />
      </span>
      {label && <span className="text-sm text-mdb-text-secondary">{label}</span>}
    </button>
  );
}

/* ─── SearchInput ─── */
export function SearchInput({ value, onChange, placeholder = 'Search...', label, id: idProp, className = '', ...props }) {
  const generatedId = useId();
  const inputId = idProp || generatedId;

  return (
    <div className={`relative ${className}`}>
      <label htmlFor={inputId} className="sr-only">{label || placeholder || 'Search'}</label>
      <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mdb-text-muted" aria-hidden="true" />
      <input
        id={inputId}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="min-h-[48px] h-12 w-full rounded-xl border border-mdb-border bg-mdb-bg pl-10 pr-12 text-sm text-mdb-text outline-none transition-colors placeholder:text-mdb-text-muted focus:border-mdb-primary focus:ring-2 focus:ring-mdb-primary/20 [&::-webkit-search-cancel-button]:appearance-none"
        {...props}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-mdb-text-muted transition-colors hover:bg-mdb-surface-high hover:text-mdb-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mdb-primary"
        >
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/* ─── Table ─── */
export function Table({ columns = [], data = [], onRowClick, emptyMessage = 'No data', striped, className = '' }) {
  return (
    <div className={`bg-mdb-surface rounded-lg border border-mdb-border overflow-x-auto ${className}`}>
      <table className="w-full">
        <thead>
          <tr className="bg-mdb-surface-high">
            {columns.map(col => (
              <th
                key={col.key}
                scope="col"
                className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-mdb-text-muted"
                style={col.width ? { width: col.width } : undefined}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-12 text-center text-sm text-mdb-text-muted">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            data.map((row, i) => (
              <tr
                key={row.id ?? i}
                tabIndex={onRowClick ? 0 : undefined}
                onClick={() => onRowClick?.(row)}
                onKeyDown={(event) => {
                  if (onRowClick && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    onRowClick(row);
                  }
                }}
                className={`border-b border-mdb-border transition-colors last:border-b-0 ${
                  onRowClick ? 'cursor-pointer hover:bg-mdb-surface-high/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mdb-primary' : ''
                } ${striped && i % 2 === 0 ? 'bg-mdb-surface-high/30' : ''}`}
              >
                {columns.map(col => (
                  <td key={col.key} className="px-4 py-3 text-sm text-mdb-text">
                    {col.render ? col.render(row[col.key], row) : row[col.key]}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/* ─── Alert ─── */
export function Alert({ variant = 'info', title, children, dismissible, onClose, icon: Icon, className = '' }) {
  const [visible, setVisible] = useState(true);
  if (!visible) return null;

  const styles = {
    info: 'bg-mdb-primary-light text-mdb-primary border-mdb-primary/20',
    success: 'bg-mdb-success-light text-mdb-success border-mdb-success/20',
    warning: 'bg-mdb-warning-light text-mdb-warning border-mdb-warning/20',
    error: 'bg-mdb-error-light text-mdb-error border-mdb-error/20',
  };

  return (
    <div className={`rounded-xl p-4 flex gap-4 border ${styles[variant]} ${className}`}>
      {Icon && (
        <div className="flex-shrink-0 mt-0.5">
          <Icon size={20} />
        </div>
      )}
      <div className="flex-1 min-w-0">
        {title && <p className="font-medium text-sm">{title}</p>}
        {children && <div className={`text-sm opacity-90 ${title ? 'mt-1' : ''}`}>{children}</div>}
      </div>
      {dismissible && (
        <button
          type="button"
          onClick={() => { setVisible(false); onClose?.(); }}
          aria-label="Dismiss alert"
          className="flex-shrink-0 rounded-lg p-1 transition-colors hover:bg-black/10"
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}

/* ─── Progress ─── */
export function Progress({ value = 0, variant = 'default', size = 'md', label, showValue, className = '' }) {
  const numericValue = Number(value);
  const clamped = Number.isFinite(numericValue) ? Math.max(0, Math.min(100, numericValue)) : 0;
  const heights = { sm: 'h-1.5', md: 'h-2.5', lg: 'h-4' };
  const colors = {
    default: 'bg-mdb-primary',
    success: 'bg-mdb-success',
    warning: 'bg-mdb-warning',
    error: 'bg-mdb-error',
  };

  return (
    <div className={className}>
      {(label || showValue) && (
        <div className="flex items-center justify-between mb-1.5">
          {label && <span className="text-xs text-mdb-text-muted">{label}</span>}
          {showValue && <span className="text-xs font-medium text-mdb-text-muted">{Math.round(clamped)}%</span>}
        </div>
      )}
      <div
        className={`overflow-hidden rounded-full bg-mdb-surface-high ${heights[size]}`}
        role="progressbar"
        aria-label={label || 'Progress'}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(clamped)}
      >
        <div className={`h-full rounded-full transition-all duration-500 ${colors[variant]}`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

/* ─── Breadcrumb ─── */
export function Breadcrumb({ items = [], separator = '/', className = '' }) {
  return (
    <nav className={`flex items-center gap-2 text-sm ${className}`} aria-label="Breadcrumb">
      {items.map((item, i) => {
        const isLast = i === items.length - 1;
        return (
          <Fragment key={i}>
            {i > 0 && <span className="text-mdb-text-muted">{separator}</span>}
            {isLast ? (
              <span aria-current="page" className="text-mdb-text font-medium">{item.label}</span>
            ) : item.href ? (
              <a href={item.href} className="text-mdb-text-secondary transition-colors hover:text-mdb-text">{item.label}</a>
            ) : (
              <span className="text-mdb-text-secondary">{item.label}</span>
            )}
          </Fragment>
        );
      })}
    </nav>
  );
}

/* ─── Chip ─── */
export function Chip({ label, variant = 'default', removable, onRemove, onClick, className = '' }) {
  const variants = {
    default: 'bg-mdb-surface-high text-mdb-text-secondary',
    success: 'bg-mdb-success-light text-mdb-success',
    warning: 'bg-mdb-warning-light text-mdb-warning',
    error: 'bg-mdb-error-light text-mdb-error',
    info: 'bg-mdb-primary-light text-mdb-primary',
  };

  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-xs font-medium ${variants[variant]} ${onClick ? 'cursor-pointer hover:opacity-80' : ''} ${className}`}>
      {onClick ? <button type="button" onClick={onClick} className="hover:opacity-80">{label}</button> : label}
      {removable && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${label}`} className="ml-0.5 rounded-full p-1 transition-colors hover:bg-black/10">
          <X size={12} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

/* ─── Switch (segmented) ─── */
export function Switch({ options = [], value, onChange, className = '' }) {
  return (
    <div className={`bg-mdb-surface rounded-lg p-0.5 border border-mdb-border flex ${className}`} role="radiogroup">
      {options.map(opt => (
        <button
          type="button"
          key={opt.value}
          role="radio"
          aria-checked={value === opt.value}
          onClick={() => onChange(opt.value)}
          className={`flex-1 px-3 py-1.5 text-sm font-medium rounded-md text-center transition-all ${
            value === opt.value
              ? 'bg-mdb-surface-high text-mdb-text shadow-sm'
              : 'text-mdb-text-muted hover:text-mdb-text'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/* ─── NumberInput ─── */
export function NumberInput({ value, onChange, min, max, step = 1, label, className = '' }) {
  const inputId = useId();
  const clamp = (v) => {
    let n = v;
    if (min != null) n = Math.max(min, n);
    if (max != null) n = Math.min(max, n);
    return n;
  };

  return (
    <div className={className}>
      {label && <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-mdb-text-secondary">{label}</label>}
      <div className="flex items-center">
        <button
          type="button"
          onClick={() => onChange(clamp(Number(value) - step))}
          disabled={min != null && value <= min}
          aria-label={`Decrease ${label || 'value'}`}
          className="flex h-12 min-h-[48px] w-12 items-center justify-center rounded-l-lg bg-mdb-surface-high text-mdb-text-secondary transition-colors hover:bg-mdb-surface-highest disabled:opacity-50"
        >
          <span className="text-lg leading-none" aria-hidden="true">−</span>
        </button>
        <input
          id={inputId}
          type="number"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(event) => onChange(clamp(Number(event.target.value) || 0))}
          aria-label={label || 'Value'}
          className="h-12 min-h-[48px] w-16 border-x border-mdb-border bg-mdb-bg text-center text-sm text-mdb-text outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <button
          type="button"
          onClick={() => onChange(clamp(Number(value) + step))}
          disabled={max != null && value >= max}
          aria-label={`Increase ${label || 'value'}`}
          className="flex h-12 min-h-[48px] w-12 items-center justify-center rounded-r-lg bg-mdb-surface-high text-mdb-text-secondary transition-colors hover:bg-mdb-surface-highest disabled:opacity-50"
        >
          <span className="text-lg leading-none" aria-hidden="true">+</span>
        </button>
      </div>
    </div>
  );
}

/* ─── CopyButton ─── */
export function CopyButton({ text, label = 'Copy', className = '' }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard not available */ }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? 'Copied to clipboard' : `${label} to clipboard`}
      className={`inline-flex items-center gap-2 text-xs text-mdb-text-muted transition-colors hover:text-mdb-text ${className}`}
    >
      {copied ? <Check size={14} className="text-mdb-success" /> : <Copy size={14} />}
      {copied ? 'Copied!' : label}
    </button>
  );
}

/* ─── ConfirmAction ─── */
export function ConfirmAction({ onConfirm, title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', children }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <span onClick={() => setOpen(true)} className="inline-flex">{children}</span>
      <Modal isOpen={open} onClose={() => setOpen(false)} title={title} size="sm">
        <p className="text-sm text-mdb-text-secondary">{message}</p>
        <div className="flex justify-end gap-2 mt-5">
          <Button variant="secondary" onClick={() => setOpen(false)}>{cancelLabel}</Button>
          <Button variant="danger" onClick={() => { onConfirm?.(); setOpen(false); }}>{confirmLabel}</Button>
        </div>
      </Modal>
    </>
  );
}

/* ─── Skeleton ─── */
export function Skeleton({ variant = 'text', width, height, lines = 1, className = '' }) {
  if (variant === 'text' && lines > 1) {
    return (
      <div className={`space-y-2 ${className}`}>
        {Array.from({ length: lines }).map((_, i) => (
          <div
            key={i}
            className={`bg-mdb-surface-high rounded-lg animate-pulse ${i === lines - 1 ? 'w-3/4' : 'w-full'}`}
            style={{ height: height || '16px' }}
          />
        ))}
      </div>
    );
  }

  const baseClass = variant === 'circular' ? 'rounded-full' : 'rounded-lg';
  return (
    <div
      className={`bg-mdb-surface-high animate-pulse ${baseClass} ${className}`}
      style={{ width: width || (variant === 'circular' ? '40px' : variant === 'rectangular' ? '100%' : '100%'), height: height || (variant === 'circular' ? '40px' : variant === 'rectangular' ? '80px' : '16px') }}
    />
  );
}

/* ─── AvatarGroup ─── */
export function AvatarGroup({ avatars = [], max = 3, size = 'md', className = '' }) {
  const sizes = { sm: 'h-7 w-7 text-[10px]', md: 'h-9 w-9 text-xs' };
  const overlap = size === 'sm' ? '-ml-2' : '-ml-3';
  const shown = avatars.slice(0, max);
  const remaining = avatars.length - max;

  return (
    <div className={`flex items-center ${className}`}>
      {shown.map((a, i) => (
        <div key={i} className={`${i > 0 ? overlap : ''} ring-2 ring-mdb-bg rounded-full`}>
          {a.src ? (
            <img src={a.src} alt={a.name || ''} className={`${sizes[size]} rounded-full object-cover`} />
          ) : (
            <div className={`${sizes[size]} rounded-full bg-mdb-surface-high text-mdb-text-muted font-medium flex items-center justify-center`}>
              {a.name ? a.name.charAt(0).toUpperCase() : '?'}
            </div>
          )}
        </div>
      ))}
      {remaining > 0 && (
        <div className={`${overlap} ring-2 ring-mdb-bg`}>
          <div className={`${sizes[size]} rounded-full bg-mdb-surface-high text-mdb-text-muted font-medium flex items-center justify-center`}>
            +{remaining}
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── KeyCombo ─── */
export function KeyCombo({ keys = [], className = '' }) {
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      {keys.map((key, i) => (
        <kbd
          key={i}
          className="inline-flex items-center justify-center min-w-[24px] h-6 px-1.5 bg-mdb-surface-high border border-mdb-border rounded text-[11px] font-mono text-mdb-text-secondary shadow-sm"
        >
          {key}
        </kbd>
      ))}
    </span>
  );
}

/* ─── SettingsSection ─── */
export function SettingsSection({ title, variant = 'default', defaultOpen = true, children }) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  const isDanger = variant === 'danger';

  return (
    <Card className="my-6" padding="none">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        className={`flex w-full cursor-pointer select-none items-center justify-between px-5 py-4 text-left transition-colors hover:bg-mdb-surface-high/50 ${open ? 'border-b border-mdb-border' : ''}`}
      >
        <h3 className={`text-sm font-semibold uppercase tracking-wider ${isDanger ? 'text-mdb-error' : 'text-mdb-text-muted'}`}>{title}</h3>
        {open ? <ChevronDown size={16} className="text-mdb-text-muted" aria-hidden="true" /> : <ChevronRight size={16} className="text-mdb-text-muted" aria-hidden="true" />}
      </button>
      <div id={panelId} hidden={!open} className={open ? 'p-6' : 'hidden'}>{open ? children : null}</div>
    </Card>
  );
}
