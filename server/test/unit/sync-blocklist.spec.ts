import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  archiveProjectBlocklist,
  archiveTicket,
  getBlockedExternalIds,
  getSyncSourcesEnabled,
  isEntityBlocked,
  listArchivedWorkItems,
  listSyncBlocklist,
  purgeTicket,
  restoreProjectBlocklist,
  restoreTicket,
  setSyncSourceEnabled,
} from '../../src/data/sync-blocklist.repo';
import { Queryable } from '../../src/db/db.service';

describe('Phase 4: Sync Blocklist, Soft-Delete & Hard Purge Lifecycle', () => {
  function createMockDb() {
    let blocklistRows: any[] = [];
    let workItemsRows: any[] = [
      {
        id: 'T-1001',
        source: 'openproject',
        op_id: 1001,
        assignee_id: 'dev1',
        closed: false,
        data: { title: 'Bug in payment module', opProject: 'core-api' },
        deleted_at: null,
        deleted_by: null,
      },
      {
        id: 'T-1002',
        source: 'openproject',
        op_id: 1002,
        assignee_id: 'dev2',
        closed: false,
        data: { title: 'Feature export CSV', opProject: 'billing-app' },
        deleted_at: null,
        deleted_by: null,
      },
    ];
    let settingsRows: any[] = [
      { key: 'sync_sources_enabled', value: { openproject: true, gitlab: true } },
    ];

    const mockDb: Queryable = {
      async query<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
        const s = sql.toUpperCase();

        // 1. SELECT from sync_blocklist
        if (s.includes('FROM SYNC_BLOCKLIST') && s.includes('EXTERNAL_ID = $3')) {
          const match = blocklistRows.filter(
            (r) => r.source === params[0] && r.entity_type === params[1] && r.external_id === params[2],
          );
          return [{ count: String(match.length) }] as any;
        }

        if (s.includes('SELECT EXTERNAL_ID FROM SYNC_BLOCKLIST')) {
          const match = blocklistRows.filter(
            (r) => r.source === params[0] && r.entity_type === params[1],
          );
          return match.map((r) => ({ external_id: r.external_id })) as any;
        }

        if (s.includes('SELECT ID, SOURCE, EXTERNAL_ID, ENTITY_TYPE, REASON, DELETED_BY, DELETED_AT FROM SYNC_BLOCKLIST')) {
          let list = [...blocklistRows];
          if (params.length > 0) {
            list = list.filter((r) => r.source === params[0]);
          }
          return list as any;
        }

        // 2. INSERT into sync_blocklist
        if (s.includes('INSERT INTO SYNC_BLOCKLIST')) {
          const source = params[0] as string;
          const externalId = params[1] as string;
          const entityType = s.includes("'PROJECT'") ? 'project' : 'ticket';
          const reason = params[2] as string;
          const deletedBy = params[3] as string;

          const existingIdx = blocklistRows.findIndex(
            (r) => r.source === source && r.external_id === externalId && r.entity_type === entityType,
          );
          const entry = {
            id: existingIdx >= 0 ? blocklistRows[existingIdx].id : blocklistRows.length + 1,
            source,
            external_id: externalId,
            entity_type: entityType,
            reason,
            deleted_by: deletedBy,
            deleted_at: new Date(),
          };
          if (existingIdx >= 0) {
            blocklistRows[existingIdx] = entry;
          } else {
            blocklistRows.push(entry);
          }
          return [] as any;
        }

        // 3. DELETE FROM sync_blocklist
        if (s.includes('DELETE FROM SYNC_BLOCKLIST')) {
          if (s.includes("ENTITY_TYPE = 'PROJECT'")) {
            blocklistRows = blocklistRows.filter(
              (r) => !(r.source === 'openproject' && r.entity_type === 'project' && r.external_id === params[0]),
            );
          } else {
            blocklistRows = blocklistRows.filter(
              (r) => !(r.entity_type === 'ticket' && (r.external_id === params[0] || r.external_id === params[1])),
            );
          }
          return [] as any;
        }

        // 4. work_items query
        if (s.includes('SELECT') && s.includes('FROM WORK_ITEMS') && s.includes('WHERE ID = $1')) {
          const item = workItemsRows.find((w) => w.id === params[0]);
          return item ? [item as any] : [];
        }

        // 5. UPDATE work_items
        if (s.includes('UPDATE WORK_ITEMS SET DELETED_AT = NOW()')) {
          const item = workItemsRows.find((w) => w.id === params[0]);
          if (item) {
            item.deleted_at = new Date();
            item.deleted_by = params[1];
          }
          return [] as any;
        }

        if (s.includes('UPDATE WORK_ITEMS SET DELETED_AT = NULL')) {
          const item = workItemsRows.find((w) => w.id === params[0]);
          if (item) {
            item.deleted_at = null;
            item.deleted_by = null;
          }
          return [] as any;
        }

        // 6. DELETE FROM work_items
        if (s.includes('DELETE FROM WORK_ITEMS')) {
          const idx = workItemsRows.findIndex((w) => w.id === params[0]);
          if (idx >= 0) workItemsRows.splice(idx, 1);
          return [] as any;
        }

        // 7. listArchivedWorkItems
        if (s.includes('FROM WORK_ITEMS') && s.includes('DELETED_AT IS NOT NULL')) {
          const archived = workItemsRows.filter((w) => w.deleted_at !== null);
          return archived.map((w) => ({
            id: w.id,
            source: w.source,
            op_id: w.op_id,
            title: w.data?.title ?? w.id,
            assignee_id: w.assignee_id,
            assignee_name: 'Dev',
            project_key: w.data?.opProject ?? '',
            deleted_at: w.deleted_at,
            deleted_by: w.deleted_by,
            reason: 'Testing',
          })) as any;
        }

        // 8. settings sync_sources_enabled
        if (s.includes("SELECT VALUE FROM SETTINGS WHERE KEY = 'SYNC_SOURCES_ENABLED'")) {
          const row = settingsRows.find((r) => r.key === 'sync_sources_enabled');
          return row ? [row as any] : [];
        }

        if (s.includes('INSERT INTO SETTINGS (KEY, VALUE)')) {
          const val = JSON.parse(params[0] as string);
          settingsRows = [{ key: 'sync_sources_enabled', value: val }];
          return [] as any;
        }

        return [] as any;
      },
    };

    return { mockDb, getBlocklist: () => blocklistRows, getWorkItems: () => workItemsRows };
  }

  it('archiveTicket soft-deletes work_item and adds externalId to sync_blocklist', async () => {
    const { mockDb, getBlocklist, getWorkItems } = createMockDb();

    const res = await archiveTicket(mockDb, 'T-1001', 'Duplicate ticket', 'admin-user');
    assert.equal(res.ok, true);

    const ticket = getWorkItems().find((w) => w.id === 'T-1001');
    assert.ok(ticket?.deleted_at, 'deleted_at should be populated');
    assert.equal(ticket?.deleted_by, 'admin-user');

    const blocked = await isEntityBlocked(mockDb, 'openproject', 'ticket', '1001');
    assert.equal(blocked, true, 'WP 1001 should be blocked from sync');

    const list = await listArchivedWorkItems(mockDb);
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 'T-1001');
  });

  it('restoreTicket clears deleted_at and removes externalId from sync_blocklist', async () => {
    const { mockDb, getWorkItems } = createMockDb();

    await archiveTicket(mockDb, 'T-1001', 'Archived', 'admin-user');
    assert.equal(await isEntityBlocked(mockDb, 'openproject', 'ticket', '1001'), true);

    const restoreRes = await restoreTicket(mockDb, 'T-1001', 'admin-user');
    assert.equal(restoreRes.ok, true);

    const ticket = getWorkItems().find((w) => w.id === 'T-1001');
    assert.equal(ticket?.deleted_at, null);

    const blocked = await isEntityBlocked(mockDb, 'openproject', 'ticket', '1001');
    assert.equal(blocked, false, 'WP 1001 should no longer be blocked');

    const archived = await listArchivedWorkItems(mockDb);
    assert.equal(archived.length, 0);
  });

  it('purgeTicket rejects invalid confirmation and requires exact PURGE keyword', async () => {
    const { mockDb } = createMockDb();

    const res1 = await purgeTicket(mockDb, 'T-1001', 'delete', 'admin');
    assert.equal(res1.ok, false);
    assert.match(res1.message ?? '', /PURGE/);

    const res2 = await purgeTicket(mockDb, 'T-1001', '  PURGE  ', 'admin');
    assert.equal(res2.ok, true);
  });

  it('purgeTicket permanently deletes work_item while keeping blocklist guard intact', async () => {
    const { mockDb, getWorkItems } = createMockDb();

    const res = await purgeTicket(mockDb, 'T-1001', 'PURGE', 'admin');
    assert.equal(res.ok, true);

    const ticket = getWorkItems().find((w) => w.id === 'T-1001');
    assert.equal(ticket, undefined, 'Ticket should be deleted from work_items');

    const blocked = await isEntityBlocked(mockDb, 'openproject', 'ticket', '1001');
    assert.equal(blocked, true, 'Blocklist guard must remain to prevent re-sync from OpenProject');
  });

  it('getBlockedExternalIds returns all blocked IDs for OpenProject sync filter', async () => {
    const { mockDb } = createMockDb();

    await archiveTicket(mockDb, 'T-1001', 'Archived', 'admin');
    await archiveTicket(mockDb, 'T-1002', 'Archived', 'admin');

    const blockedSet = await getBlockedExternalIds(mockDb, 'openproject', 'ticket');
    assert.equal(blockedSet.has('1001'), true);
    assert.equal(blockedSet.has('1002'), true);
    assert.equal(blockedSet.has('9999'), false);
  });

  it('getSyncSourcesEnabled and setSyncSourceEnabled manage master source toggles', async () => {
    const { mockDb } = createMockDb();

    const initial = await getSyncSourcesEnabled(mockDb);
    assert.equal(initial.openproject, true);
    assert.equal(initial.gitlab, true);

    const updated = await setSyncSourceEnabled(mockDb, 'openproject', false);
    assert.equal(updated.openproject, false);
    assert.equal(updated.gitlab, true);

    const fresh = await getSyncSourcesEnabled(mockDb);
    assert.equal(fresh.openproject, false);
  });
});
