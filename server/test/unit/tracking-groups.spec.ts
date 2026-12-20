import test from 'node:test';
import assert from 'node:assert/strict';
import { trackingGroupMatching, visibleTrackingGroups } from '../../../shared/domain/tracking-groups';

const rows = [
  { id: 'grp-fe', name: 'RD-FrontEnd', personIds: ['b', 'a', 'a'] },
  { id: 'grp-be', name: 'RD-BackEnd', personIds: ['c', 'x'] },
  { id: 'grp-ops', name: 'OP-CT02 Projects', personIds: ['y'] },
];

test('tracking groups only narrow the people the viewer already sees', () => {
  const seen = visibleTrackingGroups(rows, new Set(['a', 'b', 'c']));
  assert.deepEqual(
    seen.map((g) => [g.name, g.personIds]),
    [
      ['RD-BackEnd', ['c']],
      ['RD-FrontEnd', ['a', 'b']],
    ],
    'members outside the scope are dropped, a group left empty is hidden, duplicates removed',
  );
  assert.equal(visibleTrackingGroups(rows, null).length, 3, 'admin sees every group');
});

test('a selection that equals a group shows the group name', () => {
  const groups = visibleTrackingGroups(rows, null);
  assert.equal(trackingGroupMatching(groups, ['b', 'a'])?.name, 'RD-FrontEnd');
  assert.equal(trackingGroupMatching(groups, ['a']), null);
  assert.equal(trackingGroupMatching(groups, []), null);
});
