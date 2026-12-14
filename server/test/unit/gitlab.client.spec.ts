import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GitLabClient } from '../../src/integrations/gitlab/gitlab.client';

describe('GitLabClient', () => {
  it('paginates with x-next-page until exhausted', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      const pageMatch = /(?:\?|&)page=(\d+)/.exec(url);
      const page = pageMatch ? Number(pageMatch[1]) : 1;
      if (page === 1) {
        return new Response(JSON.stringify([{ id: 1, name: 'A' }, { id: 2, name: 'B' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'x-next-page': '2' },
        });
      }
      if (page === 2) {
        return new Response(JSON.stringify([{ id: 3, name: 'C' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('unexpected', { status: 500 });
    };

    const client = new GitLabClient('https://gl.example', 'token', fetchImpl);
    const projects = await client.listProjects();
    assert.equal(projects.length, 3);
    assert.equal(projects[2]?.id, 3);
    assert.ok(calls.length >= 2);
  });

  it('reads only the newest pipeline and the first page of opened merge requests', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/pipelines')) {
        return new Response(
          JSON.stringify([{ id: 9, status: 'success', ref: 'main', web_url: 'https://gl.example/p/9' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify([{ iid: 4, title: 'docs' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const client = new GitLabClient('https://gl.example', 'tok', fetchImpl);
    const pipe = await client.listLatestPipeline('group/app');
    const mrs = await client.listOpenedMergeRequestsPage('group/app', 8);
    assert.equal(pipe?.status, 'success');
    assert.equal(pipe?.ref, 'main');
    assert.equal(mrs.length, 1);
    assert.equal(GitLabClient.projectPipelineStatus('pending'), 'running');
    assert.equal(GitLabClient.projectPipelineStatus('manual'), 'unknown');
    assert.equal(GitLabClient.projectPipelineStatus(undefined), 'unknown');
    assert.ok(calls[0]?.includes('/projects/group%2Fapp/pipelines?per_page=1'));
    assert.ok(calls[1]?.includes('/merge_requests?state=opened&per_page=8'));
    assert.equal(calls.some((url) => url.includes('page=2')), false);
  });

  it('computes commit span from first to last commit date', () => {
    const span = GitLabClient.commitSpan([
      { committed_date: '2026-11-10T08:00:00Z' },
      { created_at: '2026-11-12T09:00:00Z' },
      { committed_date: '2026-11-08T07:00:00Z' },
    ]);
    assert.equal(span.firstCommitOn, '2026-11-08');
    assert.equal(span.lastCommitOn, '2026-11-12');
    assert.equal(span.commitCount, 3);
  });

  it('summarizes discussions into review rounds and unresolved threads', () => {
    const summary = GitLabClient.discussionSummary([
      {
        notes: [
          { system: false, resolvable: true, resolved: true, body: 'nit' },
          { system: false, resolvable: true, resolved: false, body: 'fix please' },
        ],
      },
      {
        individual_note: true,
        notes: [{ system: false, resolvable: false, body: 'lgtm' }],
      },
      {
        notes: [{ system: true, body: 'approved' }],
      },
    ]);
    assert.equal(summary.unresolvedThreads, 1);
    assert.ok(summary.reviewRounds >= 1);
    assert.equal(summary.noteCount, 3);
  });

  it('maps latest pipeline status to CI status', () => {
    assert.equal(GitLabClient.latestCiStatus([{ status: 'success' }]), 'passed');
    assert.equal(GitLabClient.latestCiStatus([{ status: 'failed' }]), 'failed');
    assert.equal(GitLabClient.latestCiStatus([{ status: 'running' }]), 'running');
    assert.equal(GitLabClient.latestCiStatus([]), 'unknown');
  });

  it('fetches MR commits and pipelines paths', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      return new Response(JSON.stringify([{ id: 'abc', committed_date: '2026-11-01T00:00:00Z' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const client = new GitLabClient('https://gl.example', 'tok', fetchImpl);
    const commits = await client.getMrCommits(42, 7);
    assert.equal(commits.length, 1);
    assert.ok(calls[0]?.includes('/projects/42/merge_requests/7/commits'));
  });

  it('creates a branch via POST repository/branches', async () => {
    const calls: { url: string; method: string }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, method: String(init?.method ?? 'GET') });
      return new Response(
        JSON.stringify({
          name: 'feat/OP-1-demo',
          web_url: 'https://gl.example/group/proj/-/tree/feat/OP-1-demo',
          commit: { short_id: 'abc1234', title: 'init' },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    };
    const client = new GitLabClient('https://gl.example', 'tok', fetchImpl);
    const branch = await client.createBranch(99, { branch: 'feat/OP-1-demo', ref: 'main' });
    assert.equal(branch.name, 'feat/OP-1-demo');
    assert.equal(calls[0]?.method, 'POST');
    assert.ok(calls[0]?.url.includes('/projects/99/repository/branches'));
    assert.ok(calls[0]?.url.includes('branch=feat%2FOP-1-demo'));
    assert.ok(calls[0]?.url.includes('ref=main'));
  });
  it('looks up the numeric id before reading events of a dotted username', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/api/v4/users?username=')) {
        return new Response(JSON.stringify([{ id: 35, username: 'dev.o' }]), { status: 200 });
      }
      if (url.includes('/api/v4/users/35/events')) {
        return new Response(JSON.stringify([{ id: 1, action_name: 'pushed to' }]), { status: 200 });
      }
      return new Response('{"error":"404 Not Found"}', { status: 404 });
    };
    const client = new GitLabClient('https://gl.dotted.example', 'token', fetchImpl);
    const events = await client.getUserEvents('dev.o', { after: '2026-01-01' });
    assert.equal(events.length, 1);
    await client.getUserEvents('dev.o');
    assert.equal(calls.filter((url) => url.includes('users?username=')).length, 1);
    assert.ok(calls.every((url) => !url.includes('/users/dev.o/')));
  });

  it('falls back to /users?search= when resolving an email handle', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/api/v4/users?search=alice%40myhr.co.th')) {
        return new Response(
          JSON.stringify([{ id: 77, username: 'alice.w', email: 'alice@myhr.co.th' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    };
    const client = new GitLabClient('https://gl.email.example', 'token', fetchImpl);
    const id = await client.resolveUserId('alice@myhr.co.th');
    assert.equal(id, 77);
    assert.equal(calls.some((u) => u.includes('/api/v4/users?search=alice%40myhr.co.th')), true);
  });

  it('remembers an unknown username and asks GitLab once for parallel lookups', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      calls.push(String(input));
      return new Response(JSON.stringify([]), { status: 200 });
    };
    const client = new GitLabClient('https://gl.miss.example', 'token', fetchImpl);
    const [a, b] = await Promise.all([client.resolveUserId('ghost.x'), client.resolveUserId('ghost.x')]);
    assert.equal(a, null);
    assert.equal(b, null);
    await assert.rejects(client.getUserEvents('ghost.x'), /GitLab user not found/);
    assert.equal(calls.length, 1);
  });
});
