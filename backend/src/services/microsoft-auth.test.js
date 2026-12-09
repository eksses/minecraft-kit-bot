import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MICROSOFT_CALLBACK_PATH,
  MICROSOFT_OAUTH_COOKIE,
  MicrosoftAuthError,
  MicrosoftAuthService,
} from './microsoft-auth.js';

const tenantId = '11111111-1111-4111-8111-111111111111';
const clientId = '22222222-2222-4222-8222-222222222222';
const baseConfig = {
  MICROSOFT_CLIENT_ID: clientId,
  MICROSOFT_CLIENT_SECRET: 'test-client-secret',
  MICROSOFT_TENANT_ID: 'common',
  MICROSOFT_REDIRECT_URI: `http://localhost:8081${MICROSOFT_CALLBACK_PATH}`,
  NODE_ENV: 'test',
};

function createTestService({ config = baseConfig, now = () => Date.now() } = {}) {
  const provider = { authorizationRequest: null, tokenRequest: null, claims: null };
  const settings = { get: (key, fallback) => config[key] ?? fallback };
  const clientFactory = async () => ({
    getAuthCodeUrl: async (request) => {
      provider.authorizationRequest = request;
      const url = new URL('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
      url.searchParams.set('state', request.state);
      url.searchParams.set('nonce', request.nonce);
      url.searchParams.set('code_challenge', request.codeChallenge);
      return url.href;
    },
    acquireTokenByCode: async (request, payload) => {
      provider.tokenRequest = { request, payload };
      return { idTokenClaims: provider.claims };
    },
  });
  const service = new MicrosoftAuthService({ settings, clientFactory, now });
  return { service, provider };
}

function validClaims(nonce) {
  return {
    aud: clientId,
    iss: `https://login.microsoftonline.com/${tenantId}/v2.0`,
    sub: 'provider-subject-123',
    nonce,
    preferred_username: 'kit.operator@example.com',
  };
}

test('Microsoft provider stays disabled until a complete web-app configuration is supplied', () => {
  const { service } = createTestService({ config: { NODE_ENV: 'test' } });
  assert.equal(service.isConfigured(), false);
  assert.equal(service.getProviderSettings(), null);
});

test('Microsoft callback configuration is constrained to the registered HTTPS callback', () => {
  const invalid = {
    ...baseConfig,
    MICROSOFT_REDIRECT_URI: 'https://attacker.example/callback',
  };
  const { service } = createTestService({ config: invalid });
  assert.equal(service.isConfigured(), false);
  assert.throws(() => service.getProviderSettings(), /callback URL/i);
});

test('authorization-code flow uses state, nonce, and S256 PKCE, then validates them exactly once', async () => {
  const { service, provider } = createTestService();
  const started = await service.begin({ returnOrigin: 'http://localhost:5173' });
  const authorizationUrl = new URL(started.authorizationUrl);
  assert.equal(authorizationUrl.hostname, 'login.microsoftonline.com');
  assert.equal(started.state.length, 43);
  assert.equal(provider.authorizationRequest.state, started.state);
  assert.equal(provider.authorizationRequest.nonce.length, 43);
  assert.equal(provider.authorizationRequest.codeChallengeMethod, 'S256');
  assert.equal(provider.authorizationRequest.codeChallenge.length, 43);
  assert.equal(provider.authorizationRequest.redirectUri, baseConfig.MICROSOFT_REDIRECT_URI);
  assert.equal(MICROSOFT_OAUTH_COOKIE, 'microsoft_oauth_state');

  await assert.rejects(
    service.complete({ state: started.state, cookieState: 'wrong-state', code: 'auth-code' }),
    /state validation failed/i,
  );
  provider.claims = validClaims(provider.authorizationRequest.nonce);
  const completed = await service.complete({
    state: started.state,
    cookieState: started.state,
    code: 'auth-code',
  });
  assert.equal(completed.claims.sub, 'provider-subject-123');
  assert.equal(completed.flow.returnOrigin, 'http://localhost:5173');
  assert.equal(provider.tokenRequest.request.codeVerifier.length, 43);
  assert.equal(provider.tokenRequest.payload.state, started.state);
  await assert.rejects(
    service.complete({ state: started.state, cookieState: started.state, code: 'auth-code' }),
    /expired/i,
  );
});

test('Microsoft callback rejects a mismatched nonce and preserves the linked-account context', async () => {
  const { service, provider } = createTestService();
  const started = await service.begin({ userId: 'viewer-id', returnOrigin: 'https://dashboard.example' });
  provider.claims = validClaims('different-nonce');
  await assert.rejects(
    service.complete({ state: started.state, cookieState: started.state, code: 'auth-code' }),
    (error) => {
      assert.equal(error.code, 'microsoft_invalid_response');
      assert.equal(error.flow.userId, 'viewer-id');
      assert.equal(error.flow.returnOrigin, 'https://dashboard.example');
      return true;
    },
  );
});

test('pending Microsoft sign-in state expires after ten minutes', async () => {
  let clock = 1_000_000;
  const { service } = createTestService({ now: () => clock });
  const started = await service.begin();
  clock += 10 * 60 * 1000;
  await assert.rejects(
    service.complete({ state: started.state, cookieState: started.state, code: 'auth-code' }),
    /expired/i,
  );
});
