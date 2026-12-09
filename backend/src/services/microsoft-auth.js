import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { ConfidentialClientApplication, LogLevel } from '@azure/msal-node';
import { configService } from './config.js';

export const MICROSOFT_OAUTH_COOKIE = 'microsoft_oauth_state';
export const MICROSOFT_CALLBACK_PATH = '/api/auth/microsoft/callback';
export const MICROSOFT_OAUTH_TTL_MS = 10 * 60 * 1000;
const OAUTH_SCOPES = ['openid', 'profile', 'email'];
const MAX_PENDING_FLOWS = 10_000;

function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function randomToken() {
  return randomBytes(32).toString('base64url');
}

export class MicrosoftAuthError extends Error {
  constructor(message, { code = 'microsoft_failed', flow = null } = {}) {
    super(message);
    this.name = 'MicrosoftAuthError';
    this.code = code;
    this.flow = flow;
  }
}

/**
 * Microsoft OpenID Connect authorization-code flow with PKCE.
 * Pending state, nonce, and PKCE verifiers are kept server-side and bound to
 * an HttpOnly state cookie so a callback cannot be replayed or injected into
 * another browser session.
 */
export class MicrosoftAuthService {
  constructor({ settings = configService, clientFactory, now = Date.now } = {}) {
    this.settings = settings;
    this.clientFactory = clientFactory || (({ clientId, clientSecret, authority }) => (
      new ConfidentialClientApplication({
        auth: { clientId, clientSecret, authority },
        system: {
          loggerOptions: {
            piiLoggingEnabled: false,
            logLevel: LogLevel.Error,
          },
        },
      })
    ));
    this.now = now;
    this.pendingFlows = new Map();
    this.client = null;
    this.clientFingerprint = null;
  }

  getProviderSettings() {
    const clientId = String(this.settings.get('MICROSOFT_CLIENT_ID', '') || '').trim();
    const clientSecret = String(this.settings.get('MICROSOFT_CLIENT_SECRET', '') || '').trim();
    const tenant = String(this.settings.get('MICROSOFT_TENANT_ID', 'common') || 'common').trim();
    const redirectUri = String(this.settings.get('MICROSOFT_REDIRECT_URI', '') || '').trim();
    if (!clientId || !clientSecret || !redirectUri) return null;

    if (!/^[A-Za-z0-9._-]{1,128}$/.test(clientId)) {
      throw new MicrosoftAuthError('Microsoft sign-in has an invalid client ID.', { code: 'microsoft_misconfigured' });
    }
    if (!/^(common|organizations|consumers|[A-Fa-f0-9-]{36})$/.test(tenant)) {
      throw new MicrosoftAuthError('Microsoft sign-in has an invalid tenant ID.', { code: 'microsoft_misconfigured' });
    }

    let callback;
    try {
      callback = new URL(redirectUri);
    } catch {
      throw new MicrosoftAuthError('Microsoft sign-in needs an absolute callback URL.', { code: 'microsoft_misconfigured' });
    }
    const localHttpAllowed = this.settings.get('NODE_ENV', process.env.NODE_ENV) !== 'production'
      && callback.protocol === 'http:'
      && ['localhost', '127.0.0.1', '[::1]'].includes(callback.hostname);
    if ((!['https:', 'http:'].includes(callback.protocol) || (callback.protocol !== 'https:' && !localHttpAllowed))
      || callback.username
      || callback.password
      || callback.search
      || callback.hash
      || callback.pathname !== MICROSOFT_CALLBACK_PATH) {
      throw new MicrosoftAuthError(
        `Microsoft callback URL must use HTTPS and end in ${MICROSOFT_CALLBACK_PATH}.`,
        { code: 'microsoft_misconfigured' },
      );
    }

    return {
      clientId,
      clientSecret,
      tenant,
      redirectUri: callback.href,
      authority: `https://login.microsoftonline.com/${tenant}`,
    };
  }

  isConfigured() {
    try {
      return Boolean(this.getProviderSettings());
    } catch {
      return false;
    }
  }

  async getClient(providerSettings) {
    const fingerprint = createHash('sha256')
      .update(`${providerSettings.clientId}\0${providerSettings.clientSecret}\0${providerSettings.tenant}`)
      .digest('hex');
    if (!this.client || this.clientFingerprint !== fingerprint) {
      this.client = await this.clientFactory(providerSettings);
      this.clientFingerprint = fingerprint;
    }
    return this.client;
  }

  pruneExpiredFlows() {
    const now = this.now();
    for (const [state, flow] of this.pendingFlows) {
      if (flow.expiresAt <= now) this.pendingFlows.delete(state);
    }
    while (this.pendingFlows.size >= MAX_PENDING_FLOWS) {
      const oldest = this.pendingFlows.keys().next().value;
      this.pendingFlows.delete(oldest);
    }
  }

  async begin({ userId = null, returnOrigin = null } = {}) {
    this.pruneExpiredFlows();
    const providerSettings = this.getProviderSettings();
    if (!providerSettings) {
      throw new MicrosoftAuthError('Microsoft sign-in is not configured.', { code: 'microsoft_not_configured' });
    }

    const state = randomToken();
    const codeVerifier = randomToken();
    const nonce = randomToken();
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    const flow = {
      state,
      codeVerifier,
      nonce,
      clientId: providerSettings.clientId,
      redirectUri: providerSettings.redirectUri,
      tenant: providerSettings.tenant,
      userId: userId || null,
      returnOrigin,
      expiresAt: this.now() + MICROSOFT_OAUTH_TTL_MS,
    };

    try {
      const client = await this.getClient(providerSettings);
      const authorizationUrl = await client.getAuthCodeUrl({
        scopes: OAUTH_SCOPES,
        redirectUri: providerSettings.redirectUri,
        responseMode: 'query',
        state,
        nonce,
        codeChallenge,
        codeChallengeMethod: 'S256',
      });
      const parsedAuthorizationUrl = new URL(authorizationUrl);
      if (parsedAuthorizationUrl.protocol !== 'https:'
        || parsedAuthorizationUrl.hostname !== 'login.microsoftonline.com') {
        throw new Error('Unexpected Microsoft authorization endpoint.');
      }
      this.pendingFlows.set(state, flow);
      return { authorizationUrl: parsedAuthorizationUrl.href, state, expiresAt: flow.expiresAt };
    } catch (error) {
      if (error instanceof MicrosoftAuthError) throw error;
      throw new MicrosoftAuthError('Could not start Microsoft sign-in.', { code: 'microsoft_unavailable' });
    }
  }

  async complete({ state, cookieState, code, providerError = '' } = {}) {
    if (!safeEqual(state, cookieState)) {
      throw new MicrosoftAuthError('Microsoft sign-in state validation failed.', { code: 'microsoft_invalid_state' });
    }
    const flow = this.pendingFlows.get(state);
    if (!flow || flow.expiresAt <= this.now()) {
      this.pendingFlows.delete(state);
      throw new MicrosoftAuthError('Microsoft sign-in expired. Please try again.', { code: 'microsoft_expired' });
    }
    this.pendingFlows.delete(state);
    const flowContext = { userId: flow.userId, returnOrigin: flow.returnOrigin };

    if (providerError) {
      throw new MicrosoftAuthError('Microsoft sign-in was cancelled or denied.', {
        code: 'microsoft_cancelled',
        flow: flowContext,
      });
    }
    if (typeof code !== 'string' || !code || code.length > 4096) {
      throw new MicrosoftAuthError('Microsoft did not return an authorization code.', {
        code: 'microsoft_invalid_response',
        flow: flowContext,
      });
    }

    let providerSettings;
    try {
      providerSettings = this.getProviderSettings();
      if (!providerSettings
        || providerSettings.clientId !== flow.clientId
        || providerSettings.redirectUri !== flow.redirectUri
        || providerSettings.tenant !== flow.tenant) {
        throw new Error('Microsoft sign-in settings changed during authorization.');
      }
      const client = await this.getClient(providerSettings);
      const result = await client.acquireTokenByCode({
        code,
        scopes: OAUTH_SCOPES,
        redirectUri: flow.redirectUri,
        codeVerifier: flow.codeVerifier,
        nonce: flow.nonce,
        state: flow.state,
      }, { code, state });
      const claims = result?.idTokenClaims;
      const issuerIsMicrosoft = typeof claims?.iss === 'string'
        && /^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]{36}\/v2\.0$/i.test(claims.iss);
      if (!claims
        || claims.aud !== flow.clientId
        || !issuerIsMicrosoft
        || typeof claims.sub !== 'string'
        || !claims.sub
        || claims.sub.length > 2048
        || !safeEqual(claims.nonce, flow.nonce)) {
        throw new Error('Microsoft identity claims failed validation.');
      }
      return { claims, flow: flowContext };
    } catch (error) {
      if (error instanceof MicrosoftAuthError) {
        error.flow ||= flowContext;
        throw error;
      }
      throw new MicrosoftAuthError('Microsoft sign-in could not be verified. Please try again.', {
        code: 'microsoft_invalid_response',
        flow: flowContext,
      });
    }
  }
}

export const microsoftAuthService = new MicrosoftAuthService();
