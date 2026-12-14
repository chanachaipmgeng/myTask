import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { gitlabLinkStatus, mrsInvolving } from '../../../shared/domain/gitlab-username';
import {
  clearGitLabTokenChecks,
  pickGitLabSettings,
  usableGitLabToken,
} from '../../src/integrations/gitlab/gitlab-resolver';

describe('GitLab settings precedence', () => {
  const env = { url: 'https://env.example.com', apiToken: 'env-token', projectIds: ['1'] };

  it('uses the token saved on /integrations over GITLAB_API_TOKEN', () => {
    const picked = pickGitLabSettings(env, { baseUrl: 'https://saved.example.com/', projectIds: ['48'], token: 'saved-token' });
    assert.equal(picked.token, 'saved-token');
    assert.equal(picked.tokenSource, 'saved');
    assert.equal(picked.baseUrl, 'https://saved.example.com');
    assert.deepEqual(picked.projectIds, ['48']);
  });

  it('falls back to .env for anything not saved', () => {
    const picked = pickGitLabSettings(env, { baseUrl: '', projectIds: [], token: null });
    assert.equal(picked.token, 'env-token');
    assert.equal(picked.tokenSource, 'env');
    assert.equal(picked.baseUrl, 'https://env.example.com');
    assert.deepEqual(picked.projectIds, ['1']);
  });

  it('reports no token when neither is set', () => {
    const picked = pickGitLabSettings({ ...env, apiToken: ' ' }, { baseUrl: '', projectIds: [], token: '' });
    assert.equal(picked.token, '');
    assert.equal(picked.tokenSource, 'none');
  });
});

describe('GitLab link status for people pages', () => {
  it('shows the last check while the username is unchanged', () => {
    assert.equal(gitlabLinkStatus('Anan.A', { username: 'anan.a', status: 'ok' }), 'ok');
    assert.equal(gitlabLinkStatus('gone', { username: 'gone', status: 'not-found' }), 'not-found');
  });

  it('marks a changed or never-checked username as unchecked, and a blank one as empty', () => {
    assert.equal(gitlabLinkStatus('new.name', { username: 'old.name', status: 'not-found' }), 'unchecked');
    assert.equal(gitlabLinkStatus('someone', null), 'unchecked');
    assert.equal(gitlabLinkStatus('  ', { username: 'x', status: 'ok' }), 'empty');
    assert.equal(gitlabLinkStatus(null, undefined), 'empty');
  });
});

describe('saved GitLab token fallback', () => {
  const base = 'https://git.example.com';
  const fakeFetch = (status: number, calls: string[]) =>
    (async (_url: unknown, init?: RequestInit) => {
      calls.push(String((init?.headers as Record<string, string>)['PRIVATE-TOKEN']));
      return new Response('{}', { status });
    }) as unknown as typeof fetch;

  it('uses the .env token when GitLab rejects the saved one, and checks only once', async () => {
    clearGitLabTokenChecks();
    const calls: string[] = [];
    const f = fakeFetch(401, calls);
    assert.equal(await usableGitLabToken(base, 'revoked', 'saved', 'env-new', f), 'env-new');
    assert.equal(await usableGitLabToken(base, 'revoked', 'saved', 'env-new', f), 'env-new');
    assert.deepEqual(calls, ['revoked']);
  });

  it('keeps the saved token when it works or GitLab is down', async () => {
    clearGitLabTokenChecks();
    assert.equal(await usableGitLabToken(base, 'good', 'saved', 'env', fakeFetch(200, [])), 'good');
    clearGitLabTokenChecks();
    const down = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    assert.equal(await usableGitLabToken(base, 'good', 'saved', 'env', down), 'good');
  });

  it('does not call GitLab when there is nothing to fall back to', async () => {
    clearGitLabTokenChecks();
    const calls: string[] = [];
    assert.equal(await usableGitLabToken(base, 'saved', 'saved', '', fakeFetch(401, calls)), 'saved');
    assert.equal(await usableGitLabToken(base, 'same', 'saved', 'same', fakeFetch(401, calls)), 'same');
    assert.equal(await usableGitLabToken(base, 'env', 'env', 'env', fakeFetch(401, calls)), 'env');
    assert.deepEqual(calls, []);
  });
});

describe('mrsInvolving (team filter for the MR queue)', () => {
  const mrs = [
    { iid: 1, author: 'Alice', reviewers: [] as string[] },
    { iid: 2, author: 'bob', reviewers: ['carol'] },
    { iid: 3, author: 'dave', reviewers: ['erin'] },
  ];

  it('keeps MRs written or reviewed by the team, case-insensitively', () => {
    assert.deepEqual(
      mrsInvolving(mrs, ['alice', ' CAROL ']).map((mr) => mr.iid),
      [1, 2],
    );
  });

  it('keeps nothing when the team has no GitLab usernames', () => {
    assert.deepEqual(mrsInvolving(mrs, ['', '  ']), []);
  });
});
