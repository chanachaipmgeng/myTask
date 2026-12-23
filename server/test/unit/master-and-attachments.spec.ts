import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  inferDefaultTrackFromOpTypeName,
  inferTeamIdFromOpGroupName,
} from '../../../shared/domain/master-registry';
import { resolveAttachmentDeliveryPolicy } from '../../src/common/security';
import { extractInlineAttachmentIds } from '../../src/integrations/openproject/rich-text';

describe('Master Registry team/track inference & inline attachment parser', () => {
  const knownTeams = [
    'ac-finance-and-accounting',
    'bd-business-development',
    'ex-executive',
    'hr-human-resource',
    'it-information-technology',
    'op-operations',
    'os-outsourcing-services',
    'rd-research-and-development',
  ];

  it('infers canonical teamId from OpenProject group prefixes when known', () => {
    assert.equal(inferTeamIdFromOpGroupName('RD-BackEnd', knownTeams), 'rd-research-and-development');
    assert.equal(inferTeamIdFromOpGroupName('RD-Quality Assurance (Tester)', knownTeams), 'rd-research-and-development');
    assert.equal(inferTeamIdFromOpGroupName('OP-CT01 Projects', knownTeams), 'op-operations');
    assert.equal(inferTeamIdFromOpGroupName('EOS-Employees Outsourcing', knownTeams), 'op-operations');
    assert.equal(inferTeamIdFromOpGroupName('AS-Answer Service', knownTeams), 'op-operations');
    assert.equal(inferTeamIdFromOpGroupName('BD-Product-myFace', knownTeams), 'bd-business-development');
    assert.equal(inferTeamIdFromOpGroupName('AC-Accounting', knownTeams), 'ac-finance-and-accounting');
    assert.equal(inferTeamIdFromOpGroupName('HR-Human Resource Management', knownTeams), 'hr-human-resource');
    assert.equal(inferTeamIdFromOpGroupName('EX-Management', knownTeams), 'ex-executive');
    assert.equal(inferTeamIdFromOpGroupName('SA-System Admin (High Privileges)', knownTeams), 'it-information-technology');
    assert.equal(inferTeamIdFromOpGroupName('OS-Vendor', knownTeams), 'os-outsourcing-services');

    // Unknown or missing target team returns null
    assert.equal(inferTeamIdFromOpGroupName('G-cus_test', knownTeams), null);
    assert.equal(inferTeamIdFromOpGroupName('RD-BackEnd', ['op-operations']), null);
    assert.equal(inferTeamIdFromOpGroupName('', knownTeams), null);
  });

  it('infers default Track from OpenProject Type names', () => {
    assert.equal(inferDefaultTrackFromOpTypeName('RD-Wish List'), 'RND');
    assert.equal(inferDefaultTrackFromOpTypeName('QA-Regression'), 'QA');
    assert.equal(inferDefaultTrackFromOpTypeName('UX-Design'), 'UXBA');
    assert.equal(inferDefaultTrackFromOpTypeName('BA-Requirement'), 'UXBA');
    assert.equal(inferDefaultTrackFromOpTypeName('SE-Incident'), 'INFRA');
    assert.equal(inferDefaultTrackFromOpTypeName('SE-Request'), 'INFRA');
    assert.equal(inferDefaultTrackFromOpTypeName('CS-Service Request'), 'SUP');
    assert.equal(inferDefaultTrackFromOpTypeName('Request by Customer'), 'SUP');
    assert.equal(inferDefaultTrackFromOpTypeName('DEV-Bugs Fix'), 'IMP');
    assert.equal(inferDefaultTrackFromOpTypeName('DEV-Feature'), 'IMP');
    assert.equal(inferDefaultTrackFromOpTypeName('PM-Implement'), 'IMP');
    assert.equal(inferDefaultTrackFromOpTypeName('INTERNAL RQ'), null);
    assert.equal(inferDefaultTrackFromOpTypeName(''), null);
  });

  it('extracts unique inline attachment IDs from HTML and Markdown bodies', () => {
    const htmlSample = {
      html: '<p>See: <img src="/api/v3/attachments/101/content" /><img src="/api/v3/attachments/202/content" /><img src="/api/v3/attachments/101/content" /></p>',
      raw: '![](https://myproject.example.com/api/v3/attachments/303/content)',
    };
    assert.deepEqual(extractInlineAttachmentIds(htmlSample), [101, 202, 303]);

    const mdOnly = 'Check ![shot](/attachments/456/content) and ![other](/api/v3/attachments/789/content)';
    assert.deepEqual(extractInlineAttachmentIds(mdOnly), [456, 789]);

    // A linked file is not a picture: it has no「[รูปภาพ]」in the text and cannot be shown as one.
    const withFile = {
      html: '<p><a class="op-uc-link" href="/api/v3/attachments/7/content">spec.pdf</a> <a href="/api/v3/attachments/8/content"><img src="/api/v3/attachments/8/content"></a></p>',
      raw: '[spec.pdf](/api/v3/attachments/7/content) ![](/api/v3/attachments/8/content)',
    };
    assert.deepEqual(extractInlineAttachmentIds(withFile), [8]);

    assert.deepEqual(extractInlineAttachmentIds(null), []);
    assert.deepEqual(extractInlineAttachmentIds('no attachments here'), []);
  });

  it('sets SAMEORIGIN framing headers for inline PDF/image preview and denies active/forced downloads', () => {
    const pdfInline = resolveAttachmentDeliveryPolicy('application/pdf; charset=utf-8');
    assert.equal(pdfInline.forceDownload, false);
    assert.equal(pdfInline.contentType, 'application/pdf');
    assert.equal(pdfInline.xFrameOptions, 'SAMEORIGIN');
    assert.equal(pdfInline.contentSecurityPolicy, "frame-ancestors 'self'");

    const pngDownload = resolveAttachmentDeliveryPolicy('image/png', '1');
    assert.equal(pngDownload.forceDownload, true);
    assert.equal(pngDownload.xFrameOptions, 'DENY');
    assert.equal(pngDownload.contentSecurityPolicy, null);

    const htmlDangerous = resolveAttachmentDeliveryPolicy('text/html');
    assert.equal(htmlDangerous.forceDownload, true);
    assert.equal(htmlDangerous.contentType, 'application/octet-stream');
    assert.equal(htmlDangerous.xFrameOptions, 'DENY');

    const svgDangerous = resolveAttachmentDeliveryPolicy('image/svg+xml');
    assert.equal(svgDangerous.forceDownload, true);
    assert.equal(svgDangerous.contentType, 'application/octet-stream');
  });
});
