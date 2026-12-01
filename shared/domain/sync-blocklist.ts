/** Rows of the sync blocklist and archived (soft-deleted) tickets, shared by API and web app. */
export interface SyncBlocklistEntry {
  id: number;
  source: string;
  externalId: string;
  entityType: 'ticket' | 'project' | 'mr' | 'branch';
  reason: string | null;
  deletedBy: string | null;
  deletedAt: string;
}

export interface ArchivedTicketRow {
  id: string;
  source: string;
  opId: number | null;
  title: string;
  assigneeId: string;
  assigneeName?: string;
  projectKey: string;
  deletedAt: string;
  deletedBy: string | null;
  reason?: string | null;
}
