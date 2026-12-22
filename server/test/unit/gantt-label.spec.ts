import assert from 'node:assert/strict';
import { it } from 'node:test';
import { SEED_PEOPLE, SEED_TICKETS } from '../../../shared/seed';
import { workGanttTasks } from '../../../shared/domain/work-views';

it('decodes a ticket title on the Gantt only once', () => {
  const title = 'A &amp; B &lt;b&gt; &amp;lt;i&amp;gt;';
  const labels = JSON.stringify(workGanttTasks([{ ...SEED_TICKETS[0]!, title }], SEED_PEOPLE));
  assert.ok(labels.includes('A & B [b] &lt;i&gt;'), labels);
});
