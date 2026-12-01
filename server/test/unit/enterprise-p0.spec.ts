import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, it } from 'node:test';
import { DEFAULT_RUBRICS, RubricDefinition } from '../../../shared/domain/rubrics';
import {
  FORMULA_VERSION,
  buildTicketScoreLedger,
  compareScoreTotals,
  rubricFingerprint,
  scoreOptionsFromRubrics,
  stableStringify,
  ticketInputHash,
} from '../../../shared/domain/score-ledger';
import { scoreTicket } from '../../../shared/domain/scoring';
import { REFERENCE_BUG_ID, REFERENCE_SPIKE_ID, SEED_TICKETS } from '../../../shared/seed';
import { claimEmail, emailDomainAllowed, Jwk, pkceChallenge, verifyIdToken } from '../../src/auth/oidc';
import { PiiMasker } from '../../src/common/pii-mask';
import { readConfig } from '../../src/config';

const PROD_KEY = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6';

describe('Enterprise P0 #1 — Score Ledger', () => {
  const rubrics = Object.values(DEFAULT_RUBRICS);

  it('matches scoreTicket exactly for every seed ticket', () => {
    const ledger = buildTicketScoreLedger(SEED_TICKETS, rubrics);
    const options = scoreOptionsFromRubrics(rubrics);
    assert.equal(ledger.length, SEED_TICKETS.length);
    for (const row of ledger) {
      const ticket = SEED_TICKETS.find((t) => t.id === row.ticketId)!;
      assert.deepEqual(row.score, scoreTicket(ticket, options));
      assert.equal(row.formulaVersion, FORMULA_VERSION);
    }
  });

  it('keeps the locked reference totals (IMP-100 and RD-SPIKE = 100)', () => {
    const ledger = buildTicketScoreLedger(SEED_TICKETS, rubrics);
    assert.equal(ledger.find((r) => r.ticketId === REFERENCE_BUG_ID)?.total, 100);
    const spike = SEED_TICKETS.find((t) => t.id === REFERENCE_SPIKE_ID)!;
    assert.equal(ledger.find((r) => r.ticketId === REFERENCE_SPIKE_ID)?.total, scoreTicket(spike).total);
  });

  it('rubric fingerprint is order-independent and moves when params change', () => {
    const a = rubricFingerprint(rubrics);
    assert.equal(a, rubricFingerprint([...rubrics].reverse()));
    const edited: RubricDefinition[] = rubrics.map((r) =>
      r.rubric_id === 'RUB-SIZE-M' ? { ...r, params: { ...r.params, max_ratio: 1.6 } } : r,
    );
    assert.notEqual(a, rubricFingerprint(edited));
  });

  it('input hash ignores key order but tracks values', () => {
    const t = SEED_TICKETS[0]!;
    const reordered = Object.fromEntries(Object.entries(t).reverse()) as typeof t;
    assert.equal(ticketInputHash(t), ticketInputHash(reordered));
    assert.notEqual(ticketInputHash(t), ticketInputHash({ ...t, actualMd: t.actualMd + 1 }));
    assert.equal(stableStringify({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
  });

  it('flags totals that differ between server and browser', () => {
    const mismatches = compareScoreTotals(
      [
        { ticketId: 'A', total: 80 },
        { ticketId: 'B', total: null },
        { ticketId: 'C', total: 90 },
      ],
      new Map<string, number | null>([
        ['A', 80],
        ['B', null],
        ['C', 85],
      ]),
    );
    assert.deepEqual(mismatches, [{ ticketId: 'C', serverTotal: 90, clientTotal: 85 }]);
  });
});

describe('Enterprise P0 #2 — OIDC (Entra ID)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as Jwk), kid: 'k1', use: 'sig' };
  const issuer = 'https://login.microsoftonline.com/tenant-id/v2.0';
  const now = 1_800_000_000;

  function makeToken(claims: Record<string, unknown>, kid = 'k1'): string {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid })).toString('base64url');
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const sig = sign('sha256', Buffer.from(`${header}.${payload}`), privateKey).toString('base64url');
    return `${header}.${payload}.${sig}`;
  }

  const good = { iss: issuer, aud: 'client-1', sub: 'sub-1', exp: now + 600, nonce: 'n1', email: 'A@MyHR.co.th' };
  const expected = { issuer, clientId: 'client-1', nonce: 'n1', nowSec: now };

  it('accepts a correctly signed token', () => {
    const claims = verifyIdToken(makeToken(good), [jwk], expected);
    assert.equal(claims.sub, 'sub-1');
    assert.equal(claimEmail(claims), 'a@myhr.co.th');
  });

  it('rejects tampered, expired, wrong audience, wrong nonce and alg=none tokens', () => {
    const token = makeToken(good);
    const [h, , s] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...good, sub: 'admin' })).toString('base64url');
    assert.throws(() => verifyIdToken(`${h}.${forged}.${s}`, [jwk], expected), /signature/);
    assert.throws(() => verifyIdToken(makeToken({ ...good, exp: now - 3600 }), [jwk], expected), /expired/);
    assert.throws(() => verifyIdToken(makeToken({ ...good, aud: 'other' }), [jwk], expected), /audience/);
    assert.throws(() => verifyIdToken(makeToken({ ...good, nonce: 'x' }), [jwk], expected), /nonce/);
    assert.throws(() => verifyIdToken(makeToken({ ...good, iss: 'https://evil' }), [jwk], expected), /issuer/);
    assert.throws(() => verifyIdToken(makeToken(good, 'unknown'), [jwk], expected), /signing key/);
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(good)).toString('base64url')}.`;
    assert.throws(() => verifyIdToken(none, [jwk], expected), /not allowed/);
  });

  it('falls back to preferred_username and enforces the domain allow-list', () => {
    assert.equal(claimEmail({ ...good, email: undefined, preferred_username: 'b@myhr.co.th' }), 'b@myhr.co.th');
    assert.equal(claimEmail({ ...good, email: undefined, preferred_username: 'not-an-email' }), null);
    assert.equal(emailDomainAllowed('a@myhr.co.th', ['myhr.co.th']), true);
    assert.equal(emailDomainAllowed('a@gmail.com', ['myhr.co.th']), false);
    assert.equal(emailDomainAllowed(null, ['myhr.co.th']), false);
    assert.equal(emailDomainAllowed(null, []), true);
  });

  it('computes the RFC 7636 S256 PKCE challenge', () => {
    assert.equal(
      pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('enables OIDC only when issuer, client id and secret are all set', () => {
    assert.equal(readConfig({ OIDC_ISSUER_URL: issuer, OIDC_CLIENT_ID: 'c' }).oidc.enabled, false);
    const cfg = readConfig({
      OIDC_ISSUER_URL: `${issuer}/`,
      OIDC_CLIENT_ID: 'c',
      OIDC_CLIENT_SECRET: 's',
      OIDC_ALLOWED_EMAIL_DOMAINS: '@MyHR.co.th',
    });
    assert.equal(cfg.oidc.enabled, true);
    assert.equal(cfg.oidc.issuerUrl, issuer);
    assert.deepEqual(cfg.oidc.allowedEmailDomains, ['myhr.co.th']);
  });
});

describe('Enterprise P0 #3 — PDPA controls', () => {
  it('masks names and emails before AI calls and restores them in the reply', () => {
    const masker = new PiiMasker([
      { id: 'p2', nickname: 'บอล', fullName: 'สมชาย ใจดี', email: 'somchai@myhr.co.th' },
      { id: 'p1', nickname: 'Ann', fullName: 'Ann Smith', gitlabUsername: 'ann.s' },
      { id: 'p3', nickname: 'Ae', fullName: '' },
    ]);
    const prompt = 'สมชาย ใจดี (บอล) ส่งงาน, Ann Smith review, mail somchai@myhr.co.th, Aero module';
    const masked = masker.mask(prompt);
    assert.ok(!masked.includes('สมชาย'));
    assert.ok(!masked.includes('Ann'));
    assert.ok(!masked.includes('somchai@'));
    assert.ok(masked.includes('Aero module'), 'short latin nicknames must not eat other words');
    assert.equal(masker.unmask('บุคคล-01 ช่วย บุคคล-02'), 'Ann ช่วย บอล');
  });

  it('keeps personal data inside the org gateway by default in production', () => {
    const prod = readConfig({ NODE_ENV: 'production', TOKEN_ENC_KEY: PROD_KEY });
    assert.equal(prod.privacy.aiAllowExternalProvider, false);
    assert.equal(prod.privacy.aiMaskPersonalData, true);
    assert.equal(prod.privacy.retentionDays.audit, 1825);
    const optIn = readConfig({ NODE_ENV: 'production', TOKEN_ENC_KEY: PROD_KEY, AI_ALLOW_EXTERNAL_PROVIDER: 'true' });
    assert.equal(optIn.privacy.aiAllowExternalProvider, true);
    const dev = readConfig({ RETENTION_SYNC_RUNS_DAYS: '0' });
    assert.equal(dev.privacy.aiAllowExternalProvider, true);
    assert.equal(dev.privacy.retentionDays.syncRuns, 0);
  });
});
