import { useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import { LogOut, X } from 'lucide-react';
import { Button, IconButton } from '../ui';
import { moreNavigationItems } from './navigationItems';

export default function MoreMenu({ isOpen, onClose, onLogout }) {
  useEffect(() => {
    if (!isOpen) return undefined;

    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };

    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" aria-hidden="true" />
      <div
        className="relative max-h-[85dvh] w-full overflow-y-auto rounded-t-lg border border-mdb-border bg-mdb-surface pb-[env(safe-area-inset-bottom)]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mobile-more-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-mdb-border px-5 py-3">
          <h2 id="mobile-more-title" className="text-sm font-semibold text-mdb-text">More</h2>
          <IconButton icon={X} size="sm" onClick={onClose} tooltip="Close menu" aria-label="Close menu" className="h-12 w-12" />
        </div>
        <nav className="space-y-1 p-3" aria-label="More navigation">
          {moreNavigationItems.map(({ path, label, icon: Icon }) => (
            <NavLink
              key={path}
              to={path}
              onClick={onClose}
              className={({ isActive }) =>
                `flex min-h-[48px] items-center gap-3 rounded-md px-3 text-sm no-underline transition-colors ${
                  isActive
                    ? 'bg-mdb-surface-high font-medium text-mdb-primary'
                    : 'text-mdb-text-secondary hover:bg-mdb-surface-high hover:text-mdb-text'
                }`
              }
            >
              <Icon size={18} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
          <Button
            variant="ghost"
            size="lg"
            icon={LogOut}
            onClick={() => { onClose(); onLogout(); }}
            className="mt-2 w-full justify-start text-mdb-error hover:bg-mdb-error/10"
          >
            Log out
          </Button>
        </nav>
      </div>
    </div>
  );
}
