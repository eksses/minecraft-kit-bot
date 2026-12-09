import { Moon, Sun } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';

export default function ThemeToggle({ className = '' }) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  const Icon = isDark ? Sun : Moon;
  const label = isDark ? 'Switch to light theme' : 'Switch to dark theme';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      aria-pressed={isDark}
      title={label}
      data-analytics-action="theme.toggle"
      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-mdb-border bg-mdb-surface text-mdb-text-secondary transition-colors hover:bg-mdb-surface-high hover:text-mdb-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mdb-primary ${className}`}
    >
      <Icon size={17} aria-hidden="true" />
    </button>
  );
}
