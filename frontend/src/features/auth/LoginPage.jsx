import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Bot, Gamepad2, LockKeyhole, UserRound } from 'lucide-react';
import { Card, Input, Button, Alert } from '@/components/ui';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/services/apiClient';
import { PATHS } from '@/app/paths';
import ThemeToggle from '@/components/ThemeToggle';

const AUTH_ERROR_MESSAGES = {
  microsoft_cancelled: 'Microsoft sign-in was cancelled. You can use your password or try again.',
  microsoft_expired: 'The Microsoft sign-in expired. Please start again.',
  microsoft_invalid_state: 'Microsoft sign-in could not be verified. Please start again.',
  microsoft_failed: 'Microsoft sign-in could not be completed. Please try again or use your password.',
};

export default function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [microsoftEnabled, setMicrosoftEnabled] = useState(false);
  const [microsoftLoading, setMicrosoftLoading] = useState(false);
  const [searchParams] = useSearchParams();
  const authError = searchParams.get('auth_error');
  const { login } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    api.auth.providers()
      .then((providers) => { if (active) setMicrosoftEnabled(providers.microsoft === true); })
      .catch(() => { if (active) setMicrosoftEnabled(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setError(AUTH_ERROR_MESSAGES[authError] || '');
  }, [authError]);

  const startMicrosoftLogin = () => {
    setError('');
    setMicrosoftLoading(true);
    window.location.assign(api.auth.microsoftLoginUrl());
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(username, password);
      navigate(PATHS.dashboard, { replace: true });
    } catch (loginError) {
      setError(loginError.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="login-page relative grid bg-mdb-bg lg:grid-cols-[1fr_1fr]">
      <ThemeToggle className="absolute right-4 top-[calc(env(safe-area-inset-top,0px)+1rem)] z-10" />
      <section className="hidden min-h-dvh border-r border-mdb-border bg-mdb-surface p-10 lg:flex lg:flex-col lg:justify-between xl:p-14">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-mdb-primary-light text-mdb-primary">
            <Gamepad2 size={19} aria-hidden="true" />
          </span>
          <span className="text-sm font-semibold tracking-tight text-mdb-text">MinecraftKit</span>
        </div>
        <div className="max-w-md py-14">
          <span className="mb-5 inline-flex h-10 w-10 items-center justify-center rounded-lg border border-mdb-border bg-mdb-surface text-mdb-text-secondary">
            <Bot size={20} aria-hidden="true" />
          </span>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-mdb-primary">Fleet operations</p>
          <h1 className="mt-3 text-3xl font-semibold leading-tight tracking-tight text-mdb-text xl:text-4xl">Your Minecraft bots, in one place.</h1>
          <p className="mt-3 max-w-sm text-sm leading-6 text-mdb-text-secondary">Manage connections, storage and kit deliveries from one workspace.</p>
        </div>
        <p className="text-xs text-mdb-text-muted">MinecraftKit · Bot manager</p>
      </section>

      <section className="login-page login-content-safe flex items-center justify-center bg-mdb-bg px-4 py-8 sm:px-8">
        <div className="w-full max-w-[420px]">
          <div className="mb-5 flex items-center justify-center gap-3 lg:hidden">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-mdb-primary-light text-mdb-primary">
              <Gamepad2 size={19} aria-hidden="true" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-mdb-text">MinecraftKit</span>
          </div>

          <Card className="border-mdb-border p-5 shadow-[0_2px_10px_rgba(23,33,27,0.04)] sm:p-8">
            <div className="mb-6">
              <h2 className="text-2xl font-bold tracking-tight text-mdb-text">Welcome back</h2>
              <p className="mt-1 text-sm text-mdb-text-muted">Sign in to your workspace</p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {error && <Alert variant="error" title={error} />}
              <Input
                label="Username"
                icon={UserRound}
                type="text"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                required
                placeholder="Your username"
                autoComplete="username"
              />
              <Input
                label="Password"
                icon={LockKeyhole}
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                placeholder="Your password"
                autoComplete="current-password"
              />
              <Button type="submit" loading={loading} disabled={loading} className="mt-2 w-full">
                {loading ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>

            {microsoftEnabled && (
              <>
                <div className="my-5 flex items-center gap-3" aria-hidden="true">
                  <span className="h-px flex-1 bg-mdb-border" />
                  <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-mdb-text-muted">or</span>
                  <span className="h-px flex-1 bg-mdb-border" />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  loading={microsoftLoading}
                  disabled={microsoftLoading}
                  onClick={startMicrosoftLogin}
                  className="w-full"
                >
                  {!microsoftLoading && (
                    <svg className="h-4 w-4 shrink-0" viewBox="0 0 16 16" aria-hidden="true">
                      <path fill="#f25022" d="M1 1h6.5v6.5H1z" />
                      <path fill="#7fba00" d="M8.5 1H15v6.5H8.5z" />
                      <path fill="#00a4ef" d="M1 8.5h6.5V15H1z" />
                      <path fill="#ffb900" d="M8.5 8.5H15V15H8.5z" />
                    </svg>
                  )}
                  {microsoftLoading ? 'Connecting to Microsoft…' : 'Continue with Microsoft'}
                </Button>
              </>
            )}
          </Card>
          <p className="mt-5 text-center text-xs text-mdb-text-muted lg:hidden">Your Minecraft bots, in one place.</p>
        </div>
      </section>
    </main>
  );
}
