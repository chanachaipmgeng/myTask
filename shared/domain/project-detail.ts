import type { GitRepoRole } from './git-repo-mapping';
import { GitBranchItem } from './git-branch';

export interface ProjectStats {
  totalTickets: number;
  activeWipCount: number;
  closedTicketsCount: number;
  totalEstimateMd: number;
  totalActualMd: number;
  progressPercent: number;
  blockerCount: number;
  defectCount: number;
  /** Unique tickets that are blocked or defects. A ticket that is both counts once. */
  blockerDefectCount: number;
  stageDistribution: {
    status: string;
    label: string;
    count: number;
    delayedCount: number;
  }[];
  trackBreakdown: {
    track: string;
    label: string;
    count: number;
    estimateMd: number;
    actualMd: number;
  }[];
  agingTickets: {
    id: string;
    subject: string;
    status: string;
    ageDays: number;
    assigneeName: string;
    assigneeId?: string;
  }[];
}

export interface ProjectDetail {
  id: number;
  identifier: string;
  name: string;
  active: boolean;
  assignedTeamIds: string[];
  gitRepoIds: string[];
  gitRepoNames?: string[];
  gitRepoRoles?: Record<string, GitRepoRole>;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
  stats: ProjectStats;
}

export interface ProjectGitReleaseItem {
  repoId: string;
  repoName: string;
  name: string;
  tagName: string;
  description: string;
  releasedAt: string;
  webUrl: string;
  source: 'release' | 'tag';
}

export interface ProjectGitSummary {
  projectId: number;
  projectIdentifier: string;
  mappedRepos: {
    id: string;
    name: string;
    path: string;
    webUrl: string;
  }[];
  /** Release จาก GitLab Releases API หรือ fallback เป็น repository tags */
  releases: ProjectGitReleaseItem[];
  latestPipelines: {
    repoId: string;
    repoName: string;
    branch: string;
    status: 'success' | 'failed' | 'running' | 'unknown';
    webUrl: string;
    updatedAt: string;
  }[];
  openMrs: {
    projectId: string;
    iid: number;
    title: string;
    repoName: string;
    author: string;
    reviewers: string[];
    ageHours: number;
    ciStatus: string;
    webUrl: string;
    /** GitLab source branch when the summary was loaded from the API. */
    sourceBranch?: string;
  }[];
  activeBranches: GitBranchItem[];
}
