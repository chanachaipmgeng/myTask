import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeMissingRequiredFields, extraFieldsPatch } from '../../src/integrations/openproject/op-create';
import { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import type { OpFormSchema } from '../../src/integrations/openproject/op-field-edit';

// Form of OP-73741 switched back to DEV-Bugs Fix (type 13): "Check At" is required and empty.
const checkAt = {
  type: 'CustomOption',
  name: 'Check At',
  required: true,
  writable: true,
  _embedded: {
    allowedValues: [
      { id: 268, value: 'UAT Only', _links: { self: { href: '/api/v3/custom_options/268' } } },
      { id: 269, value: 'PRD Only', _links: { self: { href: '/api/v3/custom_options/269' } } },
    ],
  },
};

const typeSchema: OpFormSchema = {
  subject: { type: 'String', name: 'Subject', writable: true, required: true },
  type: {
    type: 'Type',
    name: 'Type',
    writable: true,
    required: true,
    _embedded: {
      allowedValues: [
        { id: 13, name: 'DEV-Bugs Fix', _links: { self: { href: '/api/v3/types/13' } } },
        { id: 4, name: 'DEV-Enhancement', _links: { self: { href: '/api/v3/types/4' } } },
      ],
    },
  },
  customField197: checkAt,
  customField300: { type: 'String', name: 'Optional note', writable: true, required: false },
  customField301: { type: 'String', name: 'Read-only', writable: false, required: true },
};

const blank = { customField197: { message: "Check At can't be blank." } };

describe('required fields of a new type', () => {
  it('lists only required, writable custom fields that the form reports invalid', () => {
    const fields = describeMissingRequiredFields(typeSchema, {}, {
      ...blank,
      customField300: { message: 'x' },
      customField301: { message: 'x' },
      subject: { message: 'x' },
    });
    assert.deepEqual(
      fields.map((f) => [f.cfKey, f.name, f.kind]),
      [['customField197', 'Check At', 'option']],
    );
    assert.deepEqual(fields[0].options, [
      { id: 268, label: 'UAT Only' },
      { id: 269, label: 'PRD Only' },
    ]);
    assert.deepEqual(fields[0].defaultValue, []);
  });

  it('returns nothing when the form is valid', () => {
    assert.deepEqual(describeMissingRequiredFields(typeSchema, {}, {}), []);
  });

  it('turns values into option links and refuses unknown or empty fields', () => {
    const fields = describeMissingRequiredFields(typeSchema, {}, blank);
    const ok = extraFieldsPatch(fields, { customField197: [268] });
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(ok.links, { customField197: { href: '/api/v3/custom_options/268' } });

    assert.match(extraFieldsPatch(fields, {}).errors.join(), /Check At: กรุณาระบุ/);
    assert.match(extraFieldsPatch(fields, { customField197: [999] }).errors.join(), /ไม่อยู่ในรายการ/);
    assert.match(
      extraFieldsPatch(fields, { customField197: [268], customField12: 'x' }).errors.join(),
      /customField12: ไม่ใช่ฟิลด์บังคับ/,
    );
  });
});

/** Sync service with a fake myProject client: forms report Check At empty until it is sent. */
function makeService() {
  const forms: Record<string, unknown>[] = [];
  const patches: Record<string, unknown>[] = [];
  const client = {
    getWorkPackage: async () => ({
      id: 73741,
      lockVersion: 10,
      subject: 'x',
      _links: { type: { href: '/api/v3/types/4', title: 'DEV-Enhancement' } },
    }),
    getWorkPackageForm: async (_id: number, body: Record<string, unknown>) => {
      forms.push(body);
      const links = (body['_links'] ?? {}) as Record<string, { href?: string } | undefined>;
      const toBugFix = links['type']?.href === '/api/v3/types/13';
      const filled = !!links['customField197']?.href;
      return {
        schema: typeSchema,
        payload: {},
        validationErrors: toBugFix && !filled ? blank : {},
      };
    },
    patchWorkPackageRaw: async (_id: number, body: Record<string, unknown>) => {
      patches.push(body);
      return { id: 73741 };
    },
  };
  const service = Object.create(OpenProjectSyncService.prototype) as OpenProjectSyncService;
  Object.assign(service, {
    config: { openproject: { writeback: true } },
    db: { query: async () => [] },
    log: { warn: () => undefined, log: () => undefined },
    getClient: async () => client,
    remapWorkPackage: async () => undefined,
  });
  return { service, forms, patches };
}

describe('type change with required fields', () => {
  it('reports the empty required fields of the picked type', async () => {
    const { service, forms } = makeService();
    const res = await service.getTypeChangeRequirements(73741, 13);
    assert.equal(res.ok, true);
    assert.deepEqual(res.fields.map((f) => f.cfKey), ['customField197']);
    assert.deepEqual(forms[0], { lockVersion: 10, _links: { type: { href: '/api/v3/types/13' } } });
  });

  it('returns the required fields instead of saving when they are left empty', async () => {
    const { service, patches } = makeService();
    const res = await service.writebackCustomFields(73741, { opType: 13 }, { allowRestricted: true });
    assert.equal(res.ok, false);
    assert.deepEqual(res.requiredFields?.map((f) => f.cfKey), ['customField197']);
    assert.equal(patches.length, 0);
  });

  it('saves the type together with the filled required field', async () => {
    const { service, patches } = makeService();
    const res = await service.writebackCustomFields(
      73741,
      { opType: 13 },
      { allowRestricted: true, extraFields: { customField197: [268] } },
    );
    assert.deepEqual(res, { ok: true, changed: ['opType'], extraChanged: ['customField197'] });
    assert.deepEqual(patches[0], {
      lockVersion: 10,
      _links: {
        type: { href: '/api/v3/types/13' },
        customField197: { href: '/api/v3/custom_options/268' },
      },
    });
  });

  it('refuses required-field values without a type change', async () => {
    const { service, patches } = makeService();
    const res = await service.writebackCustomFields(
      73741,
      { subject: 'ใหม่' },
      { extraFields: { customField197: [268] } },
    );
    assert.equal(res.ok, false);
    assert.match(res.message ?? '', /เฉพาะตอนเปลี่ยนประเภท/);
    assert.equal(patches.length, 0);
  });

  it('refuses fields that the new type does not require', async () => {
    const { service, patches } = makeService();
    const res = await service.writebackCustomFields(
      73741,
      { opType: 13 },
      { allowRestricted: true, extraFields: { customField197: [268], customField300: 'x' } },
    );
    assert.equal(res.ok, false);
    assert.match((res.errors ?? []).join(), /customField300: ไม่ใช่ฟิลด์บังคับ/);
    assert.equal(patches.length, 0);
  });
});
