import { useEffect, useRef } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/services/apiClient';

const ALLOWED_PAGES = new Set([
  '/dashboard', '/bots', '/deliveries', '/storage', '/groups', '/servers',
  '/tasks', '/plugin-store', '/plugins', '/settings',
]);
const MAX_BATCH_SIZE = 25;
const GRID_SIZE = 20;

function normalizePage(pathname) {
  const path = String(pathname || '/').replace(/\/$/, '') || '/dashboard';
  if (path.startsWith('/bots/')) return '/bots/:id';
  return ALLOWED_PAGES.has(path) ? path : null;
}

function getActionTarget(target) {
  if (!(target instanceof Element)) return null;
  const element = target.closest('[data-analytics-action]');
  if (!element || element.getAttribute('aria-disabled') === 'true' || element.hasAttribute('disabled')) return null;
  const action = element.dataset.analyticsAction || '';
  return /^[a-z][a-z0-9_.:-]{0,63}$/.test(action) ? action : null;
}

export default function ActionAnalyticsTracker() {
  const { user } = useAuth();
  const queueRef = useRef([]);
  const timerRef = useRef(null);
  const sendingRef = useRef(false);

  useEffect(() => {
    if (!user?.id) {
      queueRef.current = [];
      return undefined;
    }

    let active = true;
    const schedule = () => {
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => { void flush(); }, 900);
    };
    const flush = async (keepalive = false) => {
      if (!active || sendingRef.current || queueRef.current.length === 0) return;
      sendingRef.current = true;
      const batch = queueRef.current.splice(0, MAX_BATCH_SIZE);
      try {
        await api.analytics.trackActions(batch, { keepalive });
      } catch {
        // Analytics is intentionally best-effort and never blocks a user action.
      } finally {
        sendingRef.current = false;
        if (active && queueRef.current.length > 0) schedule();
      }
    };

    const handleClick = (event) => {
      const action = getActionTarget(event.target);
      const page = normalizePage(window.location.pathname);
      if (!action || !page) return;
      const width = Math.max(window.innerWidth, 1);
      const height = Math.max(window.innerHeight, 1);
      const gridX = Math.min(GRID_SIZE - 1, Math.floor((event.clientX / width) * GRID_SIZE));
      const gridY = Math.min(GRID_SIZE - 1, Math.floor((event.clientY / height) * GRID_SIZE));
      queueRef.current.push({ action, page, gridX, gridY });
      if (queueRef.current.length >= MAX_BATCH_SIZE) void flush();
      else schedule();
    };
    const flushOnExit = () => { void flush(true); };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushOnExit();
    };

    document.addEventListener('click', handleClick, true);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushOnExit);

    return () => {
      active = false;
      clearTimeout(timerRef.current);
      document.removeEventListener('click', handleClick, true);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushOnExit);
      if (queueRef.current.length > 0) void api.analytics.trackActions(queueRef.current.splice(0, MAX_BATCH_SIZE), { keepalive: true }).catch(() => {});
    };
  }, [user?.id]);

  return null;
}
