import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_OPENPROJECT_MAPPING,
  mapWorkPackage,
  sizeFromEstimate,
  type MapContext,
  type OpWorkPackage,
} from '../../src/integrations/openproject/openproject.mapper';
import { DEFAULT_RUBRICS, type RubricDefinition } from '../../../shared/domain/rubrics';
import {
  parseSizingRubricId,
  shouldOfferSuggestedSize,
  sizingBaseMd,
  suggestSizeFromRubrics,
} from '../../../shared/domain/size-suggest';
import { SIZE_STANDARD_MD } from '../../../shared/domain/scoring';

type R = Pick<RubricDefinition, 'rubric_id' | 'params' | 'is_active' | 'category'>;

function sizing(id: string, params: Record<string, unknown>, extra: Partial<R> = {}): R {
  return { rubric_id: id, params, is_active: true, category: 'SIZING', ...extra };
}

describe('P22-1 parseSizingRubricId', () => {
  it('reads general and track-specific ids', () => {
    assert.deepEqual(parseSizingRubricId('RUB-SIZE-M'), { size: 'M', track: '' });
    assert.deepEqual(parseSizingRubricId('RUB-SIZE-QA-XL'), { size: 'XL', track: 'QA' });
    assert.deepEqual(parseSizingRubricId('RUB-SIZE-RD-S'), { size: 'S', track: 'RND' });
    assert.equal(parseSizingRubricId('RUB-TICK-STD'), null);
  });
});

describe('P22-1 suggestSizeFromRubrics', () => {
  const rubrics: R[] = [
    sizing('RUB-SIZE-XS', { keywords: ['แก้คำผิด', 'typo'] }),
    sizing('RUB-SIZE-M', { keywords: ['หน้าจอใหม่'], examples: [{ title: 'ทำรายงานสรุปการลา' }] }),
    sizing('RUB-SIZE-L', { keywords: ['เชื่อม ERP'] }),
    sizing('RUB-SIZE-QA-L', { keywords: ['regression'] }),
    sizing('RUB-SIZE-S', { examples: [{ title: 'Regression test login', track: 'QA' }] }),
  ];

  it('matches a keyword case-insensitively', () => {
    const s = suggestSizeFromRubrics('Fix TYPO on payslip', 'RND', rubrics);
    assert.deepEqual(s, { size: 'XS', via: 'keyword', matched: 'typo', rubricId: 'RUB-SIZE-XS' });
  });

  it('returns null when nothing matches (never guesses)', () => {
    assert.equal(suggestSizeFromRubrics('Something unrelated', 'RND', rubrics), null);
    assert.equal(suggestSizeFromRubrics('', 'RND', rubrics), null);
  });

  it('an exact example title beats any keyword', () => {
    const s = suggestSizeFromRubrics('  Regression test LOGIN ', 'QA', rubrics);
    assert.equal(s?.size, 'S');
    assert.equal(s?.via, 'example');
  });

  it('ignores rubrics and examples of another track', () => {
    // RUB-SIZE-QA-L and the QA example only apply to QA tickets
    assert.equal(suggestSizeFromRubrics('Regression test login', 'RND', rubrics), null);
    assert.equal(suggestSizeFromRubrics('run regression', 'QA', rubrics)?.size, 'L');
  });

  it('prefers the longest match', () => {
    const s = suggestSizeFromRubrics('แก้คำผิด และเชื่อม ERP ใหม่', 'IMP', rubrics);
    assert.equal(s?.size, 'L');
  });

  it('a title containing a long example counts as a match', () => {
    const s = suggestSizeFromRubrics('[HR] ทำรายงานสรุปการลา รายเดือน', 'IMP', rubrics);
    assert.equal(s?.size, 'M');
    assert.equal(s?.matched, 'ทำรายงานสรุปการลา');
  });

  it('skips inactive and non-SIZING rubrics', () => {
    const off = [sizing('RUB-SIZE-XL', { keywords: ['migrate'] }, { is_active: false })];
    assert.equal(suggestSizeFromRubrics('migrate db', 'INFRA', off), null);
  });

  it('default rubrics alone do not suggest anything for ordinary titles', () => {
    assert.equal(suggestSizeFromRubrics('Fix login', 'RND', Object.values(DEFAULT_RUBRICS)), null);
  });
});

describe('P22-1 estimate bands use rubric base_md', () => {
  it('default rubrics give the same bands as SIZE_STANDARD_MD', () => {
    assert.deepEqual(sizingBaseMd(Object.values(DEFAULT_RUBRICS), SIZE_STANDARD_MD), SIZE_STANDARD_MD);
  });

  it('an edited base_md moves the band', () => {
    const rubrics = [sizing('RUB-SIZE-M', { base_md: 1.5 })];
    assert.equal(sizeFromEstimate(1.25), 'L');
    assert.equal(sizeFromEstimate(1.25, rubrics), 'M');
  });
});

describe('P22-1 mapWorkPackage size source', () => {
  const ctx = (extra: Partial<MapContext> = {}): MapContext => ({
    mapping: DEFAULT_OPENPROJECT_MAPPING,
    hoursPerMd: 6,
    personByOpUser: new Map([[10, 'itsara']]),
    personTrackById: new Map([['itsara', 'RND']]),
    spentHours: new Map(),
    today: '2026-12-08',
    sizingRubrics: [sizing('RUB-SIZE-L', { keywords: ['เชื่อม erp'] })],
    ...extra,
  });
  const wp = (extra: Partial<OpWorkPackage> = {}): OpWorkPackage => ({
    id: 200,
    subject: 'เชื่อม ERP ลูกค้า',
    estimatedTime: 'PT6H',
    updatedAt: '2026-12-08T03:00:00Z',
    _links: {
      status: { href: '/api/v3/statuses/1', title: 'New' },
      type: { href: '/api/v3/types/1', title: 'Task' },
      project: { href: '/api/v3/projects/demo', title: 'Demo' },
      assignee: { href: '/api/v3/users/10', title: 'Itsara' },
    },
    ...extra,
  });

  it('estimate-based size keeps the suggestion separate', () => {
    const t = mapWorkPackage(wp(), ctx());
    assert.equal(t.size, 'M');
    assert.equal(t.sizeSource, 'estimate');
    assert.equal(t.suggestedSize, 'L');
    assert.equal(t.suggestedSizeVia, 'keyword');
    assert.equal(shouldOfferSuggestedSize(t), true);
  });

  it('no estimate → "none" (score still uses XS) and still suggests', () => {
    const t = mapWorkPackage(wp({ estimatedTime: null }), ctx());
    assert.equal(t.size, 'XS');
    assert.equal(t.sizeSource, 'none');
    assert.equal(t.suggestedSize, 'L');
  });

  it('a size the lead confirmed survives the next sync', () => {
    const first = mapWorkPackage(wp({ estimatedTime: null }), ctx());
    const confirmed = { ...first, size: 'L' as const, sizeSource: 'lead' as const };
    const again = mapWorkPackage(wp({ estimatedTime: 'PT3H' }), ctx({ existing: confirmed }));
    assert.equal(again.size, 'L');
    assert.equal(again.sizeSource, 'lead');
    assert.equal(shouldOfferSuggestedSize(again), false);
  });

  it('the myProject size field wins over a lead-confirmed size', () => {
    const mapping = {
      ...DEFAULT_OPENPROJECT_MAPPING,
      customFields: { ...DEFAULT_OPENPROJECT_MAPPING.customFields, size: 'customField99' },
    };
    const existing = { ...mapWorkPackage(wp(), ctx()), size: 'L' as const, sizeSource: 'lead' as const };
    const t = mapWorkPackage(wp({ customField99: 'S' }), ctx({ mapping, existing }));
    assert.equal(t.size, 'S');
    assert.equal(t.sizeSource, 'cf');
  });

  it('without sizing rubrics no suggestion is stored', () => {
    const t = mapWorkPackage(wp(), ctx({ sizingRubrics: undefined }));
    assert.equal(t.suggestedSize, null);
    assert.equal(t.suggestedSizeVia, undefined);
  });

  it('a suggestion that disappears is cleared on resync', () => {
    const first = mapWorkPackage(wp(), ctx());
    const t = mapWorkPackage(wp({ subject: 'งานอื่น' }), ctx({ existing: first }));
    assert.equal(t.suggestedSize, null);
    assert.equal(t.suggestedSizeVia, undefined);
    assert.equal(t.suggestedSizeMatch, undefined);
  });
});
