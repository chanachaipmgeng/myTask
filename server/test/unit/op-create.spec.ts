import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { autoCreateSlaDates, mergeAutoDates, opCreateFieldKind } from '../../../shared/domain/op-create';
import { DEFAULT_AUTO_SLA_CONFIG } from '../../../shared/domain/policy-sla';
import { DEFAULT_OPENPROJECT_MAPPING } from '../../src/integrations/openproject/openproject.mapper';
import {
  buildCreateBody,
  createFormValidationMessages,
  describeCreateForm,
  hoursToOpDuration,
} from '../../src/integrations/openproject/op-create';
import type { OpFormSchema } from '../../src/integrations/openproject/op-field-edit';

const cf = DEFAULT_OPENPROJECT_MAPPING.customFields;

/** Shape of the live DEV-Bugs Fix create form (project 89). */
const schema: OpFormSchema = {
  subject: { type: 'String', name: 'Subject', required: true, writable: true },
  type: {
    type: 'Type',
    name: 'Type',
    required: true,
    writable: true,
    _embedded: { allowedValues: [{ id: 6, name: 'CS-Service Request' }, { id: 13, name: 'DEV-Bugs Fix' }] },
  },
  priority: {
    type: 'Priority',
    name: 'Priority',
    required: true,
    writable: true,
    _embedded: { allowedValues: [{ id: 7, name: 'Low' }, { id: 8, name: 'Normal' }, { id: 9, name: 'High' }] },
  },
  startDate: { type: 'Date', name: 'Start date', writable: true },
  dueDate: { type: 'Date', name: 'Finish date', writable: true },
  estimatedTime: { type: 'Duration', name: 'Estimated time', writable: true },
  customField29: { type: 'Boolean', name: 'Chargeable Service', required: true, writable: true },
  customField31: {
    type: 'CustomOption',
    name: 'Service Channel',
    required: true,
    writable: true,
    _embedded: { allowedValues: [{ id: 50, value: 'Chat/Message' }, { id: 51, value: 'Phone' }] },
  },
  customField197: {
    type: '[]CustomOption',
    name: 'Check At',
    required: true,
    writable: true,
    _embedded: { allowedValues: [{ id: 70, value: 'UAT Only' }, { id: 71, value: 'PRD Only' }] },
  },
  customField42: { type: 'User', name: 'Programmer', required: false, writable: true },
  customField43: { type: 'Date', name: 'Receipt Date', required: false, writable: true },
  customField163: { type: 'Date', name: 'Alert Date', required: true, writable: true },
  customField88: { type: 'User', name: 'Reviewer', required: true, writable: true },
  customField90: { type: 'String', name: 'Read only', required: true, writable: false },
};

const payload = {
  customField29: false,
  _links: {
    priority: { href: '/api/v3/priorities/8' },
    customField31: { href: null },
  },
};

const info = describeCreateForm(schema, payload, cf);

describe('describeCreateForm', () => {
  it('lists types, priorities and the default priority', () => {
    assert.deepEqual(info.types.map((t) => t.id), [6, 13]);
    assert.deepEqual(info.priorities.map((p) => p.name), ['Low', 'Normal', 'High']);
    assert.equal(info.defaultPriorityId, 8);
  });

  it('flags which core inputs the type has', () => {
    assert.equal(info.supports.programmer, true);
    assert.equal(info.supports.receiptDate, true);
    assert.equal(info.supports.alertDate, true);
    assert.equal(info.supports.policyDate, false);
    assert.equal(info.supports.estimatedTime, true);
  });

  it('returns only required, writable, editable custom fields not covered by the core form', () => {
    assert.deepEqual(
      info.extraFields.map((f) => [f.cfKey, f.kind]),
      [
        ['customField29', 'bool'],
        ['customField31', 'option'],
        ['customField197', 'options'],
      ],
    );
    assert.equal(info.extraFields[0].defaultValue, false);
    assert.deepEqual(info.extraFields[1].defaultValue, []);
    assert.deepEqual(info.extraFields[1].options?.map((o) => o.label), ['Chat/Message', 'Phone']);
  });
});

describe('buildCreateBody', () => {
  const ctx = { info, customFields: cf, assigneeOpId: 501, programmerOpId: 777, hoursPerMd: 6 };

  it('builds core, SLA and required custom fields', () => {
    const { body, errors } = buildCreateBody(
      {
        projectId: 89,
        typeId: 13,
        subject: '  Fix payroll export  ',
        description: 'ขั้นตอนทำซ้ำ',
        priorityId: 9,
        estimateMd: 1.5,
        startDate: '2026-12-08',
        dueDate: '2026-12-10',
        receiptDate: '2026-12-08',
        alertDate: '2026-12-09',
        policyDate: '2026-12-10',
        extraFields: { customField29: true, customField31: [51], customField197: [70, 71] },
      },
      ctx,
    );
    assert.deepEqual(errors, []);
    assert.equal(body['subject'], 'Fix payroll export');
    assert.deepEqual(body['description'], { raw: 'ขั้นตอนทำซ้ำ' });
    assert.equal(body['estimatedTime'], 'PT9H');
    assert.equal(body['startDate'], '2026-12-08');
    assert.equal(body['customField43'], '2026-12-08');
    assert.equal(body['customField163'], '2026-12-09');
    assert.equal(body['customField185'], undefined, 'policy CF is not on this type');
    assert.equal(body['customField29'], true);
    const links = body['_links'] as Record<string, unknown>;
    assert.deepEqual(links['type'], { href: '/api/v3/types/13' });
    assert.deepEqual(links['priority'], { href: '/api/v3/priorities/9' });
    assert.deepEqual(links['assignee'], { href: '/api/v3/users/501' });
    assert.deepEqual(links['customField42'], { href: '/api/v3/users/777' });
    assert.deepEqual(links['customField31'], { href: '/api/v3/custom_options/51' });
    assert.deepEqual(links['customField197'], [
      { href: '/api/v3/custom_options/70' },
      { href: '/api/v3/custom_options/71' },
    ]);
  });

  it('reports missing and invalid values', () => {
    const { errors } = buildCreateBody(
      {
        projectId: 89,
        typeId: 99,
        subject: ' ',
        priorityId: 1,
        startDate: '2026-12-10',
        dueDate: '2026-12-01',
        receiptDate: '08/12/2026',
        extraFields: { customField31: [999], customField5: 'x' },
      },
      ctx,
    );
    const text = errors.join('\n');
    assert.match(text, /หัวข้อใบงาน: กรุณาระบุ/);
    assert.match(text, /ประเภทงาน/);
    assert.match(text, /ความสำคัญ/);
    assert.match(text, /วันครบกำหนดต้องไม่ก่อนวันเริ่ม/);
    assert.match(text, /Receipt Date: ต้องเป็นวันที่/);
    assert.match(text, /customField5: ไม่ใช่ฟิลด์บังคับ/);
    assert.match(text, /Service Channel: มีตัวเลือกที่ไม่อยู่ในรายการ/);
    assert.match(text, /Check At: กรุณาระบุ/);
  });

  it('rejects several options on a single-option field', () => {
    const { errors } = buildCreateBody(
      { projectId: 89, typeId: 13, subject: 'x', extraFields: { customField31: [50, 51], customField197: [70] } },
      ctx,
    );
    assert.deepEqual(errors, ['Service Channel: เลือกได้ค่าเดียว']);
  });
});

describe('op-create helpers', () => {
  it('converts hours to an OpenProject duration', () => {
    assert.equal(hoursToOpDuration(6), 'PT6H');
    assert.equal(hoursToOpDuration(2.5), 'PT2H30M');
    assert.equal(hoursToOpDuration(0.25), 'PT15M');
  });

  it('maps schema types to input kinds', () => {
    assert.equal(opCreateFieldKind('Formattable'), 'text');
    assert.equal(opCreateFieldKind('[]CustomOption'), 'options');
    assert.equal(opCreateFieldKind('User'), null);
  });

  it('labels form validation errors with field names', () => {
    assert.deepEqual(
      createFormValidationMessages({ customField31: { message: "Service Channel can't be blank." } }, schema),
      ["Service Channel: Service Channel can't be blank."],
    );
  });

  it('fills SLA dates for a new ticket from the start date', () => {
    const sla = autoCreateSlaDates(
      { ticketType: 'Bug-Fix', opType: 'DEV-Bugs Fix', autoSla: DEFAULT_AUTO_SLA_CONFIG },
      { priority: 'Normal', startDate: '2026-12-07', today: '2026-12-08' },
    );
    assert.equal(sla.receiptDate, '2026-12-07');
    assert.ok(sla.policyDate && sla.policyDate >= '2026-12-07');
    assert.ok(sla.alertDate && sla.alertDate <= sla.policyDate!);
  });

  it('recalculates the dates it filled itself, and keeps the ones a person typed', () => {
    const filled = { startDate: '2026-12-23', dueDate: '2026-12-28', policyDate: '2026-12-28', alertDate: '' };
    const typed = { ...filled, dueDate: '2026-12-25' };
    const next = { startDate: '2026-12-23', dueDate: '2026-12-24', policyDate: '2026-12-24', alertDate: null };
    assert.deepEqual(mergeAutoDates(typed, filled, next), {
      startDate: '2026-12-23',
      dueDate: '2026-12-25',
      policyDate: '2026-12-24',
      alertDate: '',
    });
    assert.equal(mergeAutoDates({ dueDate: '' }, {}, { dueDate: '2026-12-24' }).dueDate, '2026-12-24');
  });

  it('uses the working days set for the priority, else those of the ticket type', () => {
    const rule = { priority: 'Immediate', opType: '*', policyWorkingDays: 1, alertLeadWorkingDays: 0 };
    const autoSla = { ...DEFAULT_AUTO_SLA_CONFIG, priorityTypeRules: [rule] };
    const at = (ticketType: 'Bug-Fix' | 'Feature', priority: string) =>
      autoCreateSlaDates({ ticketType, opType: 'DEV', autoSla }, { priority, startDate: '2026-12-07', today: '2026-12-07' })
        .policyDate;
    assert.equal(at('Bug-Fix', 'Immediate'), '2026-12-08');
    assert.equal(at('Bug-Fix', 'Normal'), '2026-12-10');
    assert.equal(at('Feature', 'Normal'), '2026-12-14');
  });
});
