import { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { X } from 'lucide-react';
import { IconButton } from './ui';

const ToastContext = createContext();

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const addToast = useCallback((toast) => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev.slice(-4), { ...toast, id }]);
  }, []);

  const removeToast = useCallback((id) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={{ toasts, addToast, removeToast }}>
      {children}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within ToastProvider');
  return context;
}

function Toast({ toast, onRemove }) {
  useEffect(() => {
    const timer = setTimeout(() => onRemove(toast.id), 4000);
    return () => clearTimeout(timer);
  }, [toast.id, onRemove]);

  const colorClass = {
    success: 'bg-mdb-success',
    error: 'bg-mdb-error',
    warning: 'bg-mdb-warning',
    info: 'bg-mdb-primary',
  }[toast.type] || 'bg-mdb-primary';

  return (
    <div
      className="flex w-full min-w-0 gap-4 rounded-xl border border-mdb-border bg-mdb-surface p-4 shadow-lg animate-fade-in sm:w-auto sm:min-w-[300px] sm:max-w-[400px]"
      role={toast.type === 'error' ? 'alert' : 'status'}
      aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
      aria-atomic="true"
    >
      <div className={`w-1 rounded-full flex-shrink-0 ${colorClass}`} />
      <div className="flex-1 min-w-0">
        <p className="break-words text-sm font-medium text-mdb-text">{toast.title}</p>
        {toast.message && <p className="mt-0.5 break-words text-xs text-mdb-text-muted">{toast.message}</p>}
      </div>
      <IconButton icon={X} size="sm" onClick={() => onRemove(toast.id)} tooltip="Dismiss notification" aria-label={`Dismiss notification: ${toast.title}`} className="flex-shrink-0" />
    </div>
  );
}

export function ToastContainer() {
  const { toasts, removeToast } = useToast();
  const { pathname } = useLocation();
  const hasMobileNavigation = pathname !== '/login' && !pathname.startsWith('/bots/');

  return (
    <div
      className={`toast-container fixed bottom-4 right-4 z-50 flex flex-col gap-2 ${hasMobileNavigation ? 'toast-container--above-nav' : ''}`}
      role="region"
      aria-label="Notifications"
    >
      {toasts.map(toast => (
        <Toast key={toast.id} toast={toast} onRemove={removeToast} />
      ))}
    </div>
  );
}
