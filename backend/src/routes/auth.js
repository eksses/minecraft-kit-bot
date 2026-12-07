import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { requireAuth, createSession, destroySession, revokeUserSessions } from '../middleware/session.js';
import { db, schema } from '../db/index.js';
import { configService } from '../services/config.js';
import { botLifecycleManager } from '../services/bot-lifecycle.js';
import { loginRateLimiter } from '../middleware/rate-limit.js';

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
    if (String(error?.message).includes('UNIQUE constraint failed')) {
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

  const result = db.transaction((tx) => {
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
  }, { behavior: 'immediate' });

  if (result.status === 'missing') return c.json({ error: 'User not found' }, 404);
  if (result.status === 'last-admin') return c.json({ error: 'The last administrator cannot be deleted.' }, 409);

  for (const bot of botLifecycleManager.getBotsByUser(userId)) botLifecycleManager.stopBot(bot.id);
  revokeUserSessions(userId);
  return c.json({ success: true });
});
