import { useRef } from 'react';
import { ArrowUpRight, LogOut, X } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { IconButton, useDialogA11y } from '../ui';
import { moreNavigationItems } from './navigationItems';

export default function MoreMenu({ isOpen, onClose, onLogout, user }) {
  const dialogRef = useRef(null);
  useDialogA11y(isOpen, onClose, dialogRef);

  if (!isOpen) return null;

  return (
    <div className="safe-overlay-root fixed inset-0 z-[100] flex items-end justify-center sm:items-center sm:p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-mdb-text/20 backdrop-blur-[2px]" aria-hidden="true" />
      <div
        ref={dialogRef}
        className="relative max-h-[calc(100dvh-env(safe-area-inset-top,0px)-8px)] w-full overflow-y-auto rounded-t-xl border border-mdb-border bg-mdb-surface pb-[env(safe-area-inset-bottom)] shadow-xl focus:outline-none sm:max-h-[90dvh] sm:max-w-lg sm:rounded-xl sm:pb-0"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mobile-more-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-mdb-border-hover sm:hidden" />
        <div className="flex items-center justify-between px-5 pb-3 pt-4 sm:px-6 sm:pt-6">
          <div>
            <h2 id="mobile-more-title" className="text-base font-semibold tracking-tight text-mdb-text">More tools</h2>
            <p className="mt-0.5 text-xs text-mdb-text-muted">Quick links for your workspace</p>
          </div>
          <IconButton icon={X} size="sm" onClick={onClose} tooltip="Close menu" aria-label="Close menu" className="bg-mdb-surface" />
        </div>

        <nav className="grid grid-cols-2 gap-3 px-5 pb-5 sm:px-6" aria-label="More tools">
          {moreNavigationItems.map(({ path, label, icon: Icon, analyticsAction }) => (
            <NavLink
              key={path}
              to={path}
              data-analytics-action={analyticsAction}
              onClick={onClose}
              className={({ isActive }) => `group flex min-h-[84px] flex-col justify-between rounded-xl border p-3 no-underline transition-colors ${
                isActive ? 'border-mdb-primary/40 bg-mdb-primary-light' : 'border-mdb-border bg-mdb-surface hover:border-mdb-border-hover hover:bg-mdb-surface-low'
              }`}
            >
              {({ isActive }) => (
                <>
                  <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${isActive ? 'bg-mdb-surface text-mdb-primary' : 'bg-mdb-surface-high text-mdb-text-secondary'}`}>
                    <Icon size={19} strokeWidth={2} aria-hidden="true" />
                  </span>
                  <span className="flex items-center justify-between gap-2 text-sm font-semibold text-mdb-text">
                    {label}<ArrowUpRight size={15} className="text-mdb-text-muted" aria-hidden="true" />
                  </span>
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="flex items-center gap-3 border-t border-mdb-border bg-mdb-surface px-5 py-4 sm:px-6">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-mdb-primary-light text-sm font-bold text-mdb-primary">
            {user?.username?.[0]?.toUpperCase() || 'U'}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-mdb-text">{user?.username || 'Account'}</p>
            <p className="text-xs capitalize text-mdb-text-muted">{user?.role || 'signed in'}</p>
          </div>
          <button
            type="button"
            onClick={() => { onClose(); onLogout(); }}
            className="flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-mdb-error transition-colors hover:bg-mdb-error-light"
          >
            <LogOut size={17} aria-hidden="true" />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
