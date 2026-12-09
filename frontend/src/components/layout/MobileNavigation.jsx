import { useState } from 'react';
import { LayoutGrid } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { moreNavigationItems, primaryNavigationItems } from './navigationItems';
import MoreMenu from './MoreMenu';

export default function MobileNavigation({ user, onLogout }) {
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const { pathname } = useLocation();
  const isMoreActive = moreNavigationItems.some(({ path }) => pathname === path || pathname.startsWith(`${path}/`));

  return (
    <>
      <nav
        className="mobile-bottom-navigation fixed inset-x-0 bottom-0 z-50 flex items-center justify-around border-t border-mdb-border bg-mdb-surface px-1 lg:hidden"
        aria-label="Main navigation"
      >
        {primaryNavigationItems.map((item) => {
          const Icon = item.icon;
          const label = item.mobileLabel || item.label;
          return (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.end}
              data-analytics-action={item.analyticsAction}
              className={({ isActive }) => `flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium no-underline transition-colors ${
                isActive ? 'text-mdb-primary' : 'text-mdb-text-muted hover:text-mdb-text'
              }`}
            >
              {({ isActive }) => (
                <>
                  <span className="flex h-7 w-9 items-center justify-center">
                    <Icon size={19} strokeWidth={1.9} aria-hidden="true" />
                  </span>
                  <span className="whitespace-nowrap">{label}</span>
                </>
              )}
            </NavLink>
          );
        })}
        <button
          type="button"
          className={`flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg bg-transparent py-1.5 text-[10px] font-medium transition-colors ${isMoreActive || isMoreOpen ? 'text-mdb-primary' : 'text-mdb-text-muted hover:text-mdb-text'}`}
          onClick={() => setIsMoreOpen(true)}
          aria-label="Open more tools"
          data-analytics-action="navigation.more"
          aria-haspopup="dialog"
          aria-expanded={isMoreOpen}
        >
          <span className="flex h-7 w-9 items-center justify-center">
            <LayoutGrid size={19} strokeWidth={1.9} aria-hidden="true" />
          </span>
          <span>More</span>
        </button>
      </nav>
      <MoreMenu
        isOpen={isMoreOpen}
        onClose={() => setIsMoreOpen(false)}
        onLogout={onLogout}
        user={user}
      />
    </>
  );
}
