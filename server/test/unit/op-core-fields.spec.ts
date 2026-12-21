import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_OPENPROJECT_MAPPING, type OpWorkPackage } from '../../src/integrations/openproject/openproject.mapper';
import {
  buildCustomFieldPatch,
  describeEditableFields,
  hoursToIsoDuration,
  type OpFormSchema,
} from '../../src/integrations/openproject/op-field-edit';

// Shapes taken from a real myProject form (POST /work_packages/:id/form).
const schema: OpFormSchema = {
  subject: { type: 'String', name: 'Subject', writable: true, required: true, maxLength: 255 },
  priority: {
    type: 'Priority',
    name: 'Priority',
    writable: true,
    required: true,
    _embedded: {
      allowedValues: [
        { id: 7, name: 'Low', _links: { self: { href: '/api/v3/priorities/7' } } },
        { id: 8, name: 'Normal', _links: { self: { href: '/api/v3/priorities/8' } } },
        { id: 9, name: 'High', _links: { self: { href: '/api/v3/priorities/9' } } },
      ],
    },
  },
  estimatedTime: { type: 'Duration', name: 'Estimated time', writable: true, required: false },
  type: {
    type: 'Type',
    name: 'Type',
    writable: true,
    required: true,
    _embedded: {
      allowedValues: [
        { id: 13, name: 'DEV-Bugs Fix', _links: { self: { href: '/api/v3/types/13' } } },
        { id: 1, name: 'PM-Implement', _links: { self: { href: '/api/v3/types/1' } } },
      ],
    },
  },
  customField215: { type: 'String', name: 'สาเหตุของปัญหา', writable: true },
};

const wp: OpWorkPackage = {
  id: 73741,
  lockVersion: 12,
  subject: '[TEST] เดิม',
  estimatedTime: 'PT6H',
  _links: {
    priority: { href: '/api/v3/priorities/8', title: 'Normal' },
    type: { href: '/api/v3/types/13', title: 'DEV-Bugs Fix' },
  },
};

const fields = describeEditableFields(wp, schema, DEFAULT_OPENPROJECT_MAPPING.customFields);
const byKey = (key: string) => fields.find((f) => f.key === key);

describe('core work-package fields', () => {
  it('lists subject, priority, estimate and type with current values and choices', () => {
    assert.deepEqual(
      fields.filter((f) => f.group === 'core').map((f) => f.key),
      ['subject', 'priority', 'estimatedHours', 'opType'],
    );
    assert.equal(byKey('subject')?.value, '[TEST] เดิม');
    assert.equal(byKey('subject')?.required, true);
    assert.equal(byKey('priority')?.value, 8);
    assert.deepEqual(byKey('priority')?.options?.map((o) => o.label), ['Low', 'Normal', 'High']);
    assert.equal(byKey('estimatedHours')?.value, 6);
    assert.equal(byKey('opType')?.value, 13);
    assert.equal(byKey('estimatedHours')?.restricted, true);
    assert.equal(byKey('opType')?.restricted, true);
    assert.equal(byKey('priority')?.restricted, undefined);
  });

  it('builds a PATCH with subject, priority/type links and an ISO duration', () => {
    const { body, errors, changedKeys } = buildCustomFieldPatch(
      { subject: '  ใหม่  ', priority: 9, estimatedHours: 1.5, opType: 1 },
      fields,
      { allowRestricted: true },
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(changedKeys, ['subject', 'priority', 'estimatedHours', 'opType']);
    assert.equal(body['subject'], 'ใหม่');
    assert.equal(body['estimatedTime'], 'PT1.5H');
    assert.deepEqual(body['_links'], {
      priority: { href: '/api/v3/priorities/9' },
      type: { href: '/api/v3/types/1' },
    });
  });

  it('clears the estimate with null', () => {
    const { body, errors } = buildCustomFieldPatch({ estimatedHours: null }, fields, { allowRestricted: true });
    assert.deepEqual(errors, []);
    assert.ok('estimatedTime' in body);
    assert.equal(body['estimatedTime'], null);
  });

  it('refuses estimate and type for members but lets them change subject and priority', () => {
    const { body, errors, changedKeys } = buildCustomFieldPatch(
      { subject: 'ใหม่', priority: 7, estimatedHours: 12, opType: 1 },
      fields,
    );
    assert.deepEqual(changedKeys, ['subject', 'priority']);
    assert.equal(errors.length, 2);
    assert.ok(errors.every((e) => e.includes('หัวหน้าทีมหรือผู้ดูแลระบบ')));
    assert.equal(body['estimatedTime'], undefined);
    assert.deepEqual(body['_links'], { priority: { href: '/api/v3/priorities/7' } });
  });

  it('validates required values, lengths and list membership', () => {
    const { errors, changedKeys } = buildCustomFieldPatch(
      { subject: '   ', priority: 99, opType: null, estimatedHours: -1 },
      fields,
      { allowRestricted: true },
    );
    assert.deepEqual(changedKeys, []);
    assert.equal(errors.length, 4);
    const long = buildCustomFieldPatch({ subject: 'x'.repeat(256) }, fields);
    assert.match(long.errors[0] ?? '', /255/);
  });

  it('formats hours as an OpenProject duration', () => {
    assert.equal(hoursToIsoDuration(6), 'PT6H');
    assert.equal(hoursToIsoDuration(0.333), 'PT0.33H');
  });
  it('hides a password in the description and refuses to save over it', () => {
    const withSecret = describeEditableFields(
      { ...wp, description: { raw: 'Server 10.0.0.5\nUser : sa\nPassword : Sec#99' } } as OpWorkPackage,
      { ...schema, description: { type: 'Formattable', name: 'Description', writable: true } },
      DEFAULT_OPENPROJECT_MAPPING.customFields,
    );
    const desc = withSecret.find((f) => f.key === 'description');
    assert.equal(desc?.locked, true);
    assert.equal(desc?.writable, false);
    assert.ok(!String(desc?.value).includes('Sec#99'));
    assert.ok(String(desc?.value).includes('User : sa'));
    const res = buildCustomFieldPatch({ description: 'Password : ••••••' }, withSecret);
    assert.deepEqual(res.changedKeys, []);
    assert.match(res.errors[0] ?? '', /myProject เท่านั้น/);
    assert.equal(withSecret.find((f) => f.key === 'subject')?.locked, undefined);
  });
});
