const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
].join('; ');

export const securityHeaders = async (context, next) => {
  try {
    await next();
  } finally {
    context.header('X-Content-Type-Options', 'nosniff');
    context.header('X-Frame-Options', 'DENY');
    context.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    context.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    context.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);

    if (process.env.NODE_ENV === 'production') {
      context.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const path = context.req.path;
    if (path === '/api' || path.startsWith('/api/')) {
      context.header('Cache-Control', 'no-store, private');
      context.header('Pragma', 'no-cache');
    }
  }
};
