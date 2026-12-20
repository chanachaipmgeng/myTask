/**
 * Project overview read from myProject (OpenProject project page): status, description,
 * project attributes (custom fields), phases (versions), parent / sub-projects, member count.
 * Read-only; shown on /org/projects/:id.
 */

export type OpProjectStatusId = 'not_started' | 'on_track' | 'at_risk' | 'off_track' | 'finished' | 'discontinued';

export const OP_PROJECT_STATUS: Record<
  OpProjectStatusId,
  { label: string; tone: 'secondary' | 'success' | 'warning' | 'danger' | 'info' }
> = {
  not_started: { label: 'ยังไม่เริ่ม', tone: 'secondary' },
  on_track: { label: 'ตามแผน', tone: 'success' },
  at_risk: { label: 'มีความเสี่ยง', tone: 'warning' },
  off_track: { label: 'หลุดแผน', tone: 'danger' },
  finished: { label: 'เสร็จแล้ว', tone: 'info' },
  discontinued: { label: 'ยกเลิก', tone: 'secondary' },
};

export type ProjectAttributeKind = 'text' | 'number' | 'date' | 'bool' | 'option' | 'user' | 'markdown';

export interface ProjectOverviewAttribute {
  /** customFieldN */
  key: string;
  label: string;
  kind: ProjectAttributeKind;
  /** Display text (options / users joined with ", "; dates as yyyy-mm-dd). */
  value: string;
  /** Rendered HTML for long text (kind 'markdown'). */
  html?: string;
}

export interface ProjectOverviewVersion {
  id: number;
  name: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
}

export interface ProjectOverviewResponse {
  ok: boolean;
  message?: string;
  /** Link to the project page in myProject. */
  opUrl?: string;
  name?: string;
  identifier?: string;
  active?: boolean;
  public?: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
  status?: { id: string; label: string; tone: string } | null;
  statusExplanationHtml?: string | null;
  descriptionHtml?: string | null;
  attributes?: ProjectOverviewAttribute[];
  /** Contact phone / e-mail attributes were left out for this viewer. */
  contactsHidden?: boolean;
  versions?: ProjectOverviewVersion[];
  parent?: { id: number; name: string } | null;
  subprojects?: { id: number; name: string }[];
  memberCount?: number | null;
  /** The viewer may edit the project in myProject from this app (admin, manager, lead). */
  canEdit?: boolean;
}

/** Editing a project's myProject fields (name, status, description, project attributes). */
export type ProjectEditKind = 'text' | 'markdown' | 'int' | 'float' | 'date' | 'bool' | 'option' | 'user';

export interface ProjectEditOption {
  /** API link of the value (/api/v3/custom_options/…, /api/v3/users/…, /api/v3/project_statuses/…). */
  href: string;
  label: string;
}

/** A value as sent and received: text / number / bool, or link hrefs for option and user fields. */
export type ProjectEditValue = string | number | boolean | string[] | null;

export interface ProjectEditField {
  /** name | status | statusExplanation | description | customFieldN */
  key: string;
  label: string;
  kind: ProjectEditKind;
  multiple?: boolean;
  required: boolean;
  options?: ProjectEditOption[];
  /**
   * The value holds a password or token: it is sent masked and cannot be saved from this app
   * (saving the masked text would overwrite the real value in myProject).
   */
  locked?: boolean;
  value: ProjectEditValue;
}

export interface ProjectEditFormResponse {
  ok: boolean;
  message?: string;
  /** OPENPROJECT_WRITEBACK is on (otherwise only the check with myProject runs). */
  writeback?: boolean;
  fields?: ProjectEditField[];
}

export type ProjectFieldEdits = Record<string, ProjectEditValue>;

export interface ProjectSaveResponse {
  ok: boolean;
  dryRun?: boolean;
  writebackDisabled?: boolean;
  message?: string;
  errors?: string[];
  changed?: string[];
}
