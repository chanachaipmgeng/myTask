import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProjectOverview, cleanOpHtml } from '../../src/integrations/openproject/project-overview';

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
