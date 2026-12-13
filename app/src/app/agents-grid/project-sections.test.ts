import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SLEEP_AFTER_MS, UNSORTED_SECTION, buildProjectSections, isAsleep, parseFoldChoices, sectionFolded, withFoldChoice, workspaceOfProjects,
  type SectionWorkspace,
} from './project-sections';

const NOW = Date.UTC(2026, 11, 2, 12);
const DAY = 24 * 60 * 60 * 1000;

const ws = (slug: string, projects: string[], name = slug.toUpperCase()): SectionWorkspace => ({ slug, name, color: null, lead_agent: null, projects });
const g = (slug: string, daysAgo: number | null, workspace: string | null = null) => ({
  project: { slug, workspace },
  at: daysAgo === null ? 0 : NOW - daysAgo * DAY,
});
const slugs = (list: { project: { slug: string } }[]) => list.map((x) => x.project.slug);

test('a project sleeps past thirty days without activity, or when it never had any', () => {
  assert.equal(isAsleep(NOW - DAY, NOW), false);
  assert.equal(isAsleep(NOW - SLEEP_AFTER_MS, NOW), false, 'thirty days exactly is still awake');
  assert.equal(isAsleep(NOW - SLEEP_AFTER_MS - 1, NOW), true);
  assert.equal(isAsleep(0, NOW), true);
});

test('the workspace\'s own list decides; a tag naming a workspace fills the gaps, case aside', () => {
  const of = workspaceOfProjects([ws('studio', ['Shop']), ws('lab', [], 'Lab')], [
    { slug: 'shop', workspace: 'Lab' },
    { slug: 'notes', workspace: 'Lab' },
    { slug: 'loose', workspace: 'Gone' },
  ]);
  assert.equal(of.get('shop'), 'studio');
  assert.equal(of.get('notes'), 'lab');
  assert.equal(of.has('loose'), false);
});

test('sections follow the workspaces\' order, the unsorted projects last, sleeping projects folded', () => {
  const groups = [g('shop', 1), g('old-shop', 90), g('loose', 2), g('art', 3), g('never', null)];
  const { sections, resting, unsorted } = buildProjectSections(groups, [ws('studio', ['shop', 'old-shop']), ws('lab', ['art', 'never'])], { now: NOW, searching: false });
  assert.deepEqual(sections.map((s) => s.key), ['studio', 'lab']);
  assert.deepEqual(slugs(sections[0]!.awake), ['shop']);
  assert.deepEqual(slugs(sections[0]!.sleeping), ['old-shop']);
  assert.deepEqual(slugs(sections[1]!.sleeping), ['never']);
  assert.equal(unsorted?.key, UNSORTED_SECTION);
  assert.equal(unsorted?.workspace, null);
  assert.deepEqual(resting, []);
});

test('a workspace whose projects all sleep rests; an empty one stays, ready for a drop; no unsorted section when nothing is loose', () => {
  const { sections, resting } = buildProjectSections(
    [g('shop', 1), g('archive', 120), g('dusty', null)],
    [ws('studio', ['shop']), ws('attic', ['archive', 'dusty']), ws('fresh', [])],
    { now: NOW, searching: false },
  );
  assert.deepEqual(sections.map((s) => s.key), ['studio', 'fresh']);
  assert.deepEqual(resting.map((s) => s.key), ['attic']);
  assert.deepEqual(slugs(resting[0]!.sleeping), ['archive', 'dusty']);
});

test('while searching nothing is folded, nothing rests, and a section without a match is left out', () => {
  const { sections, resting } = buildProjectSections(
    [g('archive', 120)],
    [ws('studio', ['shop']), ws('attic', ['archive']), ws('fresh', [])],
    { now: NOW, searching: true },
  );
  assert.deepEqual(sections.map((s) => s.key), ['attic']);
  assert.deepEqual(slugs(sections[0]!.awake), ['archive']);
  assert.deepEqual(sections[0]!.sleeping, []);
  assert.deepEqual(resting, []);
});

test('a resting workspace is folded by default, any other unfolded', () => {
  assert.equal(sectionFolded({ key: 'attic', resting: true, searching: false, alone: false, choices: {} }), true);
  assert.equal(sectionFolded({ key: 'studio', resting: false, searching: false, alone: false, choices: {} }), false);
});

test('a choice made by hand wins over the default, both ways, and stays per workspace', () => {
  let choices = withFoldChoice({}, 'attic', false);
  choices = withFoldChoice(choices, 'studio', true);
  assert.equal(sectionFolded({ key: 'attic', resting: true, searching: false, alone: false, choices }), false);
  assert.equal(sectionFolded({ key: 'studio', resting: false, searching: false, alone: false, choices }), true);
  assert.equal(sectionFolded({ key: 'lab', resting: true, searching: false, alone: false, choices }), true, 'another workspace keeps its default');
  const restored = parseFoldChoices(JSON.stringify(choices));
  assert.deepEqual(restored, { attic: false, studio: true });
});

test('a search unfolds every section it shows, and a section shown alone is unfolded, choices kept', () => {
  const choices = withFoldChoice({}, 'studio', true);
  assert.equal(sectionFolded({ key: 'studio', resting: false, searching: true, alone: false, choices }), false);
  assert.equal(sectionFolded({ key: 'attic', resting: true, searching: true, alone: false, choices }), false);
  assert.equal(sectionFolded({ key: 'attic', resting: true, searching: false, alone: true, choices }), false);
  assert.equal(sectionFolded({ key: 'studio', resting: false, searching: false, alone: false, choices }), true, 'the choice survives the search');
});

test('stored choices that do not read are no choices', () => {
  assert.deepEqual(parseFoldChoices(null), {});
  assert.deepEqual(parseFoldChoices('not json'), {});
  assert.deepEqual(parseFoldChoices('[true]'), {});
  assert.deepEqual(parseFoldChoices('{"a":true,"b":"yes","c":false}'), { a: true, c: false });
});

test('the unsorted projects come after the resting workspaces in the bar, whatever the workspaces hold', () => {
  const laid = buildProjectSections(
    [g('shop', 1), g('archive', 120), g('loose', 2)],
    [ws('studio', ['shop']), ws('attic', ['archive'])],
    { now: NOW, searching: false },
  );
  assert.deepEqual(laid.resting.map((s) => s.key), ['attic']);
  assert.equal(laid.unsorted?.key, UNSORTED_SECTION);
  assert.equal(buildProjectSections([g('shop', 1)], [ws('studio', ['shop'])], { now: NOW, searching: false }).unsorted, null);
});
