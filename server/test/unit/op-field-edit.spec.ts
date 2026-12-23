import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { autoSlaDates } from '../../../shared/domain/op-fields';
import { DEFAULT_OPENPROJECT_MAPPING, type OpWorkPackage } from '../../src/integrations/openproject/openproject.mapper';
import {
  buildCustomFieldPatch,
  describeEditableFields,
  formValidationMessages,
  principalFieldLinks,
  principalOptions,
  type OpFormSchema,
} from '../../src/integrations/openproject/op-field-edit';

const schema: OpFormSchema = {
  customField215: { type: 'String', name: 'สาเหตุของปัญหา', writable: true },
  customField217: { type: 'String', name: 'แนวทางการแก้ไข', writable: true },
  customField127: { type: 'Integer', name: 'Test Failed', writable: true },
  customField47: { type: 'Boolean', name: 'Effect from immediate', writable: true },
  customField43: { type: 'Date', name: 'Receipt Date', writable: true },
  customField189: { type: 'Float', name: 'Actual Man-hours', writable: false },
  customField198: {
    type: '[]CustomOption',
    name: 'Test Failed Type',
    writable: true,
    _embedded: { allowedValues: [{ id: 272, value: 'Angular' }, { id: 273, value: 'API' }] },
  },
  customField195: {
    type: 'CustomOption',
    name: 'Unit Test',
    writable: true,
    _embedded: { allowedValues: [{ id: 262, value: 'ทดสอบตามมาตรฐาน' }, { id: 264, value: 'ไม่ได้ทดสอบ' }] },
  },
};

const wp: OpWorkPackage = {
  id: 501,
  lockVersion: 7,
  customField215: 'เดิม',
  customField127: 2,
  customField47: true,
  customField43: '2026-12-01',
  _links: {
    customField198: [{ href: '/api/v3/custom_options/273', title: 'API' }],
    customField195: { href: null, title: undefined },
  },
};

const fields = describeEditableFields(wp, schema, DEFAULT_OPENPROJECT_MAPPING.customFields);
const byKey = (key: string) => fields.find((f) => f.key === key);

describe('describeEditableFields', () => {
  it('lists only CFs that exist on the work package type, with current values', () => {
    assert.equal(byKey('problemCause')?.cfKey, 'customField215');
    assert.equal(byKey('problemCause')?.value, 'เดิม');
    assert.equal(byKey('testFailedCount')?.value, 2);
    assert.equal(byKey('effectFromImmediate')?.value, true);
    assert.equal(byKey('receiptDate')?.value, '2026-12-01');
    assert.deepEqual(byKey('testFailTypes')?.value, [273]);
    assert.equal(byKey('testFailTypes')?.multiple, true);
    assert.equal(byKey('unitTest')?.multiple, false);
    assert.deepEqual(byKey('unitTest')?.value, []);
    assert.equal(byKey('immediateId'), undefined);
    assert.equal(byKey('actualHours')?.writable, false);
  });

  it('uses the fallback CF when the primary one is not on this type', () => {
    const alt = describeEditableFields(
      { id: 1, _links: {} },
      { customField222: { type: 'String', name: 'สาเหตุ' } },
      DEFAULT_OPENPROJECT_MAPPING.customFields,
    );
    assert.equal(alt.find((f) => f.key === 'problemCause')?.cfKey, 'customField222');
  });
});

describe('buildCustomFieldPatch', () => {
  it('builds plain values and option links', () => {
    const { body, errors, changedKeys } = buildCustomFieldPatch(
      {
        problemCause: '  ใหม่  ',
        solution: '',
        testFailedCount: 3,
        effectFromImmediate: false,
        receiptDate: '2026-12-02',
        testFailTypes: [272, 273, 272],
        unitTest: [262],
      },
      fields,
    );
    assert.deepEqual(errors, []);
    assert.equal(body['customField215'], 'ใหม่');
    assert.equal(body['customField217'], null);
    assert.equal(body['customField127'], 3);
    assert.equal(body['customField47'], false);
    assert.equal(body['customField43'], '2026-12-02');
    assert.deepEqual((body['_links'] as Record<string, unknown>)['customField198'], [
      { href: '/api/v3/custom_options/272' },
      { href: '/api/v3/custom_options/273' },
    ]);
    assert.deepEqual((body['_links'] as Record<string, unknown>)['customField195'], {
      href: '/api/v3/custom_options/262',
    });
    assert.equal(changedKeys.length, 7);
  });

  it('clears a single option with a null href', () => {
    const { body } = buildCustomFieldPatch({ unitTest: [] }, fields);
    assert.deepEqual((body['_links'] as Record<string, unknown>)['customField195'], { href: null });
  });

  it('rejects bad values, unknown fields and read-only fields', () => {
    const { errors, changedKeys } = buildCustomFieldPatch(
      {
        testFailedCount: -1,
        receiptDate: '02/12/2026',
        testFailTypes: [999],
        unitTest: [262, 264],
        immediateId: '123',
        actualHours: 4,
        effectFromImmediate: 'yes' as unknown as boolean,
      },
      fields,
    );
    assert.equal(changedKeys.length, 0);
    assert.equal(errors.length, 7);
  });
});

describe('formValidationMessages', () => {
  it('flattens OpenProject validation errors', () => {
    assert.deepEqual(formValidationMessages({ customField127: { message: 'is not a number' } }), [
      'customField127: is not a number',
    ]);
    assert.deepEqual(formValidationMessages(undefined), []);
  });
});

describe('autoSlaDates', () => {
  it('derives policy and alert from the edited receipt date (working days)', () => {
    const auto = autoSlaDates(
      { ticketType: 'Bug-Fix', closed: false, readyForQaAt: '2026-12-09', autoSla: null },
      '2026-12-04',
    );
    assert.equal(auto.receiptDate, '2026-12-04');
    assert.ok(auto.policyDate && auto.policyDate > '2026-12-04');
    assert.ok(auto.alertDate && auto.alertDate <= auto.policyDate!);
    assert.equal(auto.replyDate, '2026-12-09');
  });
});


describe('assignee / Programmer fields', () => {
  const userSchema: OpFormSchema = {
    assignee: { type: 'User', name: 'Assignee', writable: true, _links: { allowedValues: { href: '/api/v3/projects/171/available_assignees' } } },
    customField42: { type: 'User', name: 'Programmer', writable: true, _links: { allowedValues: { href: '/api/v3/principals?filters=x&pageSize=-1' } } },
  };
  const userWp: OpWorkPackage = {
    id: 900,
    lockVersion: 3,
    _links: {
      assignee: { href: '/api/v3/users/90', title: 'Ex Member' },
      customField42: { href: '/api/v3/users/235', title: 'Dev A' },
    },
  };
  const views = describeEditableFields(userWp, userSchema, DEFAULT_OPENPROJECT_MAPPING.customFields);
  const view = (key: string) => views.find((f) => f.key === key)!;
  const members = [
    { _type: 'User', id: 235, name: 'Dev A', _links: { self: { href: '/api/v3/users/235' } } },
    { _type: 'User', id: 236, name: 'Ann B', _links: { self: { href: '/api/v3/users/236' } } },
    { _type: 'Group', id: 7, name: 'R&D Group', _links: { self: { href: '/api/v3/groups/7' } } },
  ];

  it('reads current users, keeps only Programmer for heads and links to the members list', () => {
    assert.equal(view('assignee').value, 90);
    assert.equal(view('programmer').cfKey, 'customField42');
    assert.equal(view('programmer').value, 235);
    assert.equal(view('assignee').restricted, undefined);
    assert.equal(view('programmer').restricted, true);
    assert.deepEqual(
      principalFieldLinks(views, userSchema).map((l) => [l.view.key, l.href]),
      [
        ['programmer', '/api/v3/principals?filters=x&pageSize=-1'],
        ['assignee', '/api/v3/projects/171/available_assignees'],
      ],
    );
  });

  it('offers users only, keeps a current user who left the project, and builds a user link PATCH', () => {
    const assigneeOptions = principalOptions(members, { id: 90, title: 'Ex Member', href: '/api/v3/users/90' });
    assert.deepEqual(assigneeOptions.map((o) => o.id), [90, 236, 235]);
    assert.match(assigneeOptions[0].label, /Ex Member/);
    view('assignee').options = assigneeOptions;
    view('programmer').options = principalOptions(members, { id: 235 });
    const { body, errors, changedKeys } = buildCustomFieldPatch({ programmer: 236, assignee: 235 }, views, { allowRestricted: true });
    assert.deepEqual(errors, []);
    assert.deepEqual(changedKeys.sort(), ['assignee', 'programmer']);
    assert.deepEqual(body['_links'], {
      customField42: { href: '/api/v3/users/236' },
      assignee: { href: '/api/v3/users/235' },
    });
    // members hand the ticket on, but only a lead or admin says who does the work
    assert.deepEqual(buildCustomFieldPatch({ assignee: 236 }, views).errors, []);
    assert.match(buildCustomFieldPatch({ programmer: 236 }, views).errors[0], /หัวหน้าทีมหรือผู้ดูแลระบบ/);
    // someone outside the members list is refused
    assert.match(buildCustomFieldPatch({ assignee: 999 }, views, { allowRestricted: true }).errors[0], /myProject/);
    // clearing the optional Programmer sends a null link (scoring falls back to Assignee)
    assert.deepEqual(buildCustomFieldPatch({ programmer: null }, views, { allowRestricted: true }).body['_links'], {
      customField42: { href: null },
    });
  });
});
