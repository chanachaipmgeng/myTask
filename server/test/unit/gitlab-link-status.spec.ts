import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { gitlabLinkStatus } from '../../../shared/domain/gitlab-username';
import { pickGitLabSettings } from '../../src/integrations/gitlab/gitlab-resolver';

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
