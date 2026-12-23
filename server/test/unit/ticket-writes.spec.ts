import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { MasterStatus } from '../../../shared/domain/master-registry';
import { interruptEdits } from '../../../shared/domain/interrupts';
import { defaultTimeActivity, signedComment, statusChoices } from '../../../shared/domain/ticket-writes';
import { WorkItemsController } from '../../src/api/work-items.controller';
import { describeEditableFields, buildCustomFieldPatch, type OpFormSchema } from '../../src/integrations/openproject/op-field-edit';
import { OpenProjectClient } from '../../src/integrations/openproject/openproject.client';
import { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';

const master = [
  { name: 'Open', stageBucket: 'Backlog', opStatusId: 1 },
  { name: 'Work in Progress', stageBucket: 'In Progress', opStatusId: 7 },
  { name: '*Developed', stageBucket: 'Ready for QA', opStatusId: 8, isFairCutoff: true },
  { name: '*Test Failed and Re-Work', stageBucket: 'Reopened', opStatusId: 11, isReopenTrigger: true },
  { name: 'Completed/Closed', stageBucket: 'Done', opStatusId: 12, isClosed: true },
].map((s) => ({ isClosed: false, isFairCutoff: false, isReopenTrigger: false, active: true, sortOrder: 0, ...s })) as unknown as MasterStatus[];

const allowed = [
  { id: 1, name: 'Open' },
  { id: 7, name: 'Work in Progress' },
  { id: 8, name: '*Developed' },
  { id: 11, name: '*Test Failed and Re-Work' },
  { id: 12, name: 'Completed/Closed' },
  { id: 77, name: 'New status nobody mapped' },
];

describe('status choices on a ticket', () => {
  it('offers a lead every status myProject allows except the current one', () => {
    const list = statusChoices('lead', 'Work in Progress', allowed, master);
    assert.deepEqual(list.map((s) => s.id), [1, 8, 11, 12, 77]);
    assert.equal(list.find((s) => s.id === 8)?.countsAsDelivered, true);
    assert.equal(list.find((s) => s.id === 12)?.closes, true);
    assert.equal(list.find((s) => s.id === 77)?.stage, null);
  });

  it('keeps closing, and statuses nobody mapped, away from a member', () => {
    assert.deepEqual(statusChoices('member', 'Work in Progress', allowed, master).map((s) => s.id), [1, 8, 11]);
  });

  it('offers a member nothing once the ticket is closed, and an executive nothing at all', () => {
    assert.deepEqual(statusChoices('member', 'Completed/Closed', allowed, master), []);
    assert.deepEqual(statusChoices('executive', 'Open', allowed, master), []);
  });
});

describe('time entry defaults', () => {
  const activities = [
    { id: 1, name: 'Management', isDefault: true },
    { id: 3, name: 'Development', isDefault: false },
    { id: 4, name: 'Testing', isDefault: false },
    { id: 5, name: 'Support', isDefault: false },
  ];
  it('picks the activity of the person’s track, not myProject’s Management default', () => {
    assert.equal(defaultTimeActivity('RND', activities), 3);
    assert.equal(defaultTimeActivity('QA', activities), 4);
    assert.equal(defaultTimeActivity('SUP', activities), 5);
  });
  it('falls back to the myProject default when the track’s activity is missing', () => {
    assert.equal(defaultTimeActivity('UXBA', activities), 1);
    assert.equal(defaultTimeActivity('RND', []), null);
  });
});

describe('interrupt edits', () => {
  it('ticks the box and writes the urgent ticket numbers', () => {
    assert.deepEqual(interruptEdits('OP-74049, 74046 74049', 73999), {
      ok: true,
      ids: ['OP-74049', 'OP-74046'],
      edits: { effectFromImmediate: true, immediateId: '74049,74046' },
    });
  });
  it('refuses an empty list and the ticket itself', () => {
    assert.equal(interruptEdits('ด่วน', 73999).ok, false);
    assert.equal(interruptEdits('73999', 73999).ok, false);
  });
});

describe('due date in the ticket editor', () => {
  const schema = {
    startDate: { type: 'Date', name: 'Start date', writable: true },
    dueDate: { type: 'Date', name: 'Finish date', writable: true },
  } as unknown as OpFormSchema;
  const wp = { id: 5, startDate: '2026-12-01', dueDate: '2026-12-10', _links: {} } as never;

  it('shows the stored dates and writes the due date back', () => {
    const fields = describeEditableFields(wp, schema, {} as never);
    assert.deepEqual(fields.map((f) => [f.key, f.value, f.restricted]), [
      ['startDate', '2026-12-01', true],
      ['dueDate', '2026-12-10', true],
    ]);
    const patch = buildCustomFieldPatch({ dueDate: '2026-12-15' }, fields, { allowRestricted: true });
    assert.deepEqual(patch.body, { dueDate: '2026-12-15' });
  });

  it('refuses a member', () => {
    const fields = describeEditableFields(wp, schema, {} as never);
    assert.match(buildCustomFieldPatch({ dueDate: '2026-12-15' }, fields).errors.join(), /หัวหน้าทีม/);
  });
});

function makeService(over: Record<string, unknown> = {}, writeback = true) {
  const calls: [string, unknown][] = [];
  const client = {
    getWorkPackage: async (id: number) => ({ id, lockVersion: 4, _links: { status: { href: '/api/v3/statuses/7', title: 'Work in Progress' } } }),
    getWorkPackageForm: async () => ({
      schema: { status: { _embedded: { allowedValues: allowed } } },
      payload: {},
      validationErrors: {},
    }),
    patchStatus: async (id: number, statusId: number, lockVersion: number) => {
      calls.push(['patchStatus', { id, statusId, lockVersion }]);
      return { id, lockVersion: 5 };
    },
    createTimeEntry: async (payload: unknown) => {
      calls.push(['createTimeEntry', payload]);
      return { id: 9 };
    },
    postActivityComment: async (id: number, comment: string, options?: unknown) => {
      calls.push(['comment', { id, comment, options }]);
    },
    getCurrentUser: async () => ({ id: 90, name: 'Token Owner' }),
    ...over,
  };
  const service = Object.create(OpenProjectSyncService.prototype) as OpenProjectSyncService;
  Object.assign(service, {
    config: { openproject: { writeback } },
    db: { query: async () => [] },
    log: { warn: () => undefined, log: () => undefined },
    getClient: async () => client,
    remapWorkPackage: async (_c: unknown, wp: { id: number }) => {
      calls.push(['remap', wp.id]);
    },
  });
  return { service, calls };
}

describe('writing who does a ticket to myProject', () => {
  const people = [
    { id: 10, name: 'Dev', _type: 'User', _links: { self: { href: '/api/v3/users/10' } } },
    { id: 11, name: 'Head', _type: 'User', _links: { self: { href: '/api/v3/users/11' } } },
  ];
  const userField = (name: string) => ({
    type: 'User', name, writable: true, required: false, _links: { allowedValues: { href: '/api/v3/projects/1/available_assignees' } },
  });
  const ownerService = (schema: Record<string, unknown>, assignee: string | null = null, writeback = true) => {
    const patches: unknown[] = [];
    const made = makeService({
      getWorkPackage: async (id: number) => ({ id, lockVersion: 4, _links: { assignee: { href: assignee }, customField42: { href: null } } }),
      getWorkPackageForm: async () => ({ schema, payload: {}, validationErrors: {} }),
      getAllowedPrincipals: async () => people,
      patchWorkPackageRaw: async (_id: number, body: unknown) => {
        patches.push(body);
        return { id: 500, lockVersion: 5 };
      },
    }, writeback);
    Object.assign(made.service, { principalCache: new Map() });
    return { ...made, patches };
  };

  it('fills in Programmer and Assignee together, then stores the ticket as myProject now has it', async () => {
    const { service, patches, calls } = ownerService({ assignee: userField('Assignee'), customField42: userField('Programmer') });
    assert.equal(await service.writebackOwner(500, 10), null);
    assert.deepEqual(patches, [
      { lockVersion: 4, _links: { assignee: { href: '/api/v3/users/10' }, customField42: { href: '/api/v3/users/10' } } },
    ]);
    assert.deepEqual(calls, [['remap', 500]]);
  });

  it('writes only the Assignee on a type without a Programmer', async () => {
    const { service, patches } = ownerService({ assignee: userField('Assignee') });
    assert.equal(await service.writebackOwner(500, 10), null);
    assert.deepEqual(patches, [{ lockVersion: 4, _links: { assignee: { href: '/api/v3/users/10' } } }]);
  });

  it('writes nothing for somebody outside the project, or while writeback is off', async () => {
    const schema = { assignee: userField('Assignee'), customField42: userField('Programmer') };
    const outsider = ownerService(schema);
    assert.match((await outsider.service.writebackOwner(500, 99))!, /Assignee|Programmer/);
    assert.deepEqual(outsider.patches, []);
    const off = ownerService(schema, null, false);
    assert.equal(await off.service.writebackOwner(500, 10), null);
    assert.deepEqual(off.patches, []);
  });
});

describe('writing a status to myProject', () => {
  it('changes the status and stores the ticket as myProject now has it', async () => {
    const { service, calls } = makeService();
    assert.deepEqual(await service.writebackStatus(500, 8), { ok: true, status: { id: 8, name: '*Developed' } });
    assert.deepEqual(calls, [
      ['patchStatus', { id: 500, statusId: 8, lockVersion: 4 }],
      ['remap', 500],
    ]);
  });

  it('writes nothing for a status the workflow does not allow, or while writeback is off', async () => {
    const one = makeService();
    assert.equal((await one.service.writebackStatus(500, 14)).ok, false);
    assert.deepEqual(one.calls, []);
    const off = makeService({}, false);
    assert.equal((await off.service.writebackStatus(500, 8)).ok, false);
    assert.deepEqual(off.calls, []);
  });
});

describe('logging time', () => {
  it('logs the hours for the person who worked and refreshes the ticket', async () => {
    const { service, calls } = makeService();
    const err = await service.writebackTimeEntry({ workPackageId: 500, hours: 'PT2H', spentOn: '2026-12-23', opUserId: 117, activityId: 3 });
    assert.equal(err, null);
    assert.deepEqual(calls, [
      ['createTimeEntry', { workPackageId: 500, hours: 'PT2H', spentOn: '2026-12-23', opUserId: 117, activityId: 3 }],
      ['remap', 500],
    ]);
  });

  it('still reports success when only the refresh fails, so nobody logs the hours twice', async () => {
    const { service } = makeService({ getWorkPackage: async () => { throw new Error('timeout'); } });
    assert.equal(await service.writebackTimeEntry({ workPackageId: 500, hours: 'PT2H', spentOn: '2026-12-23', opUserId: 117 }), null);
  });

  it('sends the person and the activity as links', async () => {
    let body: any = null;
    const client = new OpenProjectClient('https://op.example', 'token', (async (_u: unknown, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: 1 }), { status: 201 });
    }) as typeof fetch);
    await client.createTimeEntry({ workPackageId: 5, hours: 'PT1H', spentOn: '2026-12-23', opUserId: 117, activityId: 3 });
    assert.equal(body._links.user.href, '/api/v3/users/117');
    assert.equal(body._links.activity.href, '/api/v3/time_entries/activities/3');
  });
});

describe('who did it', () => {
  it('leaves a quiet note on myProject when someone other than the token owner made the change', async () => {
    const { service, calls } = makeService();
    await service.noteActor(500, { opUserId: 117, name: 'สมาชิก ก' }, 'เปลี่ยนสถานะเป็น *Developed');
    assert.deepEqual(calls, [
      ['comment', { id: 500, comment: 'เปลี่ยนสถานะเป็น *Developed โดย สมาชิก ก ผ่าน myTask', options: { notify: false } }],
    ]);
  });

  it('adds nothing for the token owner, whose name myProject shows anyway', async () => {
    const { service, calls } = makeService();
    await service.noteActor(500, { opUserId: 90, name: 'Token Owner' }, 'x');
    assert.deepEqual(calls, []);
  });

  it('puts the writer’s name on a comment only when it is not the token owner', async () => {
    const { service, calls } = makeService();
    await service.writebackComment(500, 'เสร็จแล้ว', { opUserId: 117, name: 'สมาชิก ก' });
    await service.writebackComment(500, 'รับทราบ', { opUserId: 90, name: 'Token Owner' });
    assert.deepEqual(calls.map(([, c]) => (c as { comment: string }).comment), [signedComment('เสร็จแล้ว', 'สมาชิก ก'), 'รับทราบ']);
    assert.match(signedComment('เสร็จแล้ว', 'สมาชิก ก'), /^\*\*สมาชิก ก\*\* \(ผ่าน myTask\)\n\nเสร็จแล้ว$/);
  });
});

/** Controller with one ticket OP-500 of `owner`, seen by `self`. */
function makeController(self: { id: string; access: string; opUserId: number | null }) {
  const calls: [string, unknown][] = [];
  const ticket = { qaAssigneeId: 'tester', opStatus: 'Work in Progress', workflowStatus: 'In Progress' };
  const db = {
    query: async (sql: string) =>
      /FROM people/i.test(sql)
        ? [{ id: self.id, full_name: 'ชื่อเต็ม', nickname: 'เล่น', openproject_user_id: self.opUserId, track: 'RND', active: true }]
        : /FROM work_items/i.test(sql)
          ? [{ data: ticket, id: 'OP-500', op_id: 500, source: 'openproject', assignee_id: 'owner', closed: false, closed_on: null }]
          : [],
    audit: async (_actor: unknown, action: string) => void calls.push(['audit', action]),
  };
  const sync = {
    writebackTimeEntry: async (p: unknown) => (calls.push(['time', p]), null),
    writebackStatus: async (opId: number, statusId: number) => (calls.push(['status', { opId, statusId }]), { ok: true, status: { id: statusId, name: 'x' } }),
    getAllowedStatuses: async () => allowed,
    noteActor: async (_id: number, actor: unknown) => void calls.push(['note', actor]),
  };
  const scope = {
    resolve: async () => ({ selfId: self.id, access: self.access, isAdmin: self.access === 'admin', assertCanAccessTicket: () => undefined }),
  };
  const controller = new WorkItemsController(db as never, sync as never, scope as never, { openproject: { writeback: true } } as never);
  Object.assign(controller, { masterStatuses: async () => master });
  return { controller, calls };
}
const req = {} as never;

describe('work item endpoints that write to myProject', () => {
  it('logs time for the person signed in, never for the token owner', async () => {
    const { controller, calls } = makeController({ id: 'owner', access: 'member', opUserId: 117 });
    const res = await controller.createTimeEntry('OP-500', { hours: 1.5, spentOn: '2026-12-23', activityId: 3 }, req);
    assert.equal(res.ok, true);
    assert.deepEqual(calls[0], ['time', { workPackageId: 500, hours: 'PT1H30M', spentOn: '2026-12-23', comment: undefined, opUserId: 117, activityId: 3 }]);
  });

  it('lets the tester log time on the ticket they test, but nobody outside it', async () => {
    const tester = makeController({ id: 'tester', access: 'member', opUserId: 120 });
    assert.equal((await tester.controller.createTimeEntry('OP-500', { hours: 1, spentOn: '2026-12-23' }, req)).ok, true);
    const other = makeController({ id: 'someone', access: 'member', opUserId: 118 });
    await assert.rejects(() => other.controller.createTimeEntry('OP-500', { hours: 1, spentOn: '2026-12-23' }, req));
    assert.deepEqual(other.calls, []);
  });

  it('refuses to log time for someone without a myProject account', async () => {
    const { controller, calls } = makeController({ id: 'owner', access: 'member', opUserId: null });
    const res = await controller.createTimeEntry('OP-500', { hours: 1, spentOn: '2026-12-23' }, req);
    assert.equal(res.ok, false);
    assert.match((res as { message: string }).message, /myProject/);
    assert.deepEqual(calls, []);
  });

  it('lets the owner send work to QA but not close it', async () => {
    const { controller, calls } = makeController({ id: 'owner', access: 'member', opUserId: 117 });
    assert.equal((await controller.changeOpStatus('OP-500', { statusId: 8 }, req)).ok, true);
    assert.deepEqual(calls[0], ['status', { opId: 500, statusId: 8 }]);
    await assert.rejects(() => controller.changeOpStatus('OP-500', { statusId: 12 }, req), /หัวหน้า/);
  });

  it('refuses a member on someone else’s ticket and lets a lead close it', async () => {
    const other = makeController({ id: 'someone', access: 'member', opUserId: 118 });
    await assert.rejects(() => other.controller.changeOpStatus('OP-500', { statusId: 8 }, req));
    assert.deepEqual(other.calls, []);
    const lead = makeController({ id: 'lead', access: 'lead', opUserId: 119 });
    assert.equal((await lead.controller.changeOpStatus('OP-500', { statusId: 12 }, req)).ok, true);
  });
});
