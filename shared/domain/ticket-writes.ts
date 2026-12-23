import type { MasterStatus } from './master-registry';
import type { AccessRole, WorkflowStatus } from './models';
import { canMoveWorkflowByRole } from './workflow';

/** Changes people make on a ticket in myTask that are saved on myProject: status, time spent, comments. */

export interface OpAllowedStatus {
  id: number;
  name: string;
}

export interface TicketStatusChoice extends OpAllowedStatus {
  /** Board stage the status belongs to; null when nobody has mapped it yet. */
  stage: WorkflowStatus | null;
  /** The delivery date used for the on-time score is taken when a ticket enters this status. */
  countsAsDelivered: boolean;
  closes: boolean;
  sendsBack: boolean;
}

export interface TicketStatusOptionsResponse {
  ok: boolean;
  message?: string;
  writeback: boolean;
  current: string | null;
  choices: TicketStatusChoice[];
}

export interface TicketStatusChangeResponse {
  ok: boolean;
  message?: string;
  writebackDisabled?: boolean;
  status?: OpAllowedStatus;
}

export interface TimeActivity {
  id: number;
  name: string;
  isDefault: boolean;
}

export interface TimeEntryOptionsResponse {
  ok: boolean;
  message?: string;
  writeback: boolean;
  /** Name the hours are logged under on myProject; null when the person has no myProject account. */
  loggedAs: string | null;
  activities: TimeActivity[];
  defaultActivityId: number | null;
}

function masterStatusNamed(master: readonly MasterStatus[], name: string | null | undefined): MasterStatus | undefined {
  const key = (name ?? '').trim().toLowerCase();
  return key ? master.find((s) => s.name.trim().toLowerCase() === key) : undefined;
}

/**
 * Statuses this person may move the ticket to: what myProject's workflow allows, less what their role may not do.
 * A status nobody has mapped to a stage might close the ticket, so only leads and above get it.
 */
export function statusChoices(
  role: AccessRole | null | undefined,
  current: string | null | undefined,
  allowed: readonly OpAllowedStatus[],
  master: readonly MasterStatus[],
): TicketStatusChoice[] {
  const currentName = (current ?? '').trim().toLowerCase();
  const from = masterStatusNamed(master, current)?.stageBucket ?? 'Backlog';
  const out: TicketStatusChoice[] = [];
  for (const status of allowed) {
    if (status.name.trim().toLowerCase() === currentName) continue;
    const known = masterStatusNamed(master, status.name);
    // An unmapped status is checked as if it closed the ticket.
    const target = known ? (known.isClosed ? 'Done' : known.stageBucket) : 'Done';
    if (!canMoveWorkflowByRole(role, from, target).ok) continue;
    out.push({
      id: status.id,
      name: status.name,
      stage: known?.stageBucket ?? null,
      countsAsDelivered: known?.isFairCutoff === true,
      closes: known ? known.isClosed || known.stageBucket === 'Done' : false,
      sendsBack: known?.isReopenTrigger === true,
    });
  }
  return out;
}

const ACTIVITY_BY_TRACK: Record<string, string> = {
  RND: 'development',
  RD: 'development',
  IMP: 'development',
  Implement: 'development',
  INFRA: 'development',
  UXBA: 'specification',
  QA: 'testing',
  SUP: 'support',
};

/** Activity picked for the person before they choose: the one of their track, else myProject's own default. */
export function defaultTimeActivity(track: string | null | undefined, activities: readonly TimeActivity[]): number | null {
  const wanted = ACTIVITY_BY_TRACK[track ?? ''];
  const hit = wanted ? activities.find((a) => a.name.trim().toLowerCase() === wanted) : undefined;
  return (hit ?? activities.find((a) => a.isDefault) ?? activities[0])?.id ?? null;
}

/** Comment text for someone whose own myProject account is not the one that posts it. */
export function signedComment(comment: string, name: string): string {
  return `**${name}** (ผ่าน myTask)\n\n${comment}`;
}

/** Note left on myProject so its history shows who made a change through myTask. */
export function actorNote(what: string, name: string): string {
  return `${what} โดย ${name} ผ่าน myTask`;
}
