import { getConnInfo } from '@hono/node-server/conninfo';

function clientAddress(context) {
  if (process.env.TRUST_PROXY === 'true') {
    const forwardedFor = context.req.header('x-forwarded-for');
    const forwardedAddress = forwardedFor?.split(',')[0]?.trim();
    if (forwardedAddress) return forwardedAddress.slice(0, 128);
  }

  try {
    return getConnInfo(context).remote?.address || 'unknown';
  } catch {
    return 'unknown';
  }
}

export function createRateLimiter({
  limit = 10,
  windowMs = 15 * 60 * 1000,
  keyExtractor = clientAddress,
  now = Date.now,
  maxKeys = 10_000,
  errorMessage = 'Too many requests. Try again later.',
} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError('Rate limit must be a positive integer.');
  if (!Number.isSafeInteger(windowMs) || windowMs < 1) throw new TypeError('Rate-limit window must be a positive integer.');

  const buckets = new Map();

  return async (context, next) => {
    const timestamp = now();
    const rawKey = keyExtractor(context);
    const key = typeof rawKey === 'string' && rawKey.length > 0 ? rawKey.slice(0, 256) : 'unknown';
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= timestamp) {
      if (buckets.size >= maxKeys) {
        for (const [candidate, value] of buckets) {
          if (value.resetAt <= timestamp) buckets.delete(candidate);
        }
        while (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value);
      }
      bucket = { count: 0, resetAt: timestamp + windowMs };
      buckets.set(key, bucket);
    }

    if (bucket.count >= limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - timestamp) / 1000));
      context.header('Retry-After', String(retryAfterSeconds));
      return context.json({ error: errorMessage }, 429);
    }

    bucket.count += 1;
    return next();
  };
}

export const loginRateLimiter = createRateLimiter({
  limit: 10,
  windowMs: 15 * 60 * 1000,
  errorMessage: 'Too many sign-in attempts. Wait a few minutes before trying again.',
});
