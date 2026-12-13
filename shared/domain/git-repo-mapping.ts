/**
 * Which mygitplus (GitLab) repos belong to which myProject (OpenProject) project.
 *
 * A project may own several repos (e.g. an Angular front end, an API and a JBoss back end),
 * each tagged with a role, and a shared library repo may belong to several projects.
 */

export type GitRepoRole = 'frontend' | 'api' | 'backend' | 'mobile' | 'shared' | 'other';

export const GIT_REPO_ROLES: readonly GitRepoRole[] = [
  'frontend',
  'api',
  'backend',
  'mobile',
  'shared',
  'other',
];

export const GIT_REPO_ROLE_LABELS: Record<GitRepoRole, string> = {
  frontend: 'หน้าบ้าน (Angular/Web)',
  api: 'API',
  backend: 'Backend (JBoss/Java)',
  mobile: 'Mobile',
  shared: 'ไลบรารีร่วม',
  other: 'อื่นๆ',
};

/** The catalog fields these helpers read; both server and client catalog entries fit. */
export interface RepoMappedProject {
  id: number | string;
  identifier: string;
  name?: string;
  active?: boolean;
  gitRepoIds?: string[];
  gitRepoRoles?: Record<string, GitRepoRole>;
}

export function isGitRepoRole(value: unknown): value is GitRepoRole {
  return typeof value === 'string' && (GIT_REPO_ROLES as readonly string[]).includes(value);
}

/** GitLab project ids are numeric; anything else (e.g. `__proto__`) is never a repo key. */
const REPO_ID_PATTERN = /^\d{1,15}$/;

/**
 * Keeps only known roles for repos that are still mapped to the project. Input comes from
 * request bodies, so the result is built with Object.fromEntries (own data properties only)
 * from numeric repo ids, never by assigning to a computed key.
 */
export function normalizeGitRepoRoles(
  raw: unknown,
  repoIds: readonly string[],
): Record<string, GitRepoRole> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const allowed = new Set(repoIds.map(String).filter((id) => REPO_ID_PATTERN.test(id)));
  const kept = new Map<string, GitRepoRole>();
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (allowed.has(key) && isGitRepoRole(value)) {
      kept.set(key, value);
    }
  }
  return Object.fromEntries(kept);
}

/** Finds a catalog project by identifier, name or numeric id (case-insensitive). */
export function findCatalogProject<P extends RepoMappedProject>(
  catalog: readonly P[],
  key: string | number | null | undefined,
): P | undefined {
  const k = String(key ?? '').trim().toLowerCase();
  if (!k) return undefined;
  return (
    catalog.find((p) => p.identifier.toLowerCase() === k) ??
    catalog.find((p) => String(p.id) === k) ??
    catalog.find((p) => (p.name ?? '').trim().toLowerCase() === k)
  );
}

export function projectRepoIds(project: RepoMappedProject | null | undefined): string[] {
  return (project?.gitRepoIds ?? []).map(String).filter(Boolean);
}

/** Active catalog projects that list `repoId` among their repos. */
export function projectsForRepo<P extends RepoMappedProject>(
  catalog: readonly P[],
  repoId: string | number,
): P[] {
  const id = String(repoId);
  return catalog.filter((p) => p.active !== false && projectRepoIds(p).includes(id));
}

export type RepoProjectGuess<P> =
  | { kind: 'mapped'; project: P }
  | { kind: 'ambiguous'; projects: P[] }
  | { kind: 'name'; project: P }
  | { kind: 'none' };

/**
 * Which myProject project a branch's repo belongs to: the repo mapping first, then a match
 * on the repo path. Never falls back to an arbitrary project.
 */
export function guessProjectForRepo<P extends RepoMappedProject>(
  catalog: readonly P[],
  repoId: string | number,
  repoPath?: string | null,
): RepoProjectGuess<P> {
  const mapped = projectsForRepo(catalog, repoId);
  if (mapped.length === 1) return { kind: 'mapped', project: mapped[0]! };
  if (mapped.length > 1) return { kind: 'ambiguous', projects: mapped };

  const path = String(repoPath ?? '').trim().toLowerCase();
  if (path) {
    const segments = path.split('/').filter(Boolean);
    const byName = catalog.find((p) => {
      if (p.active === false) return false;
      const ident = p.identifier.toLowerCase();
      return ident.length > 0 && (path === ident || segments.includes(ident));
    });
    if (byName) return { kind: 'name', project: byName };
  }
  return { kind: 'none' };
}

/**
 * Repos to tick up front when creating branches for a ticket: the only repo when there is one,
 * the front-end repos for a UX/BA assignee, otherwise none (the person picks).
 */
export function suggestReposForTicket(
  repoIds: readonly string[],
  roles: Record<string, GitRepoRole> | null | undefined,
  track?: string | null,
): string[] {
  const ids = repoIds.map(String).filter(Boolean);
  if (ids.length <= 1) return ids;
  const t = String(track ?? '').trim().toUpperCase();
  if (t === 'UXBA') {
    const front = ids.filter((id) => roles?.[id] === 'frontend');
    if (front.length > 0) return front;
  }
  return [];
}
