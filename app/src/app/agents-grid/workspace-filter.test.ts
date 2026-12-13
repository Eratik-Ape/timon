import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UNSORTED_SECTION, buildProjectSections, type SectionWorkspace } from './project-sections';
import { chosenSection, inWorkspace, resolveWorkspaceChoice, workspaceBarEntries } from './workspace-filter';

const NOW = Date.UTC(2026, 11, 3, 12);
const DAY = 24 * 60 * 60 * 1000;

const ws = (slug: string, projects: string[]): SectionWorkspace => ({ slug, name: slug.toUpperCase(), color: null, lead_agent: null, projects });
const g = (slug: string, daysAgo: number, workspace: string | null = null) => ({ project: { slug, workspace }, at: NOW - daysAgo * DAY });

const workspaces = [ws('studio', ['shop', 'blog']), ws('archive', ['old']), ws('empty', [])];
const groups = [g('shop', 1), g('blog', 40), g('old', 90), g('loose', 2)];

test('the bar lists the workspaces in order, the empty one too, then the resting ones, then To sort last', () => {
  const entries = workspaceBarEntries(buildProjectSections(groups, workspaces, { now: NOW, searching: false }));
  assert.deepEqual(entries.map((e) => [e.key, e.count, e.resting]), [
    ['studio', 2, false],
    ['empty', 0, false],
    ['archive', 1, true],
    [UNSORTED_SECTION, 1, false],
  ]);
});

test('no To sort entry when every project has a workspace', () => {
  const entries = workspaceBarEntries(buildProjectSections(groups.filter((x) => x.project.slug !== 'loose'), workspaces, { now: NOW, searching: false }));
  assert.equal(entries.some((e) => e.key === UNSORTED_SECTION), false);
});

test('a stored choice that names no workspace any more falls back on all of them', () => {
  const entries = [{ key: 'studio' }, { key: UNSORTED_SECTION }];
  assert.equal(resolveWorkspaceChoice('studio', entries), 'studio');
  assert.equal(resolveWorkspaceChoice(UNSORTED_SECTION, entries), UNSORTED_SECTION);
  assert.equal(resolveWorkspaceChoice('gone', entries), null);
  assert.equal(resolveWorkspaceChoice(null, entries), null);
  assert.equal(resolveWorkspaceChoice('', entries), null);
});

test('a project stands in the chosen workspace by the workspace\'s list, To sort holding the others', () => {
  const projects = groups.map((x) => x.project);
  const studio = inWorkspace('studio', workspaces, projects);
  assert.equal(studio('Shop'), true, 'case aside');
  assert.equal(studio('loose'), false);
  const unsorted = inWorkspace(UNSORTED_SECTION, workspaces, projects);
  assert.equal(unsorted('loose'), true);
  assert.equal(unsorted('old'), false);
  assert.equal(inWorkspace(null, workspaces, projects)('anything'), true);
});

test('the chosen section comes out on its own, unfolded when it rests, absent when a search leaves nothing', () => {
  const laid = buildProjectSections(groups, workspaces, { now: NOW, searching: false });
  assert.deepEqual(chosenSection(laid, 'studio')?.resting, false);
  assert.deepEqual(chosenSection(laid, 'archive')?.resting, true);
  const searched = buildProjectSections(groups.filter((x) => x.project.slug === 'shop'), workspaces, { now: NOW, searching: true });
  assert.equal(chosenSection(searched, 'archive'), null);
  assert.equal(chosenSection(searched, 'studio')?.section.awake.length, 1);
});
