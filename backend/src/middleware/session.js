import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const MAX_ACTIVE_SESSIONS = 10000;
const sessionStore = new Map();
export const sessionEvents = new EventEmitter();

function getStoredSession(sessionId) {
  if (!sessionId) return null;
  const session = sessionStore.get(sessionId);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessionStore.delete(sessionId);
    sessionEvents.emit('revoked', { sessionId, userId: session.id });
    return null;
  }
  return session;
}

export function isSessionActive(sessionId, userId) {
  const session = getStoredSession(sessionId);
  return Boolean(session?.authenticated && session.id === userId);
}

export function getSessionFromCookieHeader(cookieHeader = '') {
  const pair = String(cookieHeader)
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('session_id='));
  if (!pair) return null;

  let sessionId;
  try {
    sessionId = decodeURIComponent(pair.slice('session_id='.length));
  } catch {
    return null;
  }

  const session = getStoredSession(sessionId);
  return session?.authenticated ? session : null;
}

export const sessionMiddleware = async (c, next) => {
  const sessionId = getCookie(c, 'session_id');
  const session = getStoredSession(sessionId);
  c.set('session', session?.authenticated ? session : null);
  return next();
};

export const requireAuth = async (c, next) => {
  const session = c.get('session');
  if (!session?.authenticated) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  return next();
};

export const requireOperator = async (c, next) => {
  const session = c.get('session');
  if (!session?.authenticated) return c.json({ error: 'Unauthorized' }, 401);
  if (!['admin', 'operator'].includes(session.role)) return c.json({ error: 'Operator access required.' }, 403);
  return next();
};

export const requireAdmin = async (c, next) => {
  const session = c.get('session');
  if (!session?.authenticated) return c.json({ error: 'Unauthorized' }, 401);
  if (session.role !== 'admin') return c.json({ error: 'Administrator access required.' }, 403);
  return next();
};

export function createSession(c, user) {
  const now = Date.now();
  for (const [id, session] of sessionStore) {
    if (session.expiresAt <= now) {
      sessionStore.delete(id);
      sessionEvents.emit('revoked', { sessionId: id, userId: session.id });
    }
  }
  while (sessionStore.size >= MAX_ACTIVE_SESSIONS) {
    const [oldestSessionId, oldestSession] = sessionStore.entries().next().value;
    sessionStore.delete(oldestSessionId);
    sessionEvents.emit('revoked', { sessionId: oldestSessionId, userId: oldestSession.id });
  }

  const sessionId = randomUUID();
  const expiresAt = now + SESSION_TTL_SECONDS * 1000;
  const sessionData = {
    authenticated: true,
    id: user.id,
    username: user.username,
    role: user.role,
    sessionId,
    expiresAt,
  };
  sessionStore.set(sessionId, sessionData);

  setCookie(c, 'session_id', sessionId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'Lax',
    maxAge: SESSION_TTL_SECONDS,
    path: '/',
  });

  return sessionId;
}

export function destroySession(c) {
  const sessionId = getCookie(c, 'session_id');
  const session = getStoredSession(sessionId);
  if (sessionId) sessionStore.delete(sessionId);
  if (session) sessionEvents.emit('revoked', { sessionId, userId: session.id });
  deleteCookie(c, 'session_id', { path: '/' });
}

export function revokeUserSessions(userId) {
  for (const [sessionId, session] of sessionStore) {
    if (session.id !== userId) continue;
    sessionStore.delete(sessionId);
    sessionEvents.emit('revoked', { sessionId, userId });
  }
}
