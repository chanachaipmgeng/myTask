import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_OPENPROJECT_MAPPING, type OpWorkPackage } from '../../src/integrations/openproject/openproject.mapper';
import {
  buildCustomFieldPatch,
  describeEditableFields,
  type OpFormSchema,
} from '../../src/integrations/openproject/op-field-edit';

const schema: OpFormSchema = {
  subject: { type: 'String', name: 'Subject', writable: true, required: true },
  description: { type: 'Formattable', name: 'Description', writable: true, required: false },
};

function fieldsFor(raw: string | null) {
  const wp = {
    id: 73741,
    lockVersion: 3,
    subject: 'x',
    description: raw === null ? null : { format: 'markdown', raw, html: '' },
    _links: {},
  } as unknown as OpWorkPackage;
  return describeEditableFields(wp, schema, DEFAULT_OPENPROJECT_MAPPING.customFields);
}

describe('description (Formattable)', () => {
  it('lists description with its raw Markdown, line ends unified', () => {
    const f = fieldsFor('บรรทัด 1\r\n![](/api/v3/attachments/9/content)\r\n').find((x) => x.key === 'description');
    assert.equal(f?.kind, 'markdown');
    assert.equal(f?.group, 'core');
    assert.equal(f?.cfKey, 'description');
    assert.equal(f?.required, false);
    assert.equal(f?.restricted, undefined);
    assert.equal(f?.value, 'บรรทัด 1\n![](/api/v3/attachments/9/content)\n');
  });

  it('reads an empty or missing description as null', () => {
    assert.equal(fieldsFor('').find((x) => x.key === 'description')?.value, null);
    assert.equal(fieldsFor(null).find((x) => x.key === 'description')?.value, null);
  });

  it('sends { raw } and keeps the formatting, without restricted rights', () => {
    const text = '## ขั้นตอน\r\n- ข้อ 1\r\n  - ย่อย\r\n\r\n![](/api/v3/attachments/9/content)   \r\n';
    const { body, errors, changedKeys } = buildCustomFieldPatch({ description: text }, fieldsFor('เดิม'));
    assert.deepEqual(errors, []);
    assert.deepEqual(changedKeys, ['description']);
    assert.deepEqual(body, { description: { raw: '## ขั้นตอน\n- ข้อ 1\n  - ย่อย\n\n![](/api/v3/attachments/9/content)' } });
  });

  it('clears with an empty raw and refuses non-text or very long text', () => {
    assert.deepEqual(buildCustomFieldPatch({ description: '' }, fieldsFor('เดิม')).body, { description: { raw: '' } });
    assert.deepEqual(buildCustomFieldPatch({ description: '   \n ' }, fieldsFor('เดิม')).body, {
      description: { raw: '' },
    });
    assert.match(buildCustomFieldPatch({ description: 5 as never }, fieldsFor('เดิม')).errors.join(), /ต้องเป็นข้อความ/);
    assert.match(
      buildCustomFieldPatch({ description: 'ก'.repeat(50_001) }, fieldsFor('เดิม')).errors.join(),
      /ยาวเกิน 50,000/,
    );
  });

  it('is absent when the type has no description field', () => {
    const wp = { id: 1, lockVersion: 1, subject: 'x', _links: {} } as unknown as OpWorkPackage;
    const fields = describeEditableFields(wp, { subject: schema['subject'] }, DEFAULT_OPENPROJECT_MAPPING.customFields);
    assert.equal(fields.some((f) => f.key === 'description'), false);
  });
});
