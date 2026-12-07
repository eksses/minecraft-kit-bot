import { Outlet } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import MobileNavigation from './MobileNavigation';
import PrimaryNavigation from './PrimaryNavigation';

export default function AppShell() {
  const { user, logout } = useAuth();

  return (
    <div className="app-shell flex overflow-hidden bg-mdb-bg text-mdb-text">
      <PrimaryNavigation user={user} onLogout={logout} />
      <main className="app-main ml-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:ml-[var(--sidebar-width)] lg:p-8">
        <Outlet />
      </main>
      <MobileNavigation onLogout={logout} />
    </div>
  );
}
