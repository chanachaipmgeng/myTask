import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_RUBRICS,
  DEFAULT_SIZING_EXAMPLES,
  type RubricDefinition,
  type SizingSizeKey,
  sizingExamplesFor,
} from '../../../shared/domain/rubrics';

const SIZES: SizingSizeKey[] = ['XS', 'S', 'M', 'L', 'XL'];
const TRACKS = ['IMP', 'RND', 'QA', 'UXBA', 'SUP', 'INFRA'];

function migrationText(): string {
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    const file = join(dir, 'migrations', '029_rubric_size_examples.sql');
    if (existsSync(file)) return readFileSync(file, 'utf8');
    dir = dirname(dir);
  }
  throw new Error('029_rubric_size_examples.sql not found');
}

function rubric(id: string, examples?: unknown): Pick<RubricDefinition, 'rubric_id' | 'params'> {
  return { rubric_id: id, params: examples === undefined ? {} : { examples } };
}

describe('P22-5 default size examples', () => {
  it('migration 029 writes exactly DEFAULT_SIZING_EXAMPLES, only where examples are empty', () => {
    const sql = migrationText();
    for (const size of SIZES) {
      const re = new RegExp(
        `jsonb_build_object\\('examples', '(.+?)'::jsonb\\)\\s*\\n\\s*WHERE rubric_id = 'RUB-SIZE-${size}'\\s*\\n\\s*AND COALESCE\\(jsonb_array_length`,
      );
      const match = sql.match(re);
      assert.ok(match, `no update for RUB-SIZE-${size}`);
      assert.deepEqual(JSON.parse(match[1].replace(/''/g, "'")), DEFAULT_SIZING_EXAMPLES[size]);
    }
  });

  it('every size has one general example and one per track', () => {
    for (const size of SIZES) {
      const list = DEFAULT_SIZING_EXAMPLES[size];
      assert.equal(list.filter((e) => !e.track).length, 1, size);
      assert.deepEqual(list.filter((e) => e.track).map((e) => e.track), TRACKS, size);
      assert.equal(DEFAULT_RUBRICS[`RUB-SIZE-${size}`].params['examples'], list);
    }
  });

  it('picks the track example, falling back to the general one', () => {
    const rubrics = Object.values(DEFAULT_RUBRICS);
    assert.deepEqual(sizingExamplesFor(rubrics, 'M', 'ALL'), [DEFAULT_SIZING_EXAMPLES.M[0]]);
    assert.deepEqual(
      sizingExamplesFor(rubrics, 'M', 'QA').map((e) => e.track),
      ['QA'],
    );
    assert.deepEqual(sizingExamplesFor(rubrics, 'L', 'Implement').map((e) => e.track), ['IMP']);
    assert.deepEqual(sizingExamplesFor(rubrics, 'L', 'RD').map((e) => e.track), ['RND']);
    assert.deepEqual(sizingExamplesFor(rubrics, 'S', 'OPS'), [DEFAULT_SIZING_EXAMPLES.S[0]]);
  });

  it('prefers a track-specific rubric, and reads what the team saved', () => {
    const rubrics = [
      rubric('RUB-SIZE-M', [{ title: 'กลาง' }, { title: 'QA กลาง', track: 'QA' }]),
      rubric('RUB-SIZE-QA-M', [{ title: 'QA เฉพาะ', track: 'QA' }]),
    ];
    assert.deepEqual(sizingExamplesFor(rubrics, 'M', 'QA').map((e) => e.title), ['QA เฉพาะ']);
    assert.deepEqual(sizingExamplesFor(rubrics, 'M', 'IMP').map((e) => e.title), ['กลาง']);
    assert.deepEqual(sizingExamplesFor(rubrics, 'M', 'ALL').map((e) => e.title), ['กลาง']);
  });

  it('returns nothing when no rubric has examples', () => {
    assert.deepEqual(sizingExamplesFor([rubric('RUB-SIZE-XS'), rubric('RUB-SIZE-S', 'bad')], 'XS', 'QA'), []);
    assert.deepEqual(sizingExamplesFor([], 'XL', 'ALL'), []);
  });
});
