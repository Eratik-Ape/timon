/**
 * How the Projects view of /agents lays its projects out: one section per
 * workspace, in the workspaces' order, then the projects no workspace holds.
 * Pure, so the rules read and test without a screen.
 *
 * - A project with no activity for more than `SLEEP_AFTER_MS` (or never) is
 *   asleep: its section folds it into a chip at its foot.
 * - A workspace whose projects all sleep rests: its section goes to the end
 *   of the page, dimmed and folded to its header until it is unfolded.
 * - Every section folds and unfolds from its header's caret; the choice is
 *   remembered per workspace and wins over the resting default
 *   (`sectionFolded`).
 * - While a search runs nothing is folded: every match shows as a card, and a
 *   section without a match is left out.
 */

/** Thirty days without activity: a constant on purpose, the view has no setting. */
export const SLEEP_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/** Key of the section of the projects no workspace holds. Never a workspace slug (slugs carry no `:`). */
export const UNSORTED_SECTION = ':unsorted';

/** A workspace as `GET /api/workspaces` lists it, what the sections read of it. */
export type SectionWorkspace = {
  slug: string;
  name: string;
  color: string | null;
  lead_agent: string | null;
  /** Slugs of its projects. */
  projects: string[];
};

/** What a section needs of a project's group: its record and its last activity. */
export type SectionMember = {
  project: { slug: string; workspace?: string | null };
  /** Last known activity, epoch ms; 0 when there is none. */
  at: number;
};

export type ProjectSection<G extends SectionMember> = {
  key: string;
  /** `null` for the section of the projects no workspace holds. */
  workspace: SectionWorkspace | null;
  /** Shown as cards, in the order the groups came in. */
  awake: G[];
  /** Folded into chips until the section is unfolded. */
  sleeping: G[];
};

export type ProjectSections<G extends SectionMember> = {
  sections: ProjectSection<G>[];
  /** Workspaces whose projects all sleep, in the workspaces' order: shown after `sections`, folded by default. */
  resting: ProjectSection<G>[];
  /** The projects no workspace holds, `null` when there are none: always the last section on the page, whatever the workspaces hold. */
  unsorted: ProjectSection<G> | null;
};

/** Where the view remembers which sections were folded or unfolded by hand. */
export const FOLD_STORAGE_KEY = 'timon.agents-grid.folded';

/** Section key → folded (`true`) or unfolded (`false`), only for the sections folded or unfolded by hand. */
export type FoldChoices = Readonly<Record<string, boolean>>;

/** The stored choices; anything unreadable is no choice at all. */
export function parseFoldChoices(raw: string | null | undefined): FoldChoices {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const choices: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'boolean') choices[key] = value;
    }
    return choices;
  } catch {
    return {};
  }
}

/** The choices with this section's, made by hand, recorded. */
export function withFoldChoice(choices: FoldChoices, key: string, folded: boolean): FoldChoices {
  return { ...choices, [key]: folded };
}

/**
 * Whether a section shows only its header.
 *
 * - A search unfolds every section it shows, without touching the choices.
 * - A section shown alone (picked in the workspace bar) is unfolded: folded,
 *   the page would show nothing but a header.
 * - Otherwise the choice made by hand wins; without one, a resting workspace
 *   is folded and any other is not.
 */
export function sectionFolded({ key, resting, searching, alone, choices }: {
  key: string;
  resting: boolean;
  searching: boolean;
  alone: boolean;
  choices: FoldChoices;
}): boolean {
  if (searching || alone) return false;
  return choices[key] ?? resting;
}

export function isAsleep(at: number, now: number): boolean {
  return !(at > 0) || now - at > SLEEP_AFTER_MS;
}

/**
 * The workspace each project belongs to (lower-case slug → workspace slug).
 * The workspace's own list decides, as on the canvas; a project it does not
 * list but whose tag names it (its name, or its slug) joins it too.
 */
export function workspaceOfProjects(
  workspaces: readonly SectionWorkspace[],
  projects: readonly { slug: string; workspace?: string | null }[],
): Map<string, string> {
  const of = new Map<string, string>();
  for (const ws of workspaces) {
    for (const slug of ws.projects) {
      const key = slug.toLowerCase();
      if (!of.has(key)) of.set(key, ws.slug);
    }
  }
  for (const project of projects) {
    const key = project.slug.toLowerCase();
    const tag = project.workspace?.trim();
    if (of.has(key) || !tag) continue;
    const ws = workspaces.find((candidate) => candidate.name === tag || candidate.slug === tag);
    if (ws) of.set(key, ws.slug);
  }
  return of;
}

export function buildProjectSections<G extends SectionMember>(
  groups: readonly G[],
  workspaces: readonly SectionWorkspace[],
  { now, searching }: { now: number; searching: boolean },
): ProjectSections<G> {
  const of = workspaceOfProjects(workspaces, groups.map((g) => g.project));
  const members = new Map<string, G[]>();
  for (const g of groups) {
    const key = of.get(g.project.slug.toLowerCase()) ?? UNSORTED_SECTION;
    const list = members.get(key);
    if (list) list.push(g);
    else members.set(key, [g]);
  }

  const split = (key: string, workspace: SectionWorkspace | null): ProjectSection<G> => {
    const list = members.get(key) ?? [];
    if (searching) return { key, workspace, awake: list, sleeping: [] };
    return {
      key,
      workspace,
      awake: list.filter((g) => !isAsleep(g.at, now)),
      sleeping: list.filter((g) => isAsleep(g.at, now)),
    };
  };

  const sections: ProjectSection<G>[] = [];
  const resting: ProjectSection<G>[] = [];
  for (const ws of workspaces) {
    const section = split(ws.slug, ws);
    const size = section.awake.length + section.sleeping.length;
    // A search shows where its matches are, nothing else; an empty workspace
    // stays on screen otherwise, ready to receive a dropped project.
    if (searching && size === 0) continue;
    if (!searching && size > 0 && section.awake.length === 0) resting.push(section);
    else sections.push(section);
  }
  const unsorted = split(UNSORTED_SECTION, null);
  const hasUnsorted = unsorted.awake.length + unsorted.sleeping.length > 0;
  return { sections, resting, unsorted: hasUnsorted ? unsorted : null };
}
