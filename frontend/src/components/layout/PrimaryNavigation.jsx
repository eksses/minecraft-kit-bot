import { NavLink } from 'react-router-dom';
import { Gamepad2, LogOut } from 'lucide-react';
import { IconButton } from '../ui';
import { moreNavigationItems, primaryNavigationItems } from './navigationItems';

function NavigationLink({ item }) {
  const Icon = item.icon;

  return (
    <NavLink
      to={item.path}
      end={item.end}
      className={({ isActive }) =>
        `flex min-h-[44px] items-center gap-3 rounded-md px-3 text-sm no-underline transition-colors ${
          isActive
            ? 'bg-mdb-surface-high font-medium text-mdb-primary'
            : 'text-mdb-text-secondary hover:bg-mdb-surface-high hover:text-mdb-text'
        }`
      }
    >
      <Icon size={18} className="shrink-0" aria-hidden="true" />
      <span>{item.label}</span>
    </NavLink>
  );
}

function NavigationGroup({ label, items }) {
  return (
    <section className="mb-5">
      <h2 className="mb-1 px-3 text-[11px] font-medium uppercase tracking-wide text-mdb-text-muted">{label}</h2>
      <div className="space-y-1">
        {items.map((item) => <NavigationLink key={item.path} item={item} />)}
      </div>
    </section>
  );
}

export default function PrimaryNavigation({ user, onLogout }) {
  return (
    <nav
      className="fixed inset-y-0 left-0 z-40 hidden w-[var(--sidebar-width)] flex-col border-r border-mdb-border bg-mdb-surface lg:flex"
      aria-label="Main navigation"
    >
      <div className="flex h-[var(--header-height)] items-center gap-2.5 border-b border-mdb-border px-5">
        <Gamepad2 size={21} className="shrink-0 text-mdb-primary" aria-hidden="true" />
        <span className="text-sm font-semibold text-mdb-text">MinecraftKit</span>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4">
        <NavigationGroup label="Everyday" items={primaryNavigationItems} />
        <NavigationGroup label="Manage" items={moreNavigationItems} />
      </div>

      <div className="flex items-center gap-3 border-t border-mdb-border px-4 py-3">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-mdb-surface-high text-xs font-medium text-mdb-text-secondary">
          {user?.username?.[0]?.toUpperCase() || 'U'}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-mdb-text">{user?.username || 'Account'}</div>
          <div className="truncate text-xs text-mdb-text-muted">{user?.role}</div>
        </div>
        <IconButton icon={LogOut} size="sm" onClick={onLogout} tooltip="Log out" className="text-mdb-text-muted hover:text-mdb-error" />
      </div>
    </nav>
  );
}
