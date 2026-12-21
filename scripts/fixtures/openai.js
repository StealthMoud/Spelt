// Test-only, injected into a disposable helper. No OpenAI connection or real credentials.
import { createHash, generateKeyPairSync } from 'node:crypto';
import { SignJWT } from 'jose';
import assert from 'node:assert/strict';

export const issuer = 'https://auth.openai.com';
export const resource = 'https://api.openai.com/v1';
export const scopes = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';

export function callback(auth, options = {}) {
  const params = new URL(auth).searchParams;
  const result = new URL(params.get('redirect_uri'));
  const client = params.get('client_id');
  const code = Buffer.from(JSON.stringify({
    challenge: params.get('code_challenge'), nonce: params.get('nonce'), ...options
  })).toString('base64url');
  result.searchParams.set('code', code);
  result.searchParams.set('state', params.get('state'));
  if (client === 'dynamic_agent_client') result.searchParams.set('client_id', options.client || 'oaiapp_fixture');
  return result;
}

export function mockOpenAI() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const calls = [];
  let refreshes = 0;
  async function fetcher(url, options = {}) {
    calls.push({ url, options });
    if (url === issuer + '/.well-known/openid-configuration') {
      return Response.json({
        issuer, authorization_endpoint: issuer + '/api/accounts/authorize',
        token_endpoint: issuer + '/token', revocation_endpoint: issuer + '/revoke', jwks_uri: issuer + '/keys'
      });
    }
    if (url === issuer + '/keys') return Response.json({ keys: [publicKey.export({ format: 'jwk' })] });
    if (url === issuer + '/revoke') return new Response(null);
    if (url === issuer + '/token') {
      const fields = Object.fromEntries(options.body);
      assert.equal(fields.resource, resource);
      assert.notEqual(fields.client_id, 'dynamic_agent_client');
      if (fields.grant_type === 'refresh_token') {
        assert.match(fields.refresh_token, /^fixture-refresh/);
        refreshes++;
        return Response.json({ access_token: 'fixture-access-' + refreshes, refresh_token: 'fixture-refresh-' + refreshes, expires_in: 3600 });
      }
      const code = JSON.parse(Buffer.from(fields.code, 'base64url').toString());
      assert.equal(createHash('sha256').update(fields.code_verifier).digest('base64url'), code.challenge);
      const token = await new SignJWT({ nonce: code.nonce, email: 'student@example.test' })
        .setProtectedHeader({ alg: 'RS256' }).setIssuer(issuer).setAudience(code.audience || fields.client_id)
        .setSubject(code.subject || 'student').setIssuedAt().setExpirationTime('1h').sign(privateKey);
      return Response.json({
        access_token: 'fixture-access', id_token: token, refresh_token: 'fixture-refresh',
        expires_in: code.seconds || 3600, scope: code.scopes ?? scopes
      });
    }
    assert.match(options.headers.Authorization, /^Bearer fixture-access/);
    if (url === resource + '/models') {
      return Response.json({ models: [{ visibility: 'hide', slug: 'hidden' }, { visibility: 'list', slug: 'test-mini' }] });
    }
    assert.equal(url, resource + '/responses');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'test-mini');
    assert.equal(body.stream, true);
    assert.equal(body.store, false);
    assert.equal(body.input[0].role, 'user');
    const prompt = body.input[0].content;
    if (prompt === 'limit') return Response.json({ error: { code: 'subscription_sharing_usage_limit_exceeded' } }, { status: 429 });
    const text = body.instructions.includes('JSON object')
      ? JSON.stringify({ definition: 'A strong desire to learn.', example: 'Her academic drive helped her study.' })
      : 'Remember two c’s and two m’s. Give each pair a room.';
    const events = [text.slice(0, 10), text.slice(10)].map(delta => ({ type: 'response.output_text.delta', delta }));
    if (prompt !== 'truncated') events.push({ type: 'response.completed' });
    return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''));
  }
  return { calls, fetcher };
}
