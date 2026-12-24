import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mapDepartmentToTeam, normalizeDepartmentTrackOverrides } from '../../../shared/domain/op-team-staging';
import { mergeSettings } from '../../src/data/settings.repo';

const track = (department: string, unit: string | null, jobTitle: string | null) =>
  mapDepartmentToTeam(department, unit, jobTitle).track;

describe('track from the myProject department, unit and job title', () => {
  it('the unit "OP-Customers Service" is Support, whatever the job title says', () => {
    assert.equal(track('OP-Operations', 'OP-Customers Service', null), 'SUP');
    assert.equal(track('OP-Operations', 'OP-Customers Service', 'OP-CT04 Projects'), 'SUP');
    assert.equal(track('OP-Operations', 'OP-Customers Service', 'OP-Customer Service/Hotels'), 'SUP');
  });

  it('an RD unit is R&D even when the person sits in another department', () => {
    const map = mapDepartmentToTeam('OS-Outsourcing Services', 'RD-Development', 'RD-Application Developer');
    assert.deepEqual([map.track, map.isRd, map.teamId, map.trackSource], ['RD', true, 'os-outsourcing-services', 'auto']);
  });

  it('keeps the other units where they are', () => {
    assert.equal(track('OP-Operations', 'OP-Projects Management', 'OP-CT01 Projects'), 'Implement');
    assert.equal(track('OP-Operations', 'IT-Infrastructure Services', null), 'INFRA');
    assert.equal(track('SE-Systems', null, null), 'INFRA');
    assert.equal(track('CS-Care', null, null), 'SUP');
    assert.equal(track('RD-Research and Development', 'RD-Researching', 'RD-Quality Assurance'), 'QA');
  });

  it('respects admin departmentTrackOverrides over automatic heuristics', () => {
    const overrides = { 'CS-Care': 'IMP' as const, 'OP-Operations': 'RND' as const };
    const cs = mapDepartmentToTeam('CS-Care', null, null, overrides);
    assert.deepEqual([cs.track, cs.trackSource], ['IMP', 'override']);

    const op = mapDepartmentToTeam('OP-Operations', 'OP-Customers Service', null, overrides);
    assert.deepEqual([op.track, op.isRd, op.trackSource], ['RND', true, 'override']);

    const other = mapDepartmentToTeam('SE-Systems', null, null, overrides);
    assert.deepEqual([other.track, other.trackSource], ['INFRA', 'auto']);
  });

  it('normalizes and persists departmentTrackOverrides in mergeSettings', () => {
    const normalized = normalizeDepartmentTrackOverrides({
      ' CS-Care ': 'Implement',
      'RD-Team': 'rd',
      'Bad-Dept': 'UNKNOWN',
      '': 'QA',
    });
    assert.deepEqual(normalized, { 'CS-Care': 'IMP', 'RD-Team': 'RND' });

    const merged = mergeSettings({ departmentTrackOverrides: { 'CS-Care': 'IMP', 'QA-Team': 'QA' } });
    assert.deepEqual(merged.departmentTrackOverrides, { 'CS-Care': 'IMP', 'QA-Team': 'QA' });
  });
});
