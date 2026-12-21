import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  connectionCredentialStatus,
  integrationHealth,
  integrationHealthLabel,
  integrationLastRunDay,
  opCreateAvailability,
  opCreateBlockedReason,
} from '../../../shared/domain/integration-status';
import { ganttTimelineWindow } from '../../../shared/domain/work-views';
import { resolveTeamWorkspaceAccess } from '../../../shared/domain/workspace-scope';

describe('team workspace access (/org/teams/:teamId)', () => {
  const known = ['implement', 'rd'];

  it('opens a known team for a viewer without team limits', () => {
    assert.equal(resolveTeamWorkspaceAccess('rd', known, null), 'ok');
  });

  it('reports an unknown or empty id as not found, for any viewer', () => {
    assert.equal(resolveTeamWorkspaceAccess('nope', known, null), 'not-found');
    assert.equal(resolveTeamWorkspaceAccess('nope', known, ['implement']), 'not-found');
    assert.equal(resolveTeamWorkspaceAccess('  ', known, null), 'not-found');
  });

  it('keeps a lead out of a team that exists but is outside their scope', () => {
    assert.equal(resolveTeamWorkspaceAccess('rd', known, ['implement']), 'out-of-scope');
    assert.equal(resolveTeamWorkspaceAccess('implement', known, ['implement']), 'ok');
  });

  it('treats an allowed team without active members as existing', () => {
    assert.equal(resolveTeamWorkspaceAccess('staging', known, ['implement', 'staging']), 'ok');
  });
});

describe('Gantt timeline window (/work/timeline)', () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00`);
  const bar = (start: string, end: string, baselineEnd?: string) => ({
    StartDate: day(start),
    EndDate: day(end),
    BaselineStartDate: baselineEnd ? day(start) : null,
    BaselineEndDate: baselineEnd ? day(baselineEnd) : null,
  });
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  it('starts at the oldest bar so overdue work stays on the chart', () => {
    const win = ganttTimelineWindow([bar('2026-10-20', '2026-11-05'), bar('2026-12-20', '2026-12-28')], '2026-12-22');
    assert.equal(iso(win.start), '2026-10-18');
    assert.equal(iso(win.end), '2027-01-07');
    assert.equal(iso(win.focus), '2026-12-17');
    assert.equal(win.hiddenBeforeStart, 0);
  });

  it('opens on the nearest bar when nothing is scheduled around today', () => {
    const past = ganttTimelineWindow([bar('2026-10-20', '2026-11-05')], '2026-12-22');
    assert.equal(iso(past.focus), '2026-10-22');
    const future = ganttTimelineWindow([bar('2027-02-10', '2027-02-20')], '2026-12-22');
    assert.equal(iso(future.focus), '2027-02-08');
  });

  it('ignores a baseline that reaches today when choosing where to open', () => {
    const win = ganttTimelineWindow([bar('2026-10-20', '2026-11-05', '2026-12-18')], '2026-12-22');
    assert.equal(iso(win.focus), '2026-10-22');
  });

  it('caps the window and counts rows that fall entirely before it', () => {
    const win = ganttTimelineWindow(
      [bar('2025-03-01', '2025-04-01'), bar('2025-11-01', '2026-12-30'), bar('2026-12-01', '2026-12-24')],
      '2026-12-22',
    );
    assert.equal(win.hiddenBeforeStart, 1);
    assert.equal(iso(win.start), '2025-12-20');
    assert.ok(win.focus.getTime() >= win.start.getTime() && win.focus.getTime() <= win.end.getTime());
  });

  it('still gives a window around today with no tasks', () => {
    const win = ganttTimelineWindow([], '2026-12-22');
    assert.equal(iso(win.start), '2026-12-15');
    assert.equal(iso(win.end), '2027-01-07');
    assert.equal(win.hiddenBeforeStart, 0);
  });
});

describe('integration status (one definition for every page)', () => {
  it('does not call a connection configured when its saved secret cannot be read', () => {
    const status = connectionCredentialStatus({
      url: 'https://op.example.com',
      envSecret: '',
      savedSecret: '',
      hasSavedSecret: true,
    });
    assert.deepEqual(status, { configured: false, hasSecret: false, secretUnreadable: true });
  });

  it('accepts an env secret or a readable saved secret, and needs a URL', () => {
    const base = { url: 'https://op.example.com', envSecret: '', savedSecret: '', hasSavedSecret: false };
    assert.equal(connectionCredentialStatus({ ...base, envSecret: 'tok' }).configured, true);
    assert.equal(connectionCredentialStatus({ ...base, savedSecret: 'tok', hasSavedSecret: true }).configured, true);
    assert.equal(connectionCredentialStatus({ ...base, url: '', envSecret: 'tok' }).configured, false);
    assert.equal(connectionCredentialStatus(base).secretUnreadable, false);
  });

  it('only reports "ok" after a successful last run', () => {
    assert.equal(integrationHealth({ configured: false, enabled: true }), 'not-configured');
    assert.equal(integrationHealth({ configured: true, enabled: false, lastRuns: [{ status: 'success' }] }), 'off');
    assert.equal(integrationHealth({ configured: true, enabled: true, lastRuns: [] }), 'untested');
    assert.equal(integrationHealth({ configured: true, enabled: true, lastRuns: [{ status: 'running' }] }), 'syncing');
    assert.equal(
      integrationHealth({ configured: true, enabled: true, lastRuns: [{ status: 'failed' }, { status: 'success' }] }),
      'failed',
    );
    assert.equal(integrationHealth({ configured: true, enabled: true, lastRuns: [{ status: 'success' }] }), 'ok');
  });

  it('labels each state in Thai and dates the last run in Bangkok time', () => {
    assert.equal(integrationHealthLabel('not-configured'), 'ยังไม่ได้ตั้งค่า');
    assert.equal(integrationHealthLabel('untested', { action: 'ส่ง' }), 'ตั้งค่าแล้ว · ยังไม่เคยส่ง');
    const runDay = integrationLastRunDay([{ status: 'success', finished_at: '2026-12-21T18:30:00Z' }]);
    assert.equal(runDay, '22/12/2026');
    assert.equal(integrationHealthLabel('ok', { lastRunDay: runDay }), 'เชื่อมต่อได้ · ซิงก์ล่าสุด 22/12/2026');
    assert.equal(integrationLastRunDay([]), '');
  });

  it('tells up front whether a ticket can be created on myProject', () => {
    assert.equal(opCreateAvailability(null), 'unknown');
    assert.equal(opCreateAvailability({ configured: false, enabled: true, writeback: true }), 'not-connected');
    assert.equal(opCreateAvailability({ configured: true, enabled: false, writeback: true }), 'not-connected');
    assert.equal(opCreateAvailability({ configured: true, enabled: true, writeback: false }), 'validate-only');
    assert.equal(opCreateAvailability({ configured: true, enabled: true, writeback: true }), 'ready');
    assert.equal(opCreateBlockedReason('ready', false), '');
    assert.equal(opCreateBlockedReason('unknown', true), '');
    assert.match(opCreateBlockedReason('not-connected', false), /แจ้งผู้ดูแลระบบ/);
    assert.match(opCreateBlockedReason('not-connected', true), /เชื่อมต่อ & ซิงก์/);
  });
});
