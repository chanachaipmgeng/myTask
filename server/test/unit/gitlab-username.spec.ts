import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  gitlabUsernameCandidate,
  GitLabUsernameFixChange,
} from '../../../shared/domain/gitlab-username';
import { GitLabClient, GitLabUserSummary } from '../../src/integrations/gitlab/gitlab.client';
import {
  applyGitLabUsernameFixes,
  checkGitLabUsernames,
  GITLAB_USERNAME_FIX_AUDIT_ACTION,
  GitLabUserLookup,
  GitLabUsernamePerson,
} from '../../src/integrations/gitlab/gitlab-username';

/** Fake GitLab: `users` by username, `search` term → result list. */
function fakeGitLab(users: Record<string, number>, search: Record<string, GitLabUserSummary[]> = {}) {
  const calls = { resolve: [] as string[], search: [] as string[], forgot: [] as string[] };
  const lookup: GitLabUserLookup = {
    async resolveUserId(user: string) {
      calls.resolve.push(user);
      return users[user.toLowerCase()] ?? null;
    },
    async searchUsers(term: string) {
      calls.search.push(term);
      return search[term.toLowerCase()] ?? [];
    },
    forgetUsers(names) {
      for (const n of names) if (n) calls.forgot.push(n);
    },
  };
  return { lookup, calls };
}

function fakeStore(people: GitLabUsernamePerson[]) {
  const saved: GitLabUsernameFixChange[][] = [];
  const audits: Array<{ actorId: string | null; action: string; target: string | null; detail: unknown }> = [];
  return {
    saved,
    audits,
    store: {
      listPeople: async () => people,
      saveUsernames: async (changes: readonly GitLabUsernameFixChange[]) => {
        saved.push([...changes]);
      },
      audit: async (actorId: string | null, action: string, target: string | null, detail: unknown) => {
        audits.push({ actorId, action, target, detail });
      },
    },
  };
}

describe('gitlabUsernameCandidate', () => {
  it('extracts the username part of e-mail / domain-style values', () => {
    assert.equal(gitlabUsernameCandidate('aimjit.k@myhr.co.th'), 'aimjit.k');
    assert.equal(gitlabUsernameCandidate('@somchai'), 'somchai');
    assert.equal(gitlabUsernameCandidate('MYHR\\somchai'), 'somchai');
    assert.equal(gitlabUsernameCandidate('https://gitlab.example.com/somchai'), 'somchai');
    assert.equal(gitlabUsernameCandidate('somchai'), null);
    assert.equal(gitlabUsernameCandidate(''), null);
  });
});

describe('checkGitLabUsernames', () => {
  it('marks ok / not-found / empty and suggests the local part of an e-mail', async () => {
    const { lookup } = fakeGitLab({ somchai: 1, 'aimjit.k': 2 });
    const result = await checkGitLabUsernames(
      [
        { id: 'p1', nickname: 'Somchai', gitlabUsername: 'somchai' },
        { id: 'p2', nickname: 'Aimjit', gitlabUsername: 'aimjit.k@myhr.co.th' },
        { id: 'p3', nickname: 'Ghost', gitlabUsername: 'no-such-user' },
        { id: 'p4', nickname: 'Blank', gitlabUsername: '  ' },
        { id: 'p5', nickname: 'Null', gitlabUsername: null },
      ],
      lookup,
    );
    const byId = new Map(result.rows.map((r) => [r.personId, r]));
    assert.equal(byId.get('p1')?.status, 'ok');
    assert.equal(byId.get('p2')?.status, 'not-found');
    assert.equal(byId.get('p2')?.suggestion, 'aimjit.k');
    assert.equal(byId.get('p2')?.suggestionSource, 'local-part');
    assert.equal(byId.get('p3')?.status, 'not-found');
    assert.equal(byId.get('p3')?.suggestion ?? null, null);
    assert.equal(byId.get('p4')?.status, 'empty');
    assert.equal(byId.get('p5')?.status, 'empty');
    assert.deepEqual(result.counts, { total: 5, ok: 1, notFound: 2, empty: 2, error: 0, withSuggestion: 1 });
    assert.equal(result.ok, true);
  });

  it('falls back to a unique e-mail search hit, and skips usernames someone else already has', async () => {
    const { lookup } = fakeGitLab(
      { taken: 9 },
      { 'kanya.s@myhr.co.th': [{ id: 7, username: 'kanyas', state: 'active' }] },
    );
    const result = await checkGitLabUsernames(
      [
        { id: 'p1', nickname: 'Kanya', gitlabUsername: 'kanya.s@myhr.co.th' },
        { id: 'p2', nickname: 'Dup', gitlabUsername: 'taken@myhr.co.th' },
        { id: 'p3', nickname: 'Owner', gitlabUsername: 'taken' },
      ],
      lookup,
    );
    const byId = new Map(result.rows.map((r) => [r.personId, r]));
    assert.equal(byId.get('p1')?.suggestion, 'kanyas');
    assert.equal(byId.get('p1')?.suggestionSource, 'search-email');
    assert.equal(byId.get('p2')?.status, 'not-found');
    assert.equal(byId.get('p2')?.suggestion ?? null, null);
  });

  it('reports GitLab failures as error, not as not-found', async () => {
    const lookup: GitLabUserLookup = {
      resolveUserId: async () => {
        throw new Error('GitLab circuit open');
      },
      searchUsers: async () => [],
      forgetUsers: () => undefined,
    };
    const result = await checkGitLabUsernames([{ id: 'p1', nickname: 'A', gitlabUsername: 'a' }], lookup);
    assert.equal(result.rows[0]?.status, 'error');
    assert.equal(result.counts.notFound, 0);
    assert.equal(result.ok, false);
  });
});

describe('applyGitLabUsernameFixes', () => {
  const people: GitLabUsernamePerson[] = [
    { id: 'p1', nickname: 'Aimjit', gitlabUsername: 'aimjit.k@myhr.co.th', active: true },
    { id: 'p2', nickname: 'Ghost', gitlabUsername: 'no-such-user', active: true },
    { id: 'p3', nickname: 'Owner', gitlabUsername: 'somchai', active: true },
  ];

  it('rejects the whole batch when a new username does not resolve on GitLab', async () => {
    const { lookup, calls } = fakeGitLab({ 'aimjit.k': 2 });
    const { store, saved, audits } = fakeStore(people);
    const result = await applyGitLabUsernameFixes(
      [
        { personId: 'p1', username: 'aimjit.k' },
        { personId: 'p2', username: 'still-missing' },
      ],
      lookup,
      store,
      'admin-1',
    );
    assert.equal(result.ok, false);
    assert.equal(result.changed, 0);
    assert.deepEqual(result.rejected.map((r) => r.personId), ['p2']);
    assert.match(result.rejected[0]!.reason, /ไม่พบ/);
    assert.equal(saved.length, 0);
    assert.equal(audits.length, 0);
    // The cached miss is dropped before validating, so a just-created account counts.
    assert.ok(calls.forgot.includes('still-missing'));
  });

  it('rejects e-mails, unknown people and usernames already used by someone else', async () => {
    const { lookup } = fakeGitLab({ somchai: 3 });
    const { store, saved } = fakeStore(people);
    const result = await applyGitLabUsernameFixes(
      [
        { personId: 'p1', username: 'x@myhr.co.th' },
        { personId: 'p2', username: 'somchai' },
        { personId: 'nobody', username: null },
      ],
      lookup,
      store,
      'admin-1',
    );
    assert.equal(result.ok, false);
    assert.equal(result.rejected.length, 3);
    assert.equal(saved.length, 0);
  });

  it('saves set + clear, writes one audit entry per person and drops the cached names', async () => {
    const { lookup, calls } = fakeGitLab({ 'aimjit.k': 2 });
    const { store, saved, audits } = fakeStore(people);
    const result = await applyGitLabUsernameFixes(
      [
        { personId: 'p1', username: 'aimjit.k' },
        { personId: 'p2', username: null },
      ],
      lookup,
      store,
      'admin-1',
    );
    assert.equal(result.ok, true);
    assert.equal(result.changed, 2);
    assert.deepEqual(saved, [
      [
        { personId: 'p1', from: 'aimjit.k@myhr.co.th', to: 'aimjit.k' },
        { personId: 'p2', from: 'no-such-user', to: null },
      ],
    ]);
    assert.deepEqual(
      audits.map((a) => [a.actorId, a.action, a.target]),
      [
        ['admin-1', GITLAB_USERNAME_FIX_AUDIT_ACTION, 'p1'],
        ['admin-1', GITLAB_USERNAME_FIX_AUDIT_ACTION, 'p2'],
      ],
    );
    assert.deepEqual(audits[1]!.detail, { from: 'no-such-user', to: null, mode: 'clear' });
    for (const name of ['aimjit.k@myhr.co.th', 'aimjit.k', 'no-such-user']) {
      assert.ok(calls.forgot.includes(name), `forgot ${name}`);
    }
  });

  it('refuses an empty or malformed body', async () => {
    const { lookup } = fakeGitLab({});
    const { store } = fakeStore(people);
    assert.equal((await applyGitLabUsernameFixes(undefined, lookup, store, null)).ok, false);
    assert.equal((await applyGitLabUsernameFixes([], lookup, store, null)).ok, false);
    assert.equal((await applyGitLabUsernameFixes([{ username: 'a' }], lookup, store, null)).ok, false);
  });
});

describe('GitLabClient user cache', () => {
  it('forgetUsers drops a cached miss so the next lookup asks GitLab again', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const client = new GitLabClient('https://gl-forget.example', 'tok', fetchImpl);
    assert.equal(await client.resolveUserId('nobody-here'), null);
    assert.equal(await client.resolveUserId('nobody-here'), null);
    assert.equal(calls, 1);
    client.forgetUsers(['Nobody-Here']);
    assert.equal(await client.resolveUserId('nobody-here'), null);
    assert.equal(calls, 2);
  });

  it('searchUsers keeps only well-formed users', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      assert.match(String(input), /\/api\/v4\/users\?search=kanya&per_page=20/);
      return new Response(JSON.stringify([{ id: 1, username: 'kanya' }, { id: 'x' }, null]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const client = new GitLabClient('https://gl-search.example', 'tok', fetchImpl);
    const users = await client.searchUsers('kanya');
    assert.deepEqual(users.map((u) => u.username), ['kanya']);
  });
});
