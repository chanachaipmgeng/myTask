import { GitLabMergeRequestRaw } from '../../../../shared/domain/gitlab-mr';
import { outgoingTraceHeaders } from '../../common/request-context';
import {
  backoffWithJitterMs,
  CircuitBreaker,
  parseRetryAfterMs,
} from '../../common/http-resilience';

const gitlabCircuitBreakers = new Map<string, CircuitBreaker>();
function breakerFor(baseUrl: string): CircuitBreaker {
  const key = baseUrl.replace(/\/+$/, '').toLowerCase();
  let cb = gitlabCircuitBreakers.get(key);
  if (!cb) {
    cb = new CircuitBreaker(5, 30_000);
    gitlabCircuitBreakers.set(key, cb);
  }
  return cb;
}
export function resetGitLabCircuitBreakers(): void {
  gitlabCircuitBreakers.clear();
}

export interface GitLabProject {
  id: number;
  name?: string;
  path_with_namespace?: string;
  web_url?: string;
}

export interface GitLabCommit {
  id?: string;
  short_id?: string;
  title?: string;
  created_at?: string;
  committed_date?: string;
  author_name?: string;
}

export interface GitLabBranch {
  name: string;
  merged?: boolean;
  protected?: boolean;
  default?: boolean;
  web_url?: string;
  commit?: {
    id?: string;
    short_id?: string;
    title?: string;
    created_at?: string;
    author_name?: string;
    author_email?: string;
  };
}

export interface GitLabDiscussionNote {
  id?: number;
  type?: string | null;
  body?: string;
  resolvable?: boolean;
  resolved?: boolean;
  system?: boolean;
  author?: { id?: number; username?: string; name?: string };
  created_at?: string;
}

export interface GitLabDiscussion {
  id?: string;
  individual_note?: boolean;
  notes?: GitLabDiscussionNote[];
}

export interface GitLabPipeline {
  id?: number;
  iid?: number;
  status?: string;
  ref?: string;
  sha?: string;
  web_url?: string;
  created_at?: string;
  updated_at?: string;
}

export interface GitLabUserEvent {
  id?: number;
  action_name?: string;
  target_type?: string | null;
  target_title?: string | null;
  target_iid?: number | null;
  created_at?: string;
  push_data?: {
    commit_count?: number;
    action?: string;
    ref_type?: string;
    ref?: string;
    commit_title?: string;
    commit_from?: string;
    commit_to?: string;
  };
  project?: {
    id?: number;
    name?: string;
    path_with_namespace?: string;
    web_url?: string;
  } | null;
  author?: { id?: number; username?: string; name?: string };
  note?: { body?: string } | null;
}

export interface GitLabRelease {
  name?: string;
  tag_name?: string;
  description?: string | null;
  created_at?: string;
  released_at?: string | null;
  _links?: { self?: string; edit_url?: string };
}

export interface GitLabTag {
  name?: string;
  message?: string | null;
  target?: string;
  commit?: { id?: string; short_id?: string; title?: string; created_at?: string };
  release?: { tag_name?: string; description?: string } | null;
}

export interface GitLabApprovals {
  approved_by?: { user?: { id?: number; username?: string; name?: string } }[];
  approvers?: { user?: { id?: number; username?: string; name?: string } }[];
  approvals_left?: number;
}

export interface MrCommitSpan {
  firstCommitOn: string | null;
  lastCommitOn: string | null;
  commitCount: number;
}

export interface MrDiscussionSummary {
  reviewRounds: number;
  unresolvedThreads: number;
  noteCount: number;
}

export interface GitLabUserSummary {
  id: number;
  username: string;
  name?: string;
  state?: string;
  email?: string;
  public_email?: string;
  commit_email?: string;
}

export type CiStatus ='passed' | 'failed' | 'running' | 'canceled' | 'skipped' | 'unknown';

/** username → GitLab user id, shared by every client instance. */
const gitlabUserIdCache = new Map<string, number | null>();
/**
 * username → time the "no such user" answer expires. Without it every team-time / heatmap request
 * looked the unknown usernames up again (1–2 GitLab calls each, ~100 people on the live roster).
 */
const gitlabUserMissCache = new Map<string, number>();
const GITLAB_USER_MISS_TTL_MS = 10 * 60_000;
/** In-flight lookups, so a parallel fan-out asks GitLab once per username. */
const gitlabUserIdInflight = new Map<string, Promise<number | null>>();

export class GitLabClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async listProjects(params?: { membership?: boolean; simple?: boolean; perPage?: number }): Promise<GitLabProject[]> {
    const query = new URLSearchParams({
      membership: String(params?.membership ?? true),
      simple: String(params?.simple ?? true),
      per_page: String(params?.perPage ?? 100),
    });
    return this.paginateAll<GitLabProject>(`/api/v4/projects?${query.toString()}`);
  }

  async listMergeRequests(
    projectId: string | number,
    params?: { state?: 'opened' | 'merged' | 'closed' | 'all'; perPage?: number },
  ): Promise<GitLabMergeRequestRaw[]> {
    const query = new URLSearchParams({
      state: params?.state ?? 'merged',
      per_page: String(params?.perPage ?? 100),
    });
    const encoded = encodeURIComponent(String(projectId));
    return this.paginateAll<GitLabMergeRequestRaw>(
      `/api/v4/projects/${encoded}/merge_requests?${query.toString()}`,
    );
  }

  async listBranches(
    projectId: string | number,
    params?: { search?: string; perPage?: number },
  ): Promise<GitLabBranch[]> {
    const query = new URLSearchParams({
      per_page: String(params?.perPage ?? 100),
    });
    if (params?.search) {
      query.set('search', params.search);
    }
    const encoded = encodeURIComponent(String(projectId));
    return this.paginateAll<GitLabBranch>(
      `/api/v4/projects/${encoded}/repository/branches?${query.toString()}`,
    );
  }

  /** Create a new branch from `ref` (branch name or SHA). */
  async createBranch(
    projectId: string | number,
    params: { branch: string; ref: string },
  ): Promise<GitLabBranch> {
    const encoded = encodeURIComponent(String(projectId));
    const query = new URLSearchParams({
      branch: params.branch,
      ref: params.ref,
    });
    return this.post<GitLabBranch>(
      `/api/v4/projects/${encoded}/repository/branches?${query.toString()}`,
    );
  }

  async getProject(projectId: string | number): Promise<GitLabProject & { default_branch?: string }> {
    const encoded = encodeURIComponent(String(projectId));
    return this.get<GitLabProject & { default_branch?: string }>(`/api/v4/projects/${encoded}`);
  }

  /** First page only — keep project git-summary snappy. */
  async listReleases(
    projectId: string | number,
    params?: { perPage?: number },
  ): Promise<GitLabRelease[]> {
    const perPage = Math.min(20, Math.max(1, params?.perPage ?? 8));
    const encoded = encodeURIComponent(String(projectId));
    const query = new URLSearchParams({ per_page: String(perPage) });
    const rows = await this.get<GitLabRelease[]>(
      `/api/v4/projects/${encoded}/releases?${query.toString()}`,
    );
    return Array.isArray(rows) ? rows : [];
  }

  /** Newest pipeline on the repo, or null when GitLab has none. */
  async listLatestPipeline(projectId: string | number): Promise<GitLabPipeline | null> {
    const encoded = encodeURIComponent(String(projectId));
    const rows = await this.get<GitLabPipeline[]>(
      `/api/v4/projects/${encoded}/pipelines?per_page=1`,
    );
    return Array.isArray(rows) ? (rows[0] ?? null) : null;
  }

  /** First page of opened merge requests. Does not walk every page. */
  async listOpenedMergeRequestsPage(
    projectId: string | number,
    perPage = 8,
  ): Promise<GitLabMergeRequestRaw[]> {
    const size = Math.min(20, Math.max(1, perPage));
    const encoded = encodeURIComponent(String(projectId));
    const rows = await this.get<GitLabMergeRequestRaw[]>(
      `/api/v4/projects/${encoded}/merge_requests?state=opened&per_page=${size}`,
    );
    return Array.isArray(rows) ? rows : [];
  }

  /** First page only — fallback when a repo has no GitLab Releases. */
  async listTags(
    projectId: string | number,
    params?: { perPage?: number },
  ): Promise<GitLabTag[]> {
    const perPage = Math.min(20, Math.max(1, params?.perPage ?? 8));
    const encoded = encodeURIComponent(String(projectId));
    const query = new URLSearchParams({ per_page: String(perPage) });
    const rows = await this.get<GitLabTag[]>(
      `/api/v4/projects/${encoded}/repository/tags?${query.toString()}`,
    );
    return Array.isArray(rows) ? rows : [];
  }

  /** Group-level open MRs across all projects the token can see. */
  async listOpenMergeRequests(params?: {
    reviewerUsername?: string;
    authorUsername?: string;
    perPage?: number;
  }): Promise<GitLabMergeRequestRaw[]> {
    const query = new URLSearchParams({
      state: 'opened',
      scope: 'all',
      per_page: String(params?.perPage ?? 100),
    });
    if (params?.reviewerUsername) {
      query.set('reviewer_username', params.reviewerUsername);
    }
    if (params?.authorUsername) {
      query.set('author_username', params.authorUsername);
    }
    return this.paginateAll<GitLabMergeRequestRaw>(`/api/v4/merge_requests?${query.toString()}`);
  }

  async getMrApprovals(projectId: string | number, iid: number): Promise<GitLabApprovals> {
    const encoded = encodeURIComponent(String(projectId));
    return this.get<GitLabApprovals>(`/api/v4/projects/${encoded}/merge_requests/${iid}/approvals`);
  }

  async getMrCommits(projectId: string | number, iid: number): Promise<GitLabCommit[]> {
    const encoded = encodeURIComponent(String(projectId));
    return this.paginateAll<GitLabCommit>(
      `/api/v4/projects/${encoded}/merge_requests/${iid}/commits?per_page=100`,
    );
  }

  async getMrDiscussions(projectId: string | number, iid: number): Promise<GitLabDiscussion[]> {
    const encoded = encodeURIComponent(String(projectId));
    return this.paginateAll<GitLabDiscussion>(
      `/api/v4/projects/${encoded}/merge_requests/${iid}/discussions?per_page=100`,
    );
  }

  async getMrPipelines(projectId: string | number, iid: number): Promise<GitLabPipeline[]> {
    const encoded = encodeURIComponent(String(projectId));
    return this.paginateAll<GitLabPipeline>(
      `/api/v4/projects/${encoded}/merge_requests/${iid}/pipelines?per_page=20`,
    );
  }

  async getUserEvents(
    userId: number | string,
    params?: { after?: string; before?: string; perPage?: number; maxPages?: number },
  ): Promise<GitLabUserEvent[]> {
    const query = new URLSearchParams({
      per_page: String(params?.perPage ?? 100),
    });
    if (params?.after) {
      query.set('after', params.after);
    }
    if (params?.before) {
      query.set('before', params.before);
    }
    const id = await this.resolveUserId(userId);
    if (id == null) {
      throw new Error(`GitLab user not found: ${String(userId)}`);
    }
    return this.paginateAll<GitLabUserEvent>(
      `/api/v4/users/${id}/events?${query.toString()}`,
      params?.maxPages ?? 50,
    );
  }

  /**
   * `/users/:username/...` 404s for usernames with a dot ("chanachai.o" reads as a ".o" format
   * suffix), so user endpoints are called by numeric id, looked up once per username.
   */
  async resolveUserId(user: number | string): Promise<number | null> {
    if (typeof user === 'number') return user;
    const name = user.trim();
    if (!name) return null;
    if (/^\d+$/.test(name)) return Number(name);
    const lower = name.toLowerCase();
    const key = `${this.baseUrl}|${lower}`;
    const cached = gitlabUserIdCache.get(key);
    if (cached !== undefined) return cached;
    const missUntil = gitlabUserMissCache.get(key);
    if (missUntil !== undefined) {
      if (Date.now() < missUntil) return null;
      gitlabUserMissCache.delete(key);
    }
    const pending = gitlabUserIdInflight.get(key);
    if (pending) return pending;
    const lookup = this.lookupUserId(name, lower)
      .then((id) => {
        if (id != null) {
          gitlabUserIdCache.set(key, id);
        } else {
          gitlabUserMissCache.set(key, Date.now() + GITLAB_USER_MISS_TTL_MS);
        }
        return id;
      })
      .finally(() => gitlabUserIdInflight.delete(key));
    gitlabUserIdInflight.set(key, lookup);
    return lookup;
  }

  /** Drop cached hits/misses for these usernames (after an admin changes them). */
  forgetUsers(usernames: readonly (string | null | undefined)[]): void {
    for (const raw of usernames) {
      const lower = (raw ?? '').trim().toLowerCase();
      if (!lower) continue;
      const key = `${this.baseUrl}|${lower}`;
      gitlabUserIdCache.delete(key);
      gitlabUserMissCache.delete(key);
    }
  }

  /** First page of `GET /users?search=` (name, username, or e-mail — e-mail only with an admin token). */
  async searchUsers(term: string, perPage = 20): Promise<GitLabUserSummary[]> {
    const q = term.trim();
    if (!q) return [];
    const query = new URLSearchParams({
      search: q,
      per_page: String(Math.min(100, Math.max(1, perPage))),
    });
    const rows = await this.get<GitLabUserSummary[]>(`/api/v4/users?${query.toString()}`);
    return (Array.isArray(rows) ? rows : []).filter(
      (u) => typeof u?.id === 'number' && typeof u?.username === 'string',
    );
  }

  private async lookupUserId(name: string, lower: string): Promise<number | null> {
    let id: number | null = null;
    if (!name.includes('@')) {
      const users = await this.get<Array<{ id?: number; username?: string }>>(
        `/api/v4/users?username=${encodeURIComponent(name)}`,
      );
      const match = (Array.isArray(users) ? users : []).find(
        (u) => typeof u.id === 'number' && (u.username ?? '').toLowerCase() === lower,
      );
      id = match?.id ?? null;
    } else {
      const users = await this.get<
        Array<{ id?: number; username?: string; email?: string; public_email?: string; commit_email?: string }>
      >(`/api/v4/users?search=${encodeURIComponent(name)}`);
      const list = Array.isArray(users) ? users : [];
      const emailMatch = list.find(
        (u) =>
          typeof u.id === 'number' &&
          [u.email, u.public_email, u.commit_email].some((e) => (e ?? '').toLowerCase() === lower),
      );
      id = emailMatch?.id ?? null;
      if (id == null) {
        const localPart = lower.split('@')[0] ?? '';
        if (localPart) {
          const usernameMatches = list.filter(
            (u) => typeof u.id === 'number' && (u.username ?? '').toLowerCase() === localPart,
          );
          if (usernameMatches.length === 1) {
            id = usernameMatches[0]!.id ?? null;
          } else if (list.length === 0) {
            const byLocal = await this.get<Array<{ id?: number; username?: string }>>(
              `/api/v4/users?username=${encodeURIComponent(localPart)}`,
            );
            const localExact = (Array.isArray(byLocal) ? byLocal : []).filter(
              (u) => typeof u.id === 'number' && (u.username ?? '').toLowerCase() === localPart,
            );
            if (localExact.length === 1) {
              id = localExact[0]!.id ?? null;
            }
          }
        }
      }
    }

    return id;
  }

  static commitSpan(commits: readonly GitLabCommit[]): MrCommitSpan {
    const dates = commits
      .map((c) => (c.committed_date || c.created_at || '').slice(0, 10))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    return {
      firstCommitOn: dates[0] ?? null,
      lastCommitOn: dates.length > 0 ? dates[dates.length - 1]! : null,
      commitCount: commits.length,
    };
  }

  static discussionSummary(discussions: readonly GitLabDiscussion[]): MrDiscussionSummary {
    let noteCount = 0;
    let unresolvedThreads = 0;
    let reviewNoteThreads = 0;
    for (const discussion of discussions) {
      const notes = discussion.notes ?? [];
      const humanNotes = notes.filter((n) => !n.system);
      noteCount += humanNotes.length;
      const hasResolvable = notes.some((n) => n.resolvable);
      if (hasResolvable) {
        reviewNoteThreads += 1;
        const stillOpen = notes.some((n) => n.resolvable && !n.resolved);
        if (stillOpen) {
          unresolvedThreads += 1;
        }
      } else if (humanNotes.length > 0 && !discussion.individual_note) {
        reviewNoteThreads += 1;
      }
    }
    const reviewRounds =
      reviewNoteThreads === 0 ? (noteCount === 0 ? 1 : Math.min(6, Math.max(1, Math.ceil(noteCount / 2)))) : Math.min(6, Math.max(1, reviewNoteThreads));
    return { reviewRounds, unresolvedThreads, noteCount };
  }

  /** Maps one pipeline status onto the project summary vocabulary. */
  static projectPipelineStatus(
    status: string | undefined,
  ): 'success' | 'failed' | 'running' | 'unknown' {
    switch (status) {
      case 'success':
        return 'success';
      case 'failed':
        return 'failed';
      case 'running':
      case 'pending':
      case 'created':
      case 'waiting_for_resource':
      case 'preparing':
        return 'running';
      default:
        return 'unknown';
    }
  }

  static latestCiStatus(pipelines: readonly GitLabPipeline[]): CiStatus {
    const latest = pipelines[0];
    if (!latest?.status) {
      return 'unknown';
    }
    switch (latest.status) {
      case 'success':
        return 'passed';
      case 'failed':
        return 'failed';
      case 'running':
      case 'pending':
      case 'created':
      case 'waiting_for_resource':
      case 'preparing':
        return 'running';
      case 'canceled':
      case 'cancelled':
        return 'canceled';
      case 'skipped':
      case 'manual':
        return 'skipped';
      default:
        return 'unknown';
    }
  }

  private async paginateAll<T>(pathWithQuery: string, maxPages = 50): Promise<T[]> {
    const results: T[] = [];
    let page = 1;
    for (let i = 0; i < maxPages; i += 1) {
      const sep = pathWithQuery.includes('?') ? '&' : '?';
      const path = `${pathWithQuery}${sep}page=${page}`;
      const { data, next } = await this.getPage<T[]>(path);
      if (Array.isArray(data)) {
        results.push(...data);
      }
      if (!next) {
        break;
      }
      const nextNum = Number(next);
      if (!Number.isFinite(nextNum) || nextNum < 1 || nextNum === page) {
        break;
      }
      page = nextNum;
    }
    return results;
  }

  private async get<T>(path: string): Promise<T> {
    const { data } = await this.getPage<T>(path);
    return data;
  }

  private async post<T>(path: string): Promise<T> {
    const breaker = breakerFor(this.baseUrl);
    breaker.assertClosed('GitLab');
    const url = `${this.baseUrl.replace(/\/+$/, '')}${path}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Accept: 'application/json',
          'PRIVATE-TOKEN': this.token,
          ...outgoingTraceHeaders(),
        },
      });
    } catch (err) {
      breaker.recordFailure();
      throw err;
    }
    if (response.status >= 500) {
      breaker.recordFailure();
    }
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`GitLab ${response.status} ${path}: ${body.slice(0, 300)}`);
    }
    breaker.recordSuccess();
    return (await response.json()) as T;
  }

  private async getPage<T>(
    path: string,
    attempt = 0,
  ): Promise<{ data: T; next: string | null }> {
    const breaker = breakerFor(this.baseUrl);
    breaker.assertClosed('GitLab');
    const url = `${this.baseUrl.replace(/\/+$/, '')}${path}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Accept: 'application/json',
          'PRIVATE-TOKEN': this.token,
          ...outgoingTraceHeaders(),
        },
      });
    } catch (err) {
      if (attempt < 3) {
        await sleep(backoffWithJitterMs(attempt));
        return this.getPage<T>(path, attempt + 1);
      }
      breaker.recordFailure();
      throw err;
    }
    if (response.status === 429 || response.status >= 500) {
      if (attempt < 3) {
        const retryAfter = parseRetryAfterMs(response.headers.get('retry-after'));
        await sleep(backoffWithJitterMs(attempt, retryAfter));
        return this.getPage<T>(path, attempt + 1);
      }
      if (response.status >= 500) {
        breaker.recordFailure();
      }
      const body = await response.text().catch(() => '');
      throw new Error(`GitLab ${response.status} ${path}: ${body.slice(0, 300)}`);
    }
    breaker.recordSuccess();
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`GitLab ${response.status} ${path}: ${body.slice(0, 300)}`);
    }
    const data = (await response.json()) as T;
    const next = response.headers.get('x-next-page')?.trim() || null;
    return { data, next: next && next.length > 0 ? next : null };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
