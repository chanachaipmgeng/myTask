import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProjectOverview,
  buildProjectPatch,
  cleanOpHtml,
  projectEditFields,
} from '../../src/integrations/openproject/project-overview';

const schema = {
  name: { type: 'String', name: 'Name' },
  customField15: { type: 'String', name: 'Project Code' },
  customField183: { type: 'String', name: '----------------' },
  customField174: { type: 'String', name: 'Contact Phone 1' },
  customField175: { type: 'String', name: 'Contact E-Mail 1' },
  customField172: { type: 'String', name: 'Contact Name 1' },
  customField21: { type: 'Date', name: 'Project Start Date' },
  customField23: { type: 'Integer', name: 'Number of Employee' },
  customField14: { type: 'CustomOption', name: 'Sales Status' },
  customField171: { type: '[]CustomOption', name: 'Purchased Products' },
  customField181: { type: 'User', name: 'Sales Account Manager' },
  customField180: { type: 'Formattable', name: 'Notes :' },
  customField24: { type: 'String', name: 'City/District' },
};
const noteHtml = '<p>note <img src="/api/v3/attachments/1/content"> <a href="/projects/x">x</a></p>';
const project = {
  id: 221,
  identifier: 'hotel',
  name: 'Hotel Co.',
  active: true,
  public: true,
  customField15: 'AAAA2024',
  customField183: null,
  customField174: '081-000-0000',
  customField175: 'a@example.com',
  customField172: 'คุณเอ',
  customField21: '2026-01-05',
  customField23: 50,
  customField24: null,
  customField180: { raw: 'note', html: noteHtml },
  description: { raw: 'd', html: '<p>desc</p>' },
  statusExplanation: { raw: '', html: '' },
  _links: {
    status: { href: '/api/v3/project_statuses/at_risk', title: 'At risk' },
    parent: { href: '/api/v3/projects/7', title: 'Group' },
    customField14: { href: '/api/v3/custom_options/1', title: '01 Potential' },
    customField171: [
      { href: '/api/v3/custom_options/2', title: 'myHR Lite' },
      { href: '/api/v3/custom_options/3', title: 'Payroll' },
    ],
    customField181: { href: null, title: null },
  },
};

const build = (hideContacts: boolean) =>
  buildProjectOverview({
    project,
    schema,
    versions: [
      { id: 2, name: '10-PM-PHASE 1', status: 'open', startDate: '2026-01-01T00:00:00Z' },
      { id: 1, name: '00-SM-Deal', status: 'closed' },
    ],
    subprojects: [{ id: 9, name: 'Sub' }],
    memberCount: 24,
    baseUrl: 'https://op.example/',
    hideContacts,
  });

test('project overview: status, attributes in schema order without empties or dividers', () => {
  const o = build(false);
  assert.deepEqual(o.status, { id: 'at_risk', label: 'มีความเสี่ยง', tone: 'warning' });
  assert.equal(o.opUrl, 'https://op.example/projects/hotel');
  assert.deepEqual(
    o.attributes!.map((a) => [a.label, a.value]),
    [
      ['Project Code', 'AAAA2024'],
      ['Contact Phone 1', '081-000-0000'],
      ['Contact E-Mail 1', 'a@example.com'],
      ['Contact Name 1', 'คุณเอ'],
      ['Project Start Date', '2026-01-05'],
      ['Number of Employee', '50'],
      ['Sales Status', '01 Potential'],
      ['Purchased Products', 'myHR Lite, Payroll'],
      ['Notes :', 'note'],
    ],
  );
  assert.equal(o.statusExplanationHtml, null);
  assert.equal(o.descriptionHtml, '<p>desc</p>');
  assert.deepEqual(o.parent, { id: 7, name: 'Group' });
  assert.deepEqual(
    o.versions!.map((v) => [v.name, v.startDate]),
    [
      ['00-SM-Deal', null],
      ['10-PM-PHASE 1', '2026-01-01'],
    ],
  );
  assert.equal(o.memberCount, 24);
  assert.equal(o.contactsHidden, false);
});

test('project overview hides contact phone / e-mail for members', () => {
  const o = build(true);
  assert.equal(o.contactsHidden, true);
  assert.ok(!o.attributes!.some((a) => /Phone|E-Mail/.test(a.label)));
  assert.ok(o.attributes!.some((a) => a.label === 'Contact Name 1'));
});

test('cleanOpHtml drops images and makes myProject links absolute in a new tab', () => {
  const html = cleanOpHtml(noteHtml, 'https://op.example');
  assert.ok(html);
  assert.ok(!/<img/i.test(html!));
  assert.match(html!, /href="https:\/\/op\.example\/projects\/x"/);
  assert.match(html!, /target="_blank"/);
  assert.equal(cleanOpHtml('  ', 'https://op.example'), null);
});

const formSchema = {
  id: { type: 'Integer', name: 'ID', writable: false },
  name: { type: 'String', name: 'Name', required: true, writable: true },
  identifier: { type: 'String', name: 'Identifier', required: true, writable: true },
  status: {
    type: 'ProjectStatus',
    name: 'Project status',
    writable: true,
    _embedded: {
      allowedValues: [
        { id: 'on_track', name: 'On track', _links: { self: { href: '/api/v3/project_statuses/on_track' } } },
        { id: 'at_risk', name: 'At risk', _links: { self: { href: '/api/v3/project_statuses/at_risk' } } },
      ],
    },
  },
  description: { type: 'Formattable', name: 'Description', writable: true },
  customField15: { type: 'String', name: 'Project Code', required: true, writable: true },
  customField183: { type: 'String', name: '-------', writable: true },
  customField23: { type: 'Integer', name: 'Number of Employee', required: true, writable: true },
  customField21: { type: 'Date', name: 'Project Start Date', writable: true },
  customField171: {
    type: '[]CustomOption',
    name: 'Purchased Products',
    writable: true,
    _embedded: {
      allowedValues: [
        { id: 2, value: 'myHR Lite', _links: { self: { href: '/api/v3/custom_options/2' } } },
        { id: 3, value: 'Payroll', _links: { self: { href: '/api/v3/custom_options/3' } } },
      ],
    },
  },
  customField181: { type: 'User', name: 'Sales Account Manager', writable: true, _links: { allowedValues: { href: '/api/v3/principals?x' } } },
};
const formPayload = {
  name: 'Hotel Co.',
  customField15: 'AAAA2024',
  customField23: 50,
  customField21: null,
  description: { raw: 'desc' },
  _links: {
    status: { href: '/api/v3/project_statuses/on_track' },
    customField171: [{ href: '/api/v3/custom_options/2', title: 'myHR Lite' }],
    customField181: { href: null },
  },
};

test('projectEditFields: writable fields in schema order with current values, no identifier or dividers', () => {
  const fields = projectEditFields(formSchema, formPayload);
  assert.deepEqual(
    fields.map((f) => [f.key, f.kind, f.value]),
    [
      ['name', 'text', 'Hotel Co.'],
      ['status', 'option', '/api/v3/project_statuses/on_track'],
      ['description', 'markdown', 'desc'],
      ['customField15', 'text', 'AAAA2024'],
      ['customField23', 'int', 50],
      ['customField21', 'date', null],
      ['customField171', 'option', ['/api/v3/custom_options/2']],
      ['customField181', 'user', null],
    ],
  );
  const status = fields.find((f) => f.key === 'status')!;
  assert.deepEqual(status.options!.map((o) => o.label), ['ตามแผน', 'มีความเสี่ยง']);
  assert.equal(fields.find((f) => f.key === 'customField171')!.multiple, true);
  assert.equal(fields.find((f) => f.key === 'name')!.label, 'ชื่อโปรเจกต์');
});

test('buildProjectPatch: only changed fields, links for options, checks required and allowed values', () => {
  const fields = projectEditFields(formSchema, formPayload);
  const ok = buildProjectPatch(fields, {
    name: 'Hotel Co.',
    status: '/api/v3/project_statuses/at_risk',
    customField23: 60,
    customField21: '2026-02-01',
    customField171: ['/api/v3/custom_options/2', '/api/v3/custom_options/3'],
    description: 'new',
  });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.changed, ['status', 'description', 'customField23', 'customField21', 'customField171']);
  assert.deepEqual(ok.body, {
    customField23: 60,
    customField21: '2026-02-01',
    description: { raw: 'new' },
    _links: {
      status: { href: '/api/v3/project_statuses/at_risk' },
      customField171: [{ href: '/api/v3/custom_options/2' }, { href: '/api/v3/custom_options/3' }],
    },
  });

  const bad = buildProjectPatch(fields, {
    customField15: '',
    customField23: 1.5,
    status: '/api/v3/project_statuses/nope',
    identifier: 'x',
  });
  assert.equal(bad.errors.length, 4);
  assert.ok(bad.errors.includes('แก้ฟิลด์ identifier ไม่ได้'));
  assert.deepEqual(bad.changed, []);
});

test('project description: passwords are hidden in the HTML, attributes and edit form', () => {
  const html =
    '<p>Remote Connect Account &amp; Password</p><p>10.1.2.3</p><p>User : admin</p><p>Pass : S3cret!</p>' +
    '<p><strong>Password:</strong> Hidden#1</p><p>VPN Password:<br>vpn-pass</p>';
  const clean = cleanOpHtml(html, 'https://op.example') ?? '';
  for (const secret of ['S3cret!', 'Hidden#1', 'vpn-pass']) {
    assert.ok(!clean.includes(secret), `${secret} must not leave the API`);
  }
  assert.ok(clean.includes('User : admin'), 'user names and IPs stay readable');
  assert.ok(clean.includes('10.1.2.3'));
  assert.ok(clean.includes('<strong>Password:</strong>'), 'tags are kept');

  const fields = projectEditFields(
    { description: { type: 'Formattable', name: 'Description' }, name: { type: 'String', name: 'Name' } },
    { description: { raw: 'DB\nUser : sa\nPassword : P@ss\nnotes' }, name: 'Hotel' },
  );
  const desc = fields.find((f) => f.key === 'description');
  assert.equal(desc?.locked, true);
  assert.ok(!String(desc?.value).includes('P@ss'));
  assert.ok(String(desc?.value).includes('User : sa'));
  assert.equal(fields.find((f) => f.key === 'name')?.locked, undefined);

  // Leaving the masked value untouched is not a change; editing it is refused.
  assert.deepEqual(buildProjectPatch(fields, { description: desc?.value ?? null }).changed, []);
  const edited = buildProjectPatch(fields, { description: 'DB\nPassword : ••••••' });
  assert.deepEqual(edited.changed, []);
  assert.equal(edited.errors.length, 1);
  assert.ok(!('description' in edited.body));
});
