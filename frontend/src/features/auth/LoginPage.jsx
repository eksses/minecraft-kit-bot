import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Gamepad2 } from 'lucide-react';
import { Card, Input, Button, Alert } from '@/components/ui';
import { useAuth } from '@/context/AuthContext';
import { PATHS } from '@/app/paths';

export default function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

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
    <div className="login-page flex items-center justify-center bg-mdb-bg px-4 py-8">
      <div className="w-full max-w-[400px]">
        <Card className="border-mdb-border">
          <div className="mb-6 flex justify-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-mdb-surface-high text-mdb-primary">
              <Gamepad2 size={22} aria-hidden="true" />
            </div>
          </div>
          <h1 className="mb-1 text-center text-xl font-semibold text-mdb-text">MinecraftKit</h1>
          <p className="mb-6 text-center text-sm text-mdb-text-muted">Sign in to manage your Minecraft bots and deliveries.</p>

          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <Alert variant="error" title={error} />}
            <Input
              label="Username"
              type="text"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              required
              placeholder="Enter username"
              autoComplete="username"
            />
            <Input
              label="Password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              placeholder="Enter password"
              autoComplete="current-password"
            />
            <Button type="submit" loading={loading} disabled={loading} className="mt-2 w-full">
              {loading ? 'Signing in...' : 'Sign in'}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
