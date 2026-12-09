import { Outlet, useLocation } from 'react-router-dom';
import { Bot, ChevronRight } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import ThemeToggle from '../ThemeToggle';
import MobileNavigation from './MobileNavigation';
import PrimaryNavigation from './PrimaryNavigation';
import { moreNavigationItems, primaryNavigationItems } from './navigationItems';

const allNavigationItems = [...primaryNavigationItems, ...moreNavigationItems];

function getCurrentPage(pathname) {
  if (pathname.startsWith('/bots/')) return 'Bot details';
  return allNavigationItems.find(({ path }) => pathname === path || pathname.startsWith(`${path}/`))?.label || 'Workspace';
}

export default function AppShell() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const pageLabel = getCurrentPage(pathname);
  const accountName = user?.username || 'Account';

  return (
    <div className="app-shell flex overflow-hidden bg-mdb-bg text-mdb-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-xl focus:bg-mdb-primary focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-mdb-on-primary focus:shadow-lg"
      >
        Skip to main content
      </a>
      <PrimaryNavigation user={user} onLogout={logout} />
      <div className="flex min-w-0 flex-1 flex-col lg:ml-[var(--sidebar-width)]">
        <header className="app-topbar sticky top-0 z-30 hidden h-[var(--header-height)] shrink-0 items-center justify-between border-b border-mdb-border px-6 lg:flex xl:px-8">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-medium text-mdb-text-muted">Workspace</span>
            <ChevronRight size={14} className="text-mdb-text-muted/70" aria-hidden="true" />
            <span className="font-semibold text-mdb-text">{pageLabel}</span>
          </div>
          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <div className="flex items-center gap-2.5 rounded-lg border border-mdb-border bg-mdb-surface py-1.5 pl-1.5 pr-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-mdb-primary-light text-xs font-bold text-mdb-primary" aria-hidden="true">
                {accountName[0]?.toUpperCase() || 'U'}
              </span>
              <div className="leading-tight">
                <span className="block max-w-40 truncate text-xs font-semibold text-mdb-text">{accountName}</span>
                <span className="mt-0.5 block text-[10px] capitalize text-mdb-text-muted">{user?.role || 'Workspace member'}</span>
              </div>
            </div>
          </div>
        </header>

        <header className="mobile-app-header flex shrink-0 items-center justify-between border-b border-mdb-border bg-mdb-surface px-4 lg:hidden">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-mdb-primary-light text-mdb-primary">
              <Bot size={19} aria-hidden="true" />
            </span>
            <div className="leading-tight">
              <span className="block text-sm font-bold tracking-tight text-mdb-text">MinecraftKit</span>
              <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-mdb-text-muted">Bot manager</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle className="h-9 w-9" />
            <span role="img" className="flex h-9 w-9 items-center justify-center rounded-full bg-mdb-primary-light text-xs font-semibold text-mdb-primary" aria-label={`Signed in as ${accountName}`}>
              {accountName[0]?.toUpperCase() || 'U'}
            </span>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="app-main min-w-0 flex-1 overflow-y-auto px-4 py-5 focus:outline-none sm:px-6 sm:py-6 lg:px-8 lg:py-8">
          <div className="mx-auto w-full max-w-7xl">
            <Outlet />
          </div>
        </main>
      </div>
      <MobileNavigation user={user} onLogout={logout} />
    </div>
  );
}
