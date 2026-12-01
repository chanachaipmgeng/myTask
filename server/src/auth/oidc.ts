import { createHash, createPublicKey, JsonWebKey, verify as cryptoVerify } from 'node:crypto';
import { randomToken } from '../common/crypto';

/**
 * Minimal OpenID Connect relying party (authorization code + PKCE), no extra dependencies.
 * Built for Microsoft Entra ID but works with any standards-compliant issuer
 * (Keycloak, Okta, Google Workspace). Enterprise P0 #2.
 */

export interface OidcDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

export interface OidcTransaction {
  state: string;
  nonce: string;
  verifier: string;
}

export interface OidcClaims {
  iss: string;
  sub: string;
  aud: string | string[];
  exp: number;
  iat?: number;
  nbf?: number;
  nonce?: string;
  email?: string;
  preferred_username?: string;
  upn?: string;
  name?: string;
  tid?: string;
  [key: string]: unknown;
}

export interface Jwk extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

const CLOCK_SKEW_SEC = 120;
const CACHE_MS = 60 * 60 * 1000;

const discoveryCache = new Map<string, { at: number; value: OidcDiscovery }>();
const jwksCache = new Map<string, { at: number; keys: Jwk[] }>();

export function resetOidcCachesForTest(): void {
  discoveryCache.clear();
  jwksCache.clear();
}

export async function discover(issuerUrl: string, fetchImpl: typeof fetch = fetch): Promise<OidcDiscovery> {
  const key = issuerUrl.replace(/\/+$/, '');
  const cached = discoveryCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) {
    return cached.value;
  }
  const res = await fetchImpl(`${key}/.well-known/openid-configuration`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`OIDC discovery failed (${res.status})`);
  }
  const value = (await res.json()) as OidcDiscovery;
  if (!value.authorization_endpoint || !value.token_endpoint || !value.jwks_uri || !value.issuer) {
    throw new Error('OIDC discovery document is missing required endpoints');
  }
  discoveryCache.set(key, { at: Date.now(), value });
  return value;
}

export function newTransaction(): OidcTransaction {
  return { state: randomToken(16), nonce: randomToken(16), verifier: randomToken(48) };
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function buildAuthorizeUrl(
  discovery: OidcDiscovery,
  opts: { clientId: string; redirectUri: string; scopes: string; tx: OidcTransaction },
): string {
  const params = new URLSearchParams({
    client_id: opts.clientId,
    response_type: 'code',
    redirect_uri: opts.redirectUri,
    scope: opts.scopes,
    state: opts.tx.state,
    nonce: opts.tx.nonce,
    code_challenge: pkceChallenge(opts.tx.verifier),
    code_challenge_method: 'S256',
    response_mode: 'query',
  });
  return `${discovery.authorization_endpoint}?${params.toString()}`;
}

export async function exchangeCode(
  discovery: OidcDiscovery,
  opts: { clientId: string; clientSecret: string; redirectUri: string; code: string; verifier: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ idToken: string }> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: opts.code,
    redirect_uri: opts.redirectUri,
    client_id: opts.clientId,
    client_secret: opts.clientSecret,
    code_verifier: opts.verifier,
  });
  const res = await fetchImpl(discovery.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`OIDC token exchange failed (${res.status})`);
  }
  const json = (await res.json()) as { id_token?: string };
  if (!json.id_token) {
    throw new Error('OIDC token response has no id_token');
  }
  return { idToken: json.id_token };
}

export async function fetchJwks(jwksUri: string, force = false, fetchImpl: typeof fetch = fetch): Promise<Jwk[]> {
  const cached = jwksCache.get(jwksUri);
  if (!force && cached && Date.now() - cached.at < CACHE_MS) {
    return cached.keys;
  }
  const res = await fetchImpl(jwksUri, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) {
    throw new Error(`OIDC JWKS fetch failed (${res.status})`);
  }
  const json = (await res.json()) as { keys?: Jwk[] };
  const keys = json.keys ?? [];
  jwksCache.set(jwksUri, { at: Date.now(), keys });
  return keys;
}

const ALGS: Record<string, { hash: string; kty: string; dsa?: boolean }> = {
  RS256: { hash: 'sha256', kty: 'RSA' },
  RS384: { hash: 'sha384', kty: 'RSA' },
  RS512: { hash: 'sha512', kty: 'RSA' },
  ES256: { hash: 'sha256', kty: 'EC', dsa: true },
  ES384: { hash: 'sha384', kty: 'EC', dsa: true },
};

function decodeSegment<T>(segment: string): T {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as T;
}

/**
 * Verifies signature and standard claims of an ID token. `keys` is the issuer's JWKS.
 * Throws with a short reason on any failure.
 */
export function verifyIdToken(
  idToken: string,
  keys: readonly Jwk[],
  expected: { issuer: string; clientId: string; nonce: string; nowSec?: number },
): OidcClaims {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('id_token is not a JWS');
  }
  const [h, p, s] = parts as [string, string, string];
  const header = decodeSegment<{ alg?: string; kid?: string }>(h);
  const alg = ALGS[header.alg ?? ''];
  if (!alg) {
    throw new Error(`id_token alg ${header.alg ?? 'none'} not allowed`);
  }
  const candidates = keys.filter(
    (k) => k.kty === alg.kty && (!header.kid || k.kid === header.kid) && (!k.use || k.use === 'sig'),
  );
  if (candidates.length === 0) {
    throw new Error('no matching signing key');
  }
  const signingInput = Buffer.from(`${h}.${p}`);
  const signature = Buffer.from(s, 'base64url');
  const ok = candidates.some((jwk) => {
    try {
      const key = createPublicKey({ key: jwk as JsonWebKey, format: 'jwk' });
      return cryptoVerify(alg.hash, signingInput, alg.dsa ? { key, dsaEncoding: 'ieee-p1363' } : key, signature);
    } catch {
      return false;
    }
  });
  if (!ok) {
    throw new Error('id_token signature invalid');
  }

  const claims = decodeSegment<OidcClaims>(p);
  const now = expected.nowSec ?? Math.floor(Date.now() / 1000);
  if (claims.iss !== expected.issuer) {
    throw new Error('id_token issuer mismatch');
  }
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(expected.clientId)) {
    throw new Error('id_token audience mismatch');
  }
  if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_SEC < now) {
    throw new Error('id_token expired');
  }
  if (typeof claims.nbf === 'number' && claims.nbf - CLOCK_SKEW_SEC > now) {
    throw new Error('id_token not yet valid');
  }
  if (claims.nonce !== expected.nonce) {
    throw new Error('id_token nonce mismatch');
  }
  if (!claims.sub) {
    throw new Error('id_token has no subject');
  }
  return claims;
}

/** Entra ID often omits `email`; fall back to preferred_username / upn when they look like an address. */
export function claimEmail(claims: OidcClaims): string | null {
  for (const candidate of [claims.email, claims.preferred_username, claims.upn]) {
    if (typeof candidate === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(candidate.trim())) {
      return candidate.trim().toLowerCase();
    }
  }
  return null;
}

export function emailDomainAllowed(email: string | null, allowedDomains: readonly string[]): boolean {
  if (allowedDomains.length === 0) return true;
  if (!email) return false;
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  return allowedDomains.includes(domain);
}
