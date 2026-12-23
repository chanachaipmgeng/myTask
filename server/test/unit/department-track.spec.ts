import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mapDepartmentToTeam } from '../../../shared/domain/op-team-staging';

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
    assert.deepEqual([map.track, map.isRd, map.teamId], ['RD', true, 'os-outsourcing-services']);
  });

  it('keeps the other units where they are', () => {
    assert.equal(track('OP-Operations', 'OP-Projects Management', 'OP-CT01 Projects'), 'Implement');
    assert.equal(track('OP-Operations', 'IT-Infrastructure Services', null), 'INFRA');
    assert.equal(track('SE-Systems', null, null), 'INFRA');
    assert.equal(track('CS-Care', null, null), 'SUP');
    assert.equal(track('RD-Research and Development', 'RD-Researching', 'RD-Quality Assurance'), 'QA');
  });
});
