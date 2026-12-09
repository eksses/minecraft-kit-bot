import { NavLink } from 'react-router-dom';
import { Bot, LogOut } from 'lucide-react';
import { Avatar } from '../ui';
import { moreNavigationItems, primaryNavigationItems } from './navigationItems';

function NavigationLink({ item }) {
  const Icon = item.icon;

  return (
    <NavLink
      to={item.path}
      end={item.end}
      data-analytics-action={item.analyticsAction}
      className={({ isActive }) => `group flex min-h-11 items-center gap-3 rounded-xl px-3 text-[13px] font-medium no-underline transition-colors ${
        isActive
          ? 'bg-mdb-sidebar-active text-mdb-sidebar-text'
          : 'text-mdb-sidebar-muted hover:bg-mdb-surface-high hover:text-mdb-sidebar-text'
      }`}
    >
      {({ isActive }) => (
        <>
          <Icon
            size={18}
            strokeWidth={1.9}
            className={`shrink-0 transition-colors ${isActive ? 'text-mdb-sidebar-accent' : 'text-mdb-sidebar-muted group-hover:text-mdb-sidebar-text'}`}
            aria-hidden="true"
          />
          <span className="flex-1">{item.label}</span>
          {isActive && <span className="h-1.5 w-1.5 rounded-full bg-mdb-sidebar-accent" aria-hidden="true" />}
        </>
      )}
    </NavLink>
  );
}

function NavigationGroup({ label, items }) {
  return (
    <section className="mb-7">
      <h2 className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-mdb-sidebar-muted">{label}</h2>
      <div className="space-y-1">
        {items.map((item) => <NavigationLink key={item.path} item={item} />)}
      </div>
    </section>
  );
}

export default function PrimaryNavigation({ user, onLogout }) {
  return (
    <nav
      className="fixed inset-y-0 left-0 z-40 hidden w-[var(--sidebar-width)] flex-col border-r border-mdb-sidebar-border bg-mdb-sidebar px-4 text-mdb-sidebar-text lg:flex"
      aria-label="Main navigation"
    >
      <div className="flex h-[var(--header-height)] shrink-0 items-center gap-3 border-b border-mdb-sidebar-border px-1">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-mdb-primary-light text-mdb-primary">
          <Bot size={19} strokeWidth={1.9} aria-hidden="true" />
        </span>
        <div className="leading-tight">
          <span className="block text-[14px] font-semibold tracking-tight text-mdb-sidebar-text">MinecraftKit</span>
          <span className="mt-0.5 block text-[9px] font-semibold uppercase tracking-[0.17em] text-mdb-sidebar-muted">Operations</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-6">
        <NavigationGroup label="Workspace" items={primaryNavigationItems} />
        <NavigationGroup label="Manage" items={moreNavigationItems} />
      </div>

      <div className="border-t border-mdb-sidebar-border py-4">
        <div className="mb-3 flex items-center gap-3 rounded-lg bg-mdb-surface-high px-3 py-2.5">
          <Avatar name={user?.username || 'User'} size="sm" className="bg-mdb-surface text-mdb-primary font-semibold" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-semibold text-mdb-sidebar-text">{user?.username || 'Your account'}</p>
            <p className="truncate text-[10px] capitalize text-mdb-sidebar-muted">{user?.role || 'Workspace member'}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-[13px] font-medium text-mdb-sidebar-muted transition-colors hover:bg-mdb-surface-high hover:text-mdb-sidebar-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mdb-sidebar-accent"
        >
          <LogOut size={17} aria-hidden="true" />
          Sign out
        </button>
        <p className="mt-3 px-3 text-[10px] text-mdb-sidebar-muted">MinecraftKit · Fleet control</p>
      </div>
    </nav>
  );
}
