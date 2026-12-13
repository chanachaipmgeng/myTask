import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { IntegrationsController } from '../../src/api/integrations.controller';
import type { AppConfig } from '../../src/config';
import type { Db } from '../../src/db/db.service';
import type { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import type { VisibilityScopeService } from '../../src/auth/visibility-scope.service';
import {
  findCatalogProject,
  guessProjectForRepo,
  normalizeGitRepoRoles,
  projectsForRepo,
  suggestReposForTicket,
} from '../../../shared/domain/git-repo-mapping';

const catalog = [
  {
    id: 171,
    identifier: 'payroll',
    name: 'Payroll',
    active: true,
    gitRepoIds: ['10', '11', '12', '99'],
    gitRepoRoles: { '10': 'frontend', '11': 'api', '12': 'backend', '99': 'shared' } as const,
  },
  { id: 172, identifier: 'hr-portal', name: 'HR Portal', active: true, gitRepoIds: ['20', '99'] },
  { id: 173, identifier: 'legacy', name: 'Legacy', active: false, gitRepoIds: ['30'] },
  { id: 174, identifier: 'core', name: 'Core', active: true, gitRepoIds: [] },
];

describe('git repo ↔ project mapping', () => {
  it('finds a project by identifier, id or name', () => {
    assert.equal(findCatalogProject(catalog, 'PAYROLL')?.id, 171);
    assert.equal(findCatalogProject(catalog, '172')?.identifier, 'hr-portal');
    assert.equal(findCatalogProject(catalog, 'HR Portal')?.id, 172);
    assert.equal(findCatalogProject(catalog, ''), undefined);
  });

  it('lists only active projects that own a repo', () => {
    assert.deepEqual(projectsForRepo(catalog, 10).map((p) => p.id), [171]);
    assert.deepEqual(projectsForRepo(catalog, '99').map((p) => p.id), [171, 172]);
    assert.deepEqual(projectsForRepo(catalog, 30), []);
  });

  it('guesses from the mapping first, then the repo path, else none', () => {
    const mapped = guessProjectForRepo(catalog, 11, 'team/whatever-api');
    assert.equal(mapped.kind, 'mapped');
    assert.equal(mapped.kind === 'mapped' && mapped.project.id, 171);

    const shared = guessProjectForRepo(catalog, 99, 'libs/common');
    assert.equal(shared.kind, 'ambiguous');
    assert.equal(shared.kind === 'ambiguous' && shared.projects.length, 2);

    const byName = guessProjectForRepo(catalog, 55, 'frontend/core');
    assert.equal(byName.kind, 'name');
    assert.equal(byName.kind === 'name' && byName.project.id, 174);

    // Substrings of a path segment do not count, and nothing falls back to the first project.
    assert.equal(guessProjectForRepo(catalog, 56, 'frontend/core-utils').kind, 'none');
    assert.equal(guessProjectForRepo(catalog, 57, '').kind, 'none');
  });

  it('keeps only known roles for mapped repos', () => {
    assert.deepEqual(
      normalizeGitRepoRoles({ '10': 'frontend', '11': 'nope', '50': 'api' }, ['10', '11']),
      { '10': 'frontend' },
    );
    assert.deepEqual(normalizeGitRepoRoles(['frontend'], ['10']), {});
    assert.deepEqual(normalizeGitRepoRoles(null, ['10']), {});
  });

  it('ignores prototype keys even when listed as repo ids', () => {
    const raw = JSON.parse('{"__proto__": "api", "constructor": "api", "10": "api"}');
    const roles = normalizeGitRepoRoles(raw, ['__proto__', 'constructor', '10']);
    assert.deepEqual(roles, { '10': 'api' });
    assert.equal(Object.getPrototypeOf(roles), Object.prototype);
    assert.equal(({} as Record<string, unknown>)['polluted'], undefined);
  });

  it('suggests repos to tick for a ticket', () => {
    const roles = catalog[0]!.gitRepoRoles;
    assert.deepEqual(suggestReposForTicket(['10'], roles, 'RND'), ['10']);
    assert.deepEqual(suggestReposForTicket(['10', '11', '12'], roles, 'UXBA'), ['10']);
    assert.deepEqual(suggestReposForTicket(['10', '11', '12'], roles, 'RND'), []);
    assert.deepEqual(suggestReposForTicket(['11', '12'], roles, 'UXBA'), []);
  });
});

// --- create-branch-from-ticket over several repos ---------------------------------------------

interface FakeState {
  upserts: { projectId: number; projectName: string; ticketId: string }[];
  audits: unknown[];
  created: string[];
}

function makeController(opts: { isAdmin?: boolean; existing?: string[]; failing?: string[] } = {}) {
  const state: FakeState = { upserts: [], audits: [], created: [] };
  const ticketRow = {
    id: 'OP-5001',
    source: 'openproject',
    op_id: 5001,
    assignee_id: 'dev-1',
    closed: false,
    closed_on: null,
    data: { title: 'Export slip', type: 'Feature', track: 'RND', opProject: 'payroll' },
  };
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith('SELECT * FROM work_items WHERE id')) {
        return params[0] === 'OP-5001' ? [ticketRow] : [];
      }
      if (sql.startsWith('SELECT value FROM settings')) {
        return [{ value: { openprojectProjectCatalog: catalog } }];
      }
      if (sql.includes('INSERT INTO git_branches')) {
        state.upserts.push({
          projectId: params[0] as number,
          projectName: params[1] as string,
          ticketId: params[5] as string,
        });
        return [];
      }
      return [];
    },
    audit: async (...args: unknown[]) => {
      state.audits.push(args);
    },
  } as unknown as Db;
  const scope = {
    resolve: async () => ({
      access: opts.isAdmin ? 'admin' : 'lead',
      isAdmin: !!opts.isAdmin,
      selfId: 'lead-1',
      allowedTeams: null,
      assertCanAccessTicket: () => undefined,
    }),
  } as unknown as VisibilityScopeService;
  const controller = new IntegrationsController(
    db,
    {} as OpenProjectSyncService,
    scope,
    {} as AppConfig,
  );
  const client = {
    getProject: async (id: string) => ({
      id: Number(id),
      path_with_namespace: `group/repo-${id}`,
      web_url: `https://git.example/group/repo-${id}`,
      default_branch: id === '12' ? 'develop' : 'main',
    }),
    createBranch: async (id: string, p: { branch: string; ref: string }) => {
      if (opts.failing?.includes(id)) throw new Error('GitLab 403 forbidden');
      if (opts.existing?.includes(id)) {
        throw new Error('GitLab 400 /branches: {"message":"Branch already exists"}');
      }
      state.created.push(`${id}:${p.branch}@${p.ref}`);
      return { name: p.branch, web_url: `https://git.example/group/repo-${id}/-/tree/${p.branch}` };
    },
  };
  (controller as unknown as { resolveGitLab: () => Promise<unknown> }).resolveGitLab = async () => ({
    client,
    baseUrl: 'https://git.example',
    projectIds: [],
  });
  return { controller, state };
}

const req = { authUser: { person: { id: 'lead-1' }, access: 'lead' } } as any;
type BranchResult = Awaited<ReturnType<IntegrationsController['createBranchFromTicket']>> & {
  results?: { repoId: string; repoName: string; status: string; ref: string }[];
  partial?: boolean;
  unmappedRepoIds?: string[];
};

describe('create-branch-from-ticket over several repos', () => {
  it('creates the same branch in each repo from its own default branch', async () => {
    const { controller, state } = makeController();
    const res = (await controller.createBranchFromTicket(
      { ticketId: 'OP-5001', gitlabProjectIds: ['10', '12'], branchName: 'feat/OP-5001-export-slip' },
      req,
    )) as BranchResult;
    assert.equal(res.ok, true);
    assert.equal(res.partial, false);
    assert.deepEqual(state.created, [
      '10:feat/OP-5001-export-slip@main',
      '12:feat/OP-5001-export-slip@develop',
    ]);
    assert.deepEqual(
      state.upserts.map((u) => [u.projectId, u.projectName, u.ticketId]),
      [
        [10, 'group/repo-10', 'OP-5001'],
        [12, 'group/repo-12', 'OP-5001'],
      ],
    );
  });

  it('accepts the older single-repo field', async () => {
    const { controller, state } = makeController();
    const res = (await controller.createBranchFromTicket(
      { ticketId: 'OP-5001', gitlabProjectId: 11 },
      req,
    )) as BranchResult;
    assert.equal(res.ok, true);
    assert.equal(state.created.length, 1);
    assert.match(state.created[0]!, /^11:feat\/OP-5001-export-slip@main$/);
  });

  it('refuses repos not mapped to the ticket project', async () => {
    const { controller, state } = makeController();
    const res = (await controller.createBranchFromTicket(
      { ticketId: 'OP-5001', gitlabProjectIds: ['10', '20'] },
      req,
    )) as BranchResult;
    assert.equal(res.ok, false);
    assert.deepEqual(res.unmappedRepoIds, ['20']);
    assert.equal(state.created.length, 0);
  });

  it('lets an admin create in an unmapped repo when asked to', async () => {
    const { controller, state } = makeController({ isAdmin: true });
    const res = (await controller.createBranchFromTicket(
      { ticketId: 'OP-5001', gitlabProjectIds: ['20'], allowUnmappedRepo: true },
      req,
    )) as BranchResult;
    assert.equal(res.ok, true);
    assert.equal(state.created.length, 1);
  });

  it('links an existing branch and reports a partial failure per repo', async () => {
    const { controller, state } = makeController({ existing: ['10'], failing: ['11'] });
    const res = (await controller.createBranchFromTicket(
      { ticketId: 'OP-5001', gitlabProjectIds: ['10', '11', '12'] },
      req,
    )) as BranchResult;
    assert.equal(res.ok, true);
    assert.equal(res.partial, true);
    assert.deepEqual(
      res.results?.map((r) => [r.repoId, r.status]),
      [
        ['10', 'exists'],
        ['11', 'failed'],
        ['12', 'created'],
      ],
    );
    assert.deepEqual(state.upserts.map((u) => u.projectId), [10, 12]);
  });

  it('refuses a branch name without the ticket OP id', async () => {
    const { controller } = makeController();
    const res = (await controller.createBranchFromTicket(
      { ticketId: 'OP-5001', gitlabProjectIds: ['10'], branchName: 'feat/OP-9999-other' },
      req,
    )) as BranchResult;
    assert.equal(res.ok, false);
  });
});
