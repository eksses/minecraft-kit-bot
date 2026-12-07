import { useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { moreNavigationItems, primaryNavigationItems } from './navigationItems';
import MoreMenu from './MoreMenu';

export default function MobileNavigation({ onLogout }) {
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const { pathname } = useLocation();
  const isMoreActive = moreNavigationItems.some(({ path }) => pathname === path || pathname.startsWith(`${path}/`));

  return (
    <>
      <nav
        className="fixed inset-x-0 bottom-0 z-50 flex h-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom,0px))] items-center justify-around border-t border-mdb-border bg-mdb-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
        aria-label="Main navigation"
      >
        {primaryNavigationItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.end}
              className={({ isActive }) =>
                `flex min-h-[48px] min-w-[56px] flex-1 flex-col items-center justify-center gap-0.5 rounded-md py-1 text-[10px] font-medium no-underline transition-colors ${
                  isActive ? 'text-mdb-primary' : 'text-mdb-text-muted hover:text-mdb-text'
                }`
              }
            >
              <Icon size={18} aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
        <button
          type="button"
          className={`flex min-h-[48px] min-w-[56px] flex-1 flex-col items-center justify-center gap-0.5 rounded-md bg-transparent py-1 text-[10px] font-medium transition-colors ${isMoreActive || isMoreOpen ? 'text-mdb-primary' : 'text-mdb-text-muted hover:text-mdb-text'}`}
          onClick={() => setIsMoreOpen(true)}
          aria-label="Open more navigation options"
          aria-haspopup="dialog"
          aria-expanded={isMoreOpen}
        >
          <MoreHorizontal size={18} aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>
      <MoreMenu
        isOpen={isMoreOpen}
        onClose={() => setIsMoreOpen(false)}
        onLogout={onLogout}
      />
    </>
  );
}
