import { and, eq } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import { db, isSqlite, schema } from '../db/index.js';

const MICROSOFT_PROVIDER = 'microsoft';
const EXTERNAL_PASSWORD_SENTINEL = '!external:microsoft';
const USERNAME_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;

function providerSubject(claims) {
  if (typeof claims?.iss !== 'string' || typeof claims?.sub !== 'string' || !claims.sub) {
    throw new Error('Microsoft did not provide a stable account identifier.');
  }
  return `${claims.iss}|${claims.sub}`;
}

function normalizedEmail(claims) {
  const candidate = typeof claims.email === 'string'
    ? claims.email
    : typeof claims.preferred_username === 'string' && claims.preferred_username.includes('@')
      ? claims.preferred_username
      : '';
  const email = candidate.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

function usernameBase(claims, subject) {
  const preferred = [claims.preferred_username, claims.email, claims.name]
    .find((value) => typeof value === 'string' && value.trim());
  const localPart = String(preferred || '').trim().split('@')[0];
  const safe = localPart
    .replace(/[^A-Za-z0-9_.-]+/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '')
    .slice(0, 48);
  return USERNAME_PATTERN.test(safe) ? safe : `microsoft_${createHash('sha256').update(subject).digest('hex').slice(0, 12)}`;
}

function uniqueUsername(tx, base) {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const suffix = attempt === 0 ? '' : `_${attempt + 1}`;
    const candidate = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    const matches = tx.select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.username, candidate))
      .limit(1)
      .all();
    if (matches.length === 0) return candidate;
  }
  throw new Error('Could not choose a unique Microsoft account username.');
}

function uniqueEmail(tx, email, subject) {
  const suffix = createHash('sha256').update(subject).digest('hex').slice(0, 20);
  if (email) {
    const matches = tx.select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email))
      .limit(1)
      .all();
    if (matches.length === 0) return email;
  }
  return `microsoft+${suffix}@identity.invalid`;
}

async function uniqueUsernameAsync(tx, base) {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const suffix = attempt === 0 ? '' : `_${attempt + 1}`;
    const candidate = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    const matches = await tx.select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.username, candidate))
      .limit(1);
    if (matches.length === 0) return candidate;
  }
  throw new Error('Could not choose a unique Microsoft account username.');
}

async function uniqueEmailAsync(tx, email, subject) {
  const suffix = createHash('sha256').update(subject).digest('hex').slice(0, 20);
  if (email) {
    const matches = await tx.select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email))
      .limit(1);
    if (matches.length === 0) return email;
  }
  return `microsoft+${suffix}@identity.invalid`;
}

function findIdentitySync(tx, subject) {
  return tx.select().from(schema.authIdentities).where(and(
    eq(schema.authIdentities.provider, MICROSOFT_PROVIDER),
    eq(schema.authIdentities.subject, subject),
  )).limit(1).all()[0] || null;
}

async function findIdentityAsync(tx, subject) {
  return (await tx.select().from(schema.authIdentities).where(and(
    eq(schema.authIdentities.provider, MICROSOFT_PROVIDER),
    eq(schema.authIdentities.subject, subject),
  )).limit(1))[0] || null;
}

function findUserSync(tx, userId) {
  return tx.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1).all()[0] || null;
}

async function findUserAsync(tx, userId) {
  return (await tx.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1))[0] || null;
}

/** Find an existing Microsoft identity or safely provision a read-only viewer. */
export async function resolveMicrosoftUser(claims) {
  const subject = providerSubject(claims);
  const existingIdentity = await db.select().from(schema.authIdentities).where(and(
    eq(schema.authIdentities.provider, MICROSOFT_PROVIDER),
    eq(schema.authIdentities.subject, subject),
  )).limit(1);
  if (existingIdentity[0]) {
    const existingUser = await db.select().from(schema.users)
      .where(eq(schema.users.id, existingIdentity[0].userId)).limit(1);
    if (existingUser[0]) return existingUser[0];
  }

  const email = normalizedEmail(claims);
  const base = usernameBase(claims, subject);
  const id = randomUUID();
  const now = new Date();
  const identity = {
    provider: MICROSOFT_PROVIDER,
    subject,
    userId: id,
    email,
    createdAt: now,
  };

  const createUser = (tx) => {
    const duplicateIdentity = findIdentitySync(tx, subject);
    if (duplicateIdentity) return findUserSync(tx, duplicateIdentity.userId);
    const user = {
      id,
      username: uniqueUsername(tx, base),
      email: uniqueEmail(tx, email, subject),
      passwordHash: EXTERNAL_PASSWORD_SENTINEL,
      role: 'viewer',
      createdAt: now,
      updatedAt: now,
    };
    tx.insert(schema.users).values(user).run();
    tx.insert(schema.authIdentities).values(identity).run();
    return user;
  };

  const createUserAsync = async (tx) => {
    const duplicateIdentity = await findIdentityAsync(tx, subject);
    if (duplicateIdentity) return findUserAsync(tx, duplicateIdentity.userId);
    const user = {
      id,
      username: await uniqueUsernameAsync(tx, base),
      email: await uniqueEmailAsync(tx, email, subject),
      passwordHash: EXTERNAL_PASSWORD_SENTINEL,
      role: 'viewer',
      createdAt: now,
      updatedAt: now,
    };
    await tx.insert(schema.users).values(user);
    await tx.insert(schema.authIdentities).values(identity);
    return user;
  };

  try {
    return isSqlite
      ? db.transaction(createUser, { behavior: 'immediate' })
      : await db.transaction(createUserAsync);
  } catch (error) {
    // A simultaneous first login can win the provider/subject unique key. In
    // that case use the identity it created rather than failing the login.
    const racedIdentity = await db.select().from(schema.authIdentities).where(and(
      eq(schema.authIdentities.provider, MICROSOFT_PROVIDER),
      eq(schema.authIdentities.subject, subject),
    )).limit(1);
    if (racedIdentity[0]) {
      const racedUser = await db.select().from(schema.users)
        .where(eq(schema.users.id, racedIdentity[0].userId)).limit(1);
      if (racedUser[0]) return racedUser[0];
    }
    throw error;
  }
}

/** Attach a verified Microsoft identity to the currently authenticated user. */
export async function linkMicrosoftIdentity(userId, claims) {
  const subject = providerSubject(claims);
  const email = normalizedEmail(claims);
  const now = new Date();

  const linkSync = (tx) => {
    const user = findUserSync(tx, userId);
    if (!user) throw new Error('Dashboard account not found.');
    const existing = findIdentitySync(tx, subject);
    if (existing) {
      if (existing.userId !== userId) throw new Error('This Microsoft account is already linked to another dashboard account.');
      return { linked: true, email: existing.email };
    }
    tx.insert(schema.authIdentities).values({
      provider: MICROSOFT_PROVIDER,
      subject,
      userId,
      email,
      createdAt: now,
    }).run();
    return { linked: true, email };
  };

  const linkAsync = async (tx) => {
    const user = await findUserAsync(tx, userId);
    if (!user) throw new Error('Dashboard account not found.');
    const existing = await findIdentityAsync(tx, subject);
    if (existing) {
      if (existing.userId !== userId) throw new Error('This Microsoft account is already linked to another dashboard account.');
      return { linked: true, email: existing.email };
    }
    await tx.insert(schema.authIdentities).values({
      provider: MICROSOFT_PROVIDER,
      subject,
      userId,
      email,
      createdAt: now,
    });
    return { linked: true, email };
  };

  try {
    return isSqlite
      ? db.transaction(linkSync, { behavior: 'immediate' })
      : await db.transaction(linkAsync);
  } catch (error) {
    const racedIdentity = await db.select().from(schema.authIdentities).where(and(
      eq(schema.authIdentities.provider, MICROSOFT_PROVIDER),
      eq(schema.authIdentities.subject, subject),
    )).limit(1);
    if (racedIdentity[0]?.userId === userId) return { linked: true, email: racedIdentity[0].email };
    if (racedIdentity[0]) throw new Error('This Microsoft account is already linked to another dashboard account.');
    throw error;
  }
}

export async function getLinkedIdentities(userId) {
  return db.select({
    provider: schema.authIdentities.provider,
    email: schema.authIdentities.email,
    createdAt: schema.authIdentities.createdAt,
  }).from(schema.authIdentities).where(eq(schema.authIdentities.userId, userId));
}

export async function unlinkMicrosoftIdentity(userId) {
  const user = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  if (!user[0]) throw new Error('Dashboard account not found.');
  const identities = await getLinkedIdentities(userId);
  const hasAnotherProvider = identities.some((identity) => identity.provider !== MICROSOFT_PROVIDER);
  const hasLocalPassword = typeof user[0].passwordHash === 'string' && /^\$2[aby]\$/.test(user[0].passwordHash);
  const hasBootstrapLogin = userId === 'legacy-admin';
  if (!hasLocalPassword && !hasAnotherProvider && !hasBootstrapLogin) {
    throw new Error('Add another sign-in method before disconnecting Microsoft.');
  }

  await db.delete(schema.authIdentities).where(and(
    eq(schema.authIdentities.provider, MICROSOFT_PROVIDER),
    eq(schema.authIdentities.userId, userId),
  ));
}
