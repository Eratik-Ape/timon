/**
 * The workspace bar of the Projects view: which workspaces it lists, in which
 * order, and which one the page shows. Pure, so the rules read and test
 * without a screen.
 *
 * - "All" first, then every workspace in the workspaces' order (an empty one
 *   included: it can receive a dropped project), then the resting
 *   workspaces, dimmed, then "To sort" when some project has no workspace:
 *   always last, whatever the workspaces hold.
 * - The counts ignore the search and the band's filter: the bar says what
 *   each workspace holds, not what the current filter keeps of it.
 * - A choice that no longer names a workspace (deleted, renamed) falls back
 *   on "All" rather than leave the page empty.
 */

import { workspaceOfProjects, UNSORTED_SECTION, type ProjectSection, type ProjectSections, type SectionMember, type SectionWorkspace } from './project-sections';

export const WORKSPACE_STORAGE_KEY = 'timon.agents-grid.workspace';

export type WorkspaceBarEntry<G extends SectionMember> = {
  /** The section's key: a workspace slug, or `UNSORTED_SECTION`. */
  key: string;
  section: ProjectSection<G>;
  /** Projects it holds, asleep ones included. */
  count: number;
  /** Every project of it sleeps: listed last, dimmed. */
  resting: boolean;
};

export function workspaceBarEntries<G extends SectionMember>(all: ProjectSections<G>): WorkspaceBarEntry<G>[] {
  const entry = (section: ProjectSection<G>, resting: boolean): WorkspaceBarEntry<G> => ({
    key: section.key,
    section,
    count: section.awake.length + section.sleeping.length,
    resting,
  });
  return [
    ...all.sections.map((section) => entry(section, false)),
    ...all.resting.map((section) => entry(section, true)),
    ...(all.unsorted ? [entry(all.unsorted, false)] : []),
  ];
}

/** The workspace the page shows; `null` for all of them. */
export function resolveWorkspaceChoice(stored: string | null | undefined, entries: readonly { key: string }[]): string | null {
  if (!stored) return null;
  return entries.some((e) => e.key === stored) ? stored : null;
}

/** Whether a project stands in the chosen workspace (`null`: every project does). */
export function inWorkspace(
  choice: string | null,
  workspaces: readonly SectionWorkspace[],
  projects: readonly { slug: string; workspace?: string | null }[],
): (slug: string) => boolean {
  if (choice === null) return () => true;
  const of = workspaceOfProjects(workspaces, projects);
  return (slug) => (of.get(slug.toLowerCase()) ?? UNSORTED_SECTION) === choice;
}

/**
 * The chosen workspace's section as the page lays it out: on its own, and
 * unfolded when it rests (its projects all sleep, so folding them would show
 * nothing). `null` when the current search leaves nothing of it.
 */
export function chosenSection<G extends SectionMember>(
  laid: ProjectSections<G>,
  choice: string,
): { section: ProjectSection<G>; resting: boolean } | null {
  const awake = [...laid.sections, ...(laid.unsorted ? [laid.unsorted] : [])].find((s) => s.key === choice);
  if (awake) return { section: awake, resting: false };
  const resting = laid.resting.find((s) => s.key === choice);
  return resting ? { section: resting, resting: true } : null;
}
