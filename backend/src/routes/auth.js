import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { requireAuth, createSession, destroySession, revokeUserSessions } from '../middleware/session.js';
import { db, schema, isSqlite } from '../db/index.js';
import { configService } from '../services/config.js';
import { botLifecycleManager } from '../services/bot-lifecycle.js';
import { loginRateLimiter } from '../middleware/rate-limit.js';
import {
  MICROSOFT_OAUTH_COOKIE,
  MicrosoftAuthError,
  microsoftAuthService,
} from '../services/microsoft-auth.js';
import {
  getLinkedIdentities,
  linkMicrosoftIdentity,
  resolveMicrosoftUser,
  unlinkMicrosoftIdentity,
} from '../services/external-identity.js';

const BOOTSTRAP_ADMIN_ID = 'legacy-admin';
const USERNAME_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
const ALLOWED_ROLES = new Set(['admin', 'operator', 'viewer']);

export const authRoutes = new Hono();

function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function getBootstrapCredentials() {
  try {
    return configService.getUICredentials();
  } catch {
    return null;
  }
}

async function verifyStoredPassword(password, passwordHash) {
  try {
    return await bcrypt.compare(password, passwordHash);
  } catch {
    return false;
  }
}

function microsoftCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'Lax',
    maxAge: 600,
    path: '/api/auth/microsoft/callback',
  };
}

function getFrontendOrigin(c) {
  const requestOrigin = new URL(c.req.url).origin;
  const configured = String(configService.get('FRONTEND_URL', '') || '').trim();
  if (configured) {
    try {
      const url = new URL(configured);
      const localHttpAllowed = process.env.NODE_ENV !== 'production'
        && url.protocol === 'http:'
        && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (['https:', 'http:'].includes(url.protocol)
        && (url.protocol === 'https:' || localHttpAllowed)
        && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) {
        return url.origin;
      }
    } catch {
      // Fall through to the same-origin/allowlisted referrer.
    }
  }

  const allowedOrigins = String(configService.get('CORS_ORIGINS', ''))
    .split(',').map((origin) => origin.trim()).filter(Boolean);
  const candidates = [c.req.header('origin')];
  const referer = c.req.header('referer');
  if (referer) {
    try { candidates.push(new URL(referer).origin); } catch { /* Ignore malformed referrers. */ }
  }
  for (const candidate of candidates) {
    if (candidate === requestOrigin || allowedOrigins.includes(candidate)) return candidate;
  }
  return requestOrigin;
}

function microsoftRedirectUrl(returnOrigin, pathname) {
  const url = new URL(pathname, returnOrigin || 'http://localhost');
  return url.href;
}

function getMicrosoftErrorRedirect(flow, c, code) {
  const origin = flow?.returnOrigin || getFrontendOrigin(c);
  if (flow?.userId) return microsoftRedirectUrl(origin, '/settings?auth_message=microsoft_link_failed');
  const safeCode = ['microsoft_cancelled', 'microsoft_expired', 'microsoft_invalid_state'].includes(code)
    ? code
    : 'microsoft_failed';
  return microsoftRedirectUrl(origin, `/login?auth_error=${safeCode}`);
}

authRoutes.get('/providers', (c) => c.json({
  password: true,
  microsoft: microsoftAuthService.isConfigured(),
}));

authRoutes.get('/microsoft', async (c) => {
  try {
    const { authorizationUrl, state } = await microsoftAuthService.begin({ returnOrigin: getFrontendOrigin(c) });
    setCookie(c, MICROSOFT_OAUTH_COOKIE, state, microsoftCookieOptions());
    return c.redirect(authorizationUrl, 302);
  } catch (error) {
    const status = error instanceof MicrosoftAuthError && error.code === 'microsoft_not_configured' ? 503 : 500;
    return c.json({ error: error.message || 'Microsoft sign-in is unavailable.' }, status);
  }
});

authRoutes.post('/microsoft/link', requireAuth, async (c) => {
  const user = c.get('session');
  const identities = await getLinkedIdentities(user.id);
  if (identities.some(({ provider }) => provider === 'microsoft')) {
    return c.json({ error: 'A Microsoft account is already linked.' }, 409);
  }
  try {
    const { authorizationUrl, state } = await microsoftAuthService.begin({
      userId: user.id,
      returnOrigin: getFrontendOrigin(c),
    });
    setCookie(c, MICROSOFT_OAUTH_COOKIE, state, microsoftCookieOptions());
    return c.json({ authorizationUrl });
  } catch (error) {
    const status = error instanceof MicrosoftAuthError && error.code === 'microsoft_not_configured' ? 503 : 500;
    return c.json({ error: error.message || 'Microsoft sign-in is unavailable.' }, status);
  }
});

authRoutes.get('/microsoft/callback', async (c) => {
  const state = c.req.query('state') || '';
  const cookieState = getCookie(c, MICROSOFT_OAUTH_COOKIE) || '';
  const code = c.req.query('code') || '';
  const providerError = c.req.query('error') || '';
  deleteCookie(c, MICROSOFT_OAUTH_COOKIE, { path: '/api/auth/microsoft/callback' });

  try {
    const result = await microsoftAuthService.complete({ state, cookieState, code, providerError });
    if (result.flow.userId) {
      await linkMicrosoftIdentity(result.flow.userId, result.claims);
      return c.redirect(microsoftRedirectUrl(result.flow.returnOrigin, '/settings?auth_message=microsoft_linked'), 302);
    }

    const user = await resolveMicrosoftUser(result.claims);
    createSession(c, user);
    return c.redirect(microsoftRedirectUrl(result.flow.returnOrigin, '/'), 302);
  } catch (error) {
    const codeName = error instanceof MicrosoftAuthError ? error.code : 'microsoft_failed';
    return c.redirect(getMicrosoftErrorRedirect(error.flow, c, codeName), 302);
  }
});

authRoutes.get('/identities', requireAuth, async (c) => {
  const user = c.get('session');
  const identities = await getLinkedIdentities(user.id);
  const records = await db.select({ passwordHash: schema.users.passwordHash })
    .from(schema.users).where(eq(schema.users.id, user.id)).limit(1);
  const hasLocalPassword = typeof records[0]?.passwordHash === 'string' && /^\$2[aby]\$/.test(records[0].passwordHash);
  const hasAnotherProvider = identities.some((identity) => identity.provider !== 'microsoft');
  return c.json({
    identities,
    canUnlinkMicrosoft: hasLocalPassword || hasAnotherProvider || user.id === BOOTSTRAP_ADMIN_ID,
  });
});

authRoutes.delete('/microsoft/link', requireAuth, async (c) => {
  const user = c.get('session');
  try {
    await unlinkMicrosoftIdentity(user.id);
    return c.json({ success: true });
  } catch (error) {
    const status = error.message === 'Dashboard account not found.' ? 404 : 409;
    return c.json({ error: error.message || 'Could not disconnect Microsoft.' }, status);
  }
});

authRoutes.post('/login', loginRateLimiter, async (c) => {
  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid login request' }, 400);
  }

  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!username || !password || username.length > 64 || password.length > 256) {
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  const bootstrapCredentials = getBootstrapCredentials();
  const isBootstrapLogin = Boolean(
    bootstrapCredentials
    && username === bootstrapCredentials.username
    && constantTimeEqual(password, bootstrapCredentials.password),
  );

  let user;
  let authenticated = false;
  if (isBootstrapLogin) {
    const admins = await db.select().from(schema.users).where(eq(schema.users.id, BOOTSTRAP_ADMIN_ID));
    user = admins[0] || null;
    if (user) {
      if (user.username !== username) {
        const usernameMatches = await db.select({ id: schema.users.id })
          .from(schema.users)
          .where(eq(schema.users.username, username));
        if (usernameMatches.length > 0) {
          return c.json({ error: 'The configured bootstrap username is already in use.' }, 409);
        }
        await db.update(schema.users)
          .set({ username, updatedAt: new Date() })
          .where(eq(schema.users.id, BOOTSTRAP_ADMIN_ID));
        user = { ...user, username };
      }
      authenticated = true;
    }
  } else {
    const matches = await db.select().from(schema.users).where(eq(schema.users.username, username));
    user = matches[0] || null;
    // The seeded bootstrap administrator can only authenticate with current .env credentials.
    // Do not let an older bootstrap password hash survive a credential rotation.
    if (user && user.id !== BOOTSTRAP_ADMIN_ID) {
      authenticated = await verifyStoredPassword(password, user.passwordHash);
    }
  }

  if (!authenticated || !user) {
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  createSession(c, user);
  return c.json({
    success: true,
    user: { id: user.id, username: user.username, role: user.role },
  });
});

authRoutes.post('/logout', requireAuth, (c) => {
  destroySession(c);
  return c.json({ success: true });
});

authRoutes.get('/me', requireAuth, (c) => {
  const session = c.get('session');
  return c.json({ user: { id: session.id, username: session.username, role: session.role } });
});

// ============================================================
// User Management (admin only)
// ============================================================
async function requireAdmin(c) {
  const session = c.get('session');
  return session?.role === 'admin';
}

authRoutes.get('/users', requireAuth, async (c) => {
  if (!(await requireAdmin(c))) return c.json({ error: 'Forbidden' }, 403);
  const users = await db.select({
    id: schema.users.id,
    username: schema.users.username,
    email: schema.users.email,
    role: schema.users.role,
    createdAt: schema.users.createdAt,
  }).from(schema.users);
  return c.json(users);
});

authRoutes.post('/users', requireAuth, async (c) => {
  if (!(await requireAdmin(c))) return c.json({ error: 'Forbidden' }, 403);
  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid user data' }, 400);
  }

  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const email = typeof body?.email === 'string' && body.email.trim()
    ? body.email.trim().toLowerCase()
    : `${username.toLowerCase()}@local.invalid`;
  const role = typeof body?.role === 'string' ? body.role.toLowerCase() : 'viewer';

  if (!USERNAME_PATTERN.test(username)) {
    return c.json({ error: 'Username must be 1–64 letters, numbers, dots, underscores, or hyphens.' }, 400);
  }
  if (password.length < 10 || password.length > 128) {
    return c.json({ error: 'Password must be between 10 and 128 characters.' }, 400);
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return c.json({ error: 'A valid email address is required.' }, 400);
  }
  if (!ALLOWED_ROLES.has(role)) {
    return c.json({ error: 'Role must be admin, operator, or viewer.' }, 400);
  }

  const existing = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, username));
  if (existing.length > 0) return c.json({ error: 'Username is already in use.' }, 409);

  const id = randomUUID();
  const passwordHash = await bcrypt.hash(password, 12);
  try {
    await db.insert(schema.users).values({
      id,
      username,
      email,
      passwordHash,
      role,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  } catch (error) {
    if (error?.code === '23505' || error?.code === 11000 || String(error?.message).includes('UNIQUE constraint failed')) {
      return c.json({ error: 'Username or email is already in use.' }, 409);
    }
    throw error;
  }
  return c.json({ id, success: true }, 201);
});

authRoutes.delete('/users/:id', requireAuth, async (c) => {
  const session = c.get('session');
  if (!(await requireAdmin(c))) return c.json({ error: 'Forbidden' }, 403);

  const userId = c.req.param('id');
  if (userId === session.id) return c.json({ error: 'You cannot delete your own account.' }, 409);

  const result = isSqlite
    ? db.transaction((tx) => {
      const matches = tx.select({ id: schema.users.id, role: schema.users.role })
        .from(schema.users).where(eq(schema.users.id, userId)).all();
      const target = matches[0];
      if (!target) return { status: 'missing' };

      if (target.role === 'admin') {
        const admins = tx.select({ id: schema.users.id })
          .from(schema.users).where(eq(schema.users.role, 'admin')).all();
        if (admins.length <= 1) return { status: 'last-admin' };
      }

      const deleted = tx.delete(schema.users)
        .where(and(eq(schema.users.id, userId), eq(schema.users.role, target.role)))
        .returning({ id: schema.users.id }).all();
      return { status: deleted.length > 0 ? 'deleted' : 'missing' };
    }, { behavior: 'immediate' })
    : await db.transaction(async (tx) => {
      const target = (await tx.select({ id: schema.users.id, role: schema.users.role })
        .from(schema.users).where(eq(schema.users.id, userId)))[0];
      if (!target) return { status: 'missing' };

      if (target.role === 'admin') {
        const admins = await tx.select({ id: schema.users.id })
          .from(schema.users).where(eq(schema.users.role, 'admin'));
        if (admins.length <= 1) return { status: 'last-admin' };
      }

      const deleted = await tx.delete(schema.users)
        .where(and(eq(schema.users.id, userId), eq(schema.users.role, target.role)))
        .returning({ id: schema.users.id });
      return { status: deleted.length > 0 ? 'deleted' : 'missing' };
    });

  if (result.status === 'missing') return c.json({ error: 'User not found' }, 404);
  if (result.status === 'last-admin') return c.json({ error: 'The last administrator cannot be deleted.' }, 409);

  for (const bot of botLifecycleManager.getBotsByUser(userId)) botLifecycleManager.stopBot(bot.id);
  revokeUserSessions(userId);
  return c.json({ success: true });
});
