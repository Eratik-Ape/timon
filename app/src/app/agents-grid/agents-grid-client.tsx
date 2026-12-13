'use client';

/**
 * "Project grid" view: an alternative to the constellation canvas of /agents.
 *
 * Why it exists: while working, you only talk to the project's orchestrator.
 * Secondary agents do not need a node of their own in a graph you then have to
 * pan and zoom to find the right project. Here, one card per project, vertical
 * scroll, sorted by recent activity: the project you are working on rises on
 * its own.
 *
 * The frame (hexagonal background, Notifications rail on the left, Tasks rail
 * on the right, bottom action bar) is the one of /agents: only the central area
 * changes, not the cockpit.
 *
 * The projects stand in one section per workspace, in the workspaces' order,
 * the projects no workspace holds last (`project-sections.ts`). A section's
 * header says what the former Workspaces view's card said; a project card
 * dragged onto another section moves the project into that workspace. Its
 * caret folds the section to its header, a choice remembered per workspace;
 * a workspace whose projects all sleep comes last, folded until unfolded.
 *
 * This is the Projects view of /agents (`?view=projects`), an occupant of the
 * `agents.view` slot picked in the page's view selector; /projects and
 * /agents-grid are only redirects to it.
 *
 * Across the top, over the whole width, the "To do" band adds up what the
 * projects shown ask of a person (`todo-band.ts`); a box filters the page on
 * its projects and offers the grouped gesture, when there is one. Under it,
 * the workspace bar (`workspace-bar.tsx`) shows all the workspaces or only
 * one, on the left of the sections and level with the first of them; below
 * `lg` it is a row above the projects. The toolbar keeps to the right: the
 * search, then the sort's funnel (activity, urgency, name), which orders the
 * projects inside each section; cards or list is the layout; the
 * Indications button shows or hides every project's state lines. All of them
 * are remembered in the browser, like the page's other view choices. F3,
 * Ctrl/Cmd+F, Ctrl/Cmd+K and `/` put the cursor in the search while this view
 * is on screen (`view-search-shortcut.ts`).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Archive, EyeOff, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAgentsContentClass } from '@/app/agents/agents-widget-rails';
import { AGENTS_CHANGED_EVENT } from '@/lib/agents-changed';
import { t } from '@/lib/i18n';
import { compareText } from '@/lib/intl';
import { Input } from '@/components/ui/input';
import { useActiveAgents } from '@/lib/active-agents';
import { type ActiveState } from '@/lib/agent-state';
import { ProjectCard } from './project-card';
import { isArchivedProject } from './project-status';
import { ProjectSignalReporters } from '@/components/project-signal/project-signal';
import { useReportedProblemsOf } from '@/components/project-signal/problems';
import { commandsProblem, isAsleep, readProject, type ProjectReading } from './project-health';
import {
  buildTodoBand, compareProjects, LAYOUT_STORAGE_KEY, parseLayout, parseSignals, parseSortMode, runBulk,
  SIGNALS_STORAGE_KEY, SORT_STORAGE_KEY, type BandBox, type BulkProgress, type Layout, type SignalsMode, type SortMode,
} from './todo-band';
import { FilterBar, LayoutToggle, SignalsToggle, SortMenu, TodoBand } from './todo-band-view';
import { pendingFor } from '@/lib/command-requests';
import { usePendingCommandRequests } from '@/lib/use-pending-command-requests';
import type { Agent, Project } from './types';
import { AGENTS_STRUCTURE_CHANGED_EVENT } from '@/lib/agents-actions';
import { machineScopedStorage } from '@/lib/machines/machine-storage';
import { useCan } from '@/hooks/use-me';
import { confirmAction } from '@/components/confirm-dialog/confirm-dialog-context';
import { agentsInMission, EMPTY_PROJECTS_ACTIVITY, projectLastActivity, useProjectsActivity } from '@/lib/projects-activity';
import type { PoleRecord } from '@/app/agents/agents-client';
import { dropConfirmText, dropDoneText } from '@/app/agents/drop-confirm';
import { setProjectPole } from '@/app/agents/hierarchy-actions';
import { PoleDialog } from '@/app/agents/pole-dialog';
import { useViewSearchShortcut, VIEW_SEARCH_KEYSHORTCUTS } from '@/app/agents/view-search-shortcut';
import { deleteWorkspaceAfterConfirm } from '@/app/agents/workspace-directory';
import {
  buildProjectSections, FOLD_STORAGE_KEY, parseFoldChoices, sectionFolded, withFoldChoice,
  type FoldChoices, type ProjectSection,
} from './project-sections';
import { WorkspaceBar } from './workspace-bar';
import { chosenSection, inWorkspace, resolveWorkspaceChoice, workspaceBarEntries, WORKSPACE_STORAGE_KEY } from './workspace-filter';
import { WorkspaceSection, startProjectDrag, type SectionGroup, type SectionStats } from './workspace-section';
import { sharedGet } from '@/lib/shared-read';

const CORE_POLL_MS = 15_000;
/** Display order of the secondary roles: the pipeline in reading order (code,
 *  review, merge), the support roles after. */
const ROLE_ORDER = ['coder', 'reviewer', 'merger', 'ops', 'librarian', 'research'];

function roleRank(a: Agent): number {
  const key = (a.role ?? '').toLowerCase();
  const i = ROLE_ORDER.indexOf(key);
  return i === -1 ? ROLE_ORDER.length : i;
}

/** Rising priority: what waits for a human answer comes before what is
 *  running, which comes before what has just finished. */
const STATE_RANK: Record<ActiveState, number> = {
  needs_action: 3,
  thinking: 2,
  done: 1,
  idle: 0,
};

/** The project's orchestrator, by its ROLE. Its name used to count too
 *  (`globex`, `globex.main`), which forced an orchestrator to be named after
 *  its project; the daemon stamped the role on the historical ones. */
function isMainAgent(a: Agent): boolean {
  return a.role === 'orchestrator';
}

/** Same order as the daemon's `projectOrchestratorName`: the role holder, then
 *  an agent carrying only the `orchestrator` flag (TIM-0067). */
function isFlaggedOrchestrator(a: Agent): boolean {
  return a.orchestrator === true && a.ephemeral !== true;
}

/** `_main` and the workspace hubs `_main.<ws>`: never attached to a project, so
 *  never a card. They stay reachable in the /agents constellation. */
export const isGlobalAgent = (name: string) => name === '_main' || name.startsWith('_main.');

/** Projects hidden from the grid. A DISPLAY preference, deliberately local to
 *  the browser: hiding a finished project here must not touch its `status` in
 *  the database, which drives the memory digest and the hot/cold sorting of
 *  agents. Deleting for good stays an explicit gesture, in the identity popup
 *  opened by the card's pencil. */
const HIDDEN_LS = 'timon.agents-grid.hidden';
/** Whether archived projects (`status: archived`) are listed: off by default. */
const SHOW_ARCHIVED_LS = 'timon.agents-grid.show-archived';

function loadHidden(): Set<string> {
  try {
    const raw = machineScopedStorage(localStorage).getItem(HIDDEN_LS);
    return new Set<string>(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

type Group = SectionGroup & {
  /** Live state rank of the project (all agents together): first sort key. */
  rank: number;
  /** Last known TIMON activity, epoch ms: second sort key. */
  at: number;
};

/** Re-reads the clock once a minute: a project falls asleep without anything else changing. */
const CLOCK_MS = 60_000;

/** A box of the band clicked: its kind, and its projects at that moment. The
 *  set is kept while the person acts, so a project fixed by the grouped action
 *  stays on screen with its new state instead of vanishing. */
type Focus = { key: string; slugs: ReadonlySet<string> };

function readStored(key: string): string | null {
  try {
    return machineScopedStorage(localStorage).getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    machineScopedStorage(localStorage).setItem(key, value);
  } catch {
    /* quota / private mode: the choice then lasts for the session */
  }
}

export function AgentsGridClient() {
  const contentClass = useAgentsContentClass();
  const [projects, setProjects] = useState<Project[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [poles, setPoles] = useState<PoleRecord[]>([]);
  const [query, setQuery] = useState('');
  const [poleDialog, setPoleDialog] = useState<PoleRecord | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const canManage = useCan('projects:manage') === true;
  const [loading, setLoading] = useState(true);
  // Empty set on first render: localStorage does not exist on the server and
  // reading it in the initialiser would break hydration.
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [showHidden, setShowHidden] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('activity');
  const [layout, setLayout] = useState<Layout>('cards');
  const [signals, setSignals] = useState<SignalsMode>('hidden');
  /** The workspace the page shows, as stored; resolved against the workspaces once they load. */
  const [workspaceChoice, setWorkspaceChoice] = useState<string | null>(null);
  /** The sections folded or unfolded by hand, per workspace. */
  const [folds, setFolds] = useState<FoldChoices>({});
  const [focus, setFocus] = useState<Focus | null>(null);
  const [bulk, setBulk] = useState<{ key: string; progress: BulkProgress } | null>(null);
  const focusRef = useRef<Focus | null>(null);
  focusRef.current = focus;
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // F3, Ctrl/Cmd+F, Ctrl/Cmd+K and `/`: this view's search, while it is the one on screen.
  useViewSearchShortcut({
    anchor: rootRef,
    field: searchRef,
    onSearch: () => {
      searchRef.current?.focus();
      searchRef.current?.select();
    },
  });

  useEffect(() => setHidden(loadHidden()), []);
  // After mount, for the same reason as `hidden`.
  useEffect(() => {
    setShowArchived(readStored(SHOW_ARCHIVED_LS) === '1');
    setSortMode(parseSortMode(readStored(SORT_STORAGE_KEY)));
    setLayout(parseLayout(readStored(LAYOUT_STORAGE_KEY)));
    setSignals(parseSignals(readStored(SIGNALS_STORAGE_KEY)));
    setWorkspaceChoice(readStored(WORKSPACE_STORAGE_KEY) || null);
    setFolds(parseFoldChoices(readStored(FOLD_STORAGE_KEY)));
  }, []);
  const toggleArchived = useCallback(() => {
    setShowArchived((prev) => {
      writeStored(SHOW_ARCHIVED_LS, prev ? '0' : '1');
      return !prev;
    });
  }, []);
  const chooseFold = useCallback((key: string, folded: boolean) => {
    setFolds((prev) => {
      const next = withFoldChoice(prev, key, folded);
      writeStored(FOLD_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  const chooseSort = useCallback((mode: SortMode) => {
    setSortMode(mode);
    writeStored(SORT_STORAGE_KEY, mode);
  }, []);
  const chooseLayout = useCallback((next: Layout) => {
    setLayout(next);
    writeStored(LAYOUT_STORAGE_KEY, next);
  }, []);
  const chooseSignals = useCallback((next: SignalsMode) => {
    setSignals(next);
    writeStored(SIGNALS_STORAGE_KEY, next);
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);

  const toggleHidden = useCallback((slug: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      try {
        machineScopedStorage(localStorage).setItem(HIDDEN_LS, JSON.stringify([...next]));
      } catch {
        /* quota / private mode: hiding then lasts for the session */
      }
      return next;
    });
  }, []);

  const active = useActiveAgents();
  const projectsActivity = useProjectsActivity() ?? EMPTY_PROJECTS_ACTIVITY;
  const pendingCommands = usePendingCommandRequests();
  const stateByAgent = useMemo(() => {
    const m = new Map<string, ActiveState>();
    for (const a of active) m.set(a.name, a.state);
    return m;
  }, [active]);

  /* ── Projects + agents + activity ─────────────────────────────────────── */
  const loadCore = useCallback(async () => {
    try {
      // The activity comes from `useProjectsActivity`; until it answers, the
      // sort falls back on `projects.last_activity`, less precise but never missing.
      const [pr, ar, wr] = await Promise.all([
        fetch('/api/ui/projects', { cache: 'no-store' }),
        sharedGet('/api/ui/agents'),
        fetch('/api/ui/workspaces', { cache: 'no-store' }),
      ]);
      if (pr.ok) {
        const j = (await pr.json()) as { projects?: Project[] };
        setProjects(j.projects ?? []);
      }
      if (ar.ok) {
        const j = (await ar.json()) as { agents?: Agent[] };
        setAgents(j.agents ?? []);
      }
      if (wr.ok) {
        const j = (await wr.json()) as { workspaces?: PoleRecord[] };
        setPoles(j.workspaces ?? []);
      }
    } catch {
      /* Silent: a failed poll has no reason to empty the grid already shown. */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const reload = () => { void loadCore(); };
    reload();
    const timer = setInterval(reload, CORE_POLL_MS);
    window.addEventListener(AGENTS_CHANGED_EVENT, reload);
    window.addEventListener(AGENTS_STRUCTURE_CHANGED_EVENT, reload);
    return () => {
      clearInterval(timer);
      window.removeEventListener(AGENTS_CHANGED_EVENT, reload);
      window.removeEventListener(AGENTS_STRUCTURE_CHANGED_EVENT, reload);
    };
  }, [loadCore]);

  /* ── Grouping: project → agents ───────────────────────────────────────── */
  const groups = useMemo(() => {
    const bySlug = new Map<string, Project>();
    for (const p of projects) bySlug.set(p.slug.toLowerCase(), p);

    const agentsBySlug = new Map<string, Agent[]>();
    for (const a of agents) {
      if (isGlobalAgent(a.name)) continue;
      const slug = a.project?.toLowerCase() ?? null;
      if (!slug) continue;
      // An agent can reference a slug missing from the projects table (deleted
      // project, or agent created before the record): we materialise a minimal card
      // rather than make it disappear from the UI.
      if (!bySlug.has(slug)) bySlug.set(slug, { slug });
      const list = agentsBySlug.get(slug);
      if (list) list.push(a);
      else agentsBySlug.set(slug, [a]);
    }

    const built: Group[] = [];
    for (const [slug, project] of bySlug) {
      const list = agentsBySlug.get(slug) ?? [];
      const main = list.find(isMainAgent) ?? list.find(isFlaggedOrchestrator) ?? null;
      const secondaries = list
        .filter((a) => a !== main)
        .sort((a, b) => roleRank(a) - roleRank(b) || compareText(a.name, b.name));
      const rank = list.reduce((best, a) => {
        const s = stateByAgent.get(a.name);
        return s ? Math.max(best, STATE_RANK[s]) : best;
      }, 0);
      built.push({
        project,
        main,
        secondaries,
        rank,
        at: projectLastActivity(projectsActivity, project) ?? 0,
      });
    }

    return built;
  }, [projects, agents, projectsActivity, stateByAgent]);

  /* ── Every project's reading: the band, the urgency sort ──────────────── */
  // What the project's lines report (`project.signal`), every project of the
  // page mounting its lines hidden below, plus the commands its agents wait on.
  const slugs = useMemo(() => groups.map((g) => g.project.slug), [groups]);
  const reported = useReportedProblemsOf(slugs);
  const readings = useMemo(() => {
    const m = new Map<string, ProjectReading>();
    for (const g of groups) {
      const slug = g.project.slug;
      m.set(slug, readProject({
        reported: reported.get(slug) ?? [],
        own: [commandsProblem(pendingFor(pendingCommands, slug))],
        lastActivity: g.at || null,
        now,
      }));
    }
    return m;
  }, [groups, reported, pendingCommands, now]);
  const reporters = useMemo(
    () => groups.map((g) => ({ slug: g.project.slug, asleep: isAsleep(g.at || null, now) })),
    [groups, now],
  );

  const sorted = useMemo(() => {
    const sortable = (g: Group) => ({
      name: g.project.name || g.project.slug,
      rank: g.rank,
      at: g.at,
      reading: readings.get(g.project.slug) ?? { health: 'ok' as const, problems: [] },
    });
    return [...groups].sort((a, b) => compareProjects(sortMode, sortable(a), sortable(b)));
  }, [groups, readings, sortMode]);

  /** Every project the hidden list lets through, whatever the search: what the bar counts. */
  const listed = useMemo(
    () => sorted.filter((g) => (showHidden || !hidden.has(g.project.slug)) && (showArchived || !isArchivedProject(g.project))),
    [sorted, hidden, showHidden, showArchived],
  );
  const barEntries = useMemo(
    () => workspaceBarEntries(buildProjectSections(listed, poles, { now, searching: false })),
    [listed, poles, now],
  );
  // Until the workspaces load, a stored choice cannot be checked: keep it rather than drop it.
  const workspace = loading ? workspaceChoice : resolveWorkspaceChoice(workspaceChoice, barEntries);
  const inChosen = useMemo(
    () => inWorkspace(workspace, poles, listed.map((g) => g.project)),
    [workspace, poles, listed],
  );

  /** What the band counts: every project of the workspace shown, whatever the search. */
  const boxes = useMemo(
    () => buildTodoBand(listed
      .filter((g) => inChosen(g.project.slug))
      .map((g) => ({ slug: g.project.slug, problems: readings.get(g.project.slug)?.problems ?? [] }))),
    [listed, inChosen, readings],
  );

  const searching = query.trim() !== '' || focus !== null;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sorted.filter((g) => {
      if (focus && !focus.slugs.has(g.project.slug)) return false;
      if (!showHidden && hidden.has(g.project.slug)) return false;
      if (!showArchived && isArchivedProject(g.project)) return false;
      if (!q) return true;
      return (
        g.project.slug.toLowerCase().includes(q) ||
        (g.project.name ?? '').toLowerCase().includes(q) ||
        (g.project.workspace ?? '').toLowerCase().includes(q)
      );
    });
  }, [sorted, query, hidden, showHidden, showArchived, focus]);

  const laid = useMemo(
    () => buildProjectSections(visible, poles, { now, searching }),
    [visible, poles, now, searching],
  );
  const chosen = workspace === null ? null : chosenSection(laid, workspace);
  const { sections, resting, unsorted } = laid;
  const nothingShown = workspace === null ? sections.length === 0 && resting.length === 0 && unsorted === null : chosen === null;

  const projectsBySlug = useMemo(() => {
    const m = new Map<string, Project>();
    for (const p of projects) m.set(p.slug.toLowerCase(), p);
    return m;
  }, [projects]);

  /** What a section's header counts: its agents, those at work, its lead, its week of missions. */
  const statsOf = useCallback((section: ProjectSection<SectionGroup>): SectionStats => {
    const names = new Set<string>();
    for (const g of [...section.awake, ...section.sleeping]) {
      if (g.main) names.add(g.main.name);
      for (const a of g.secondaries) names.add(a.name);
    }
    const leadName = section.workspace?.lead_agent ?? null;
    const lead = leadName ? agents.find((a) => a.name === leadName) ?? null : null;
    if (lead) names.add(lead.name);
    const inMission = new Set(Object.values(projectsActivity?.inMission ?? {}).flat());
    let working = 0;
    for (const name of names) {
      if (inMission.has(name) || stateByAgent.get(name) === 'thinking') working += 1;
    }
    const slug = section.workspace?.slug;
    return {
      agents: names.size,
      working,
      lead,
      missionsPerDay: slug ? projectsActivity?.workspaces[slug]?.missionsPerDay ?? [] : [],
    };
  }, [agents, projectsActivity, stateByAgent]);

  /** A project card dropped on a section: the canvas's question first, then the project's record. */
  const moveProject = useCallback(async (slug: string, target: ProjectSection<SectionGroup>) => {
    const group = groups.find((g) => g.project.slug === slug);
    if (!group) return;
    const from = poles.find((p) => p.projects.some((s) => s.toLowerCase() === slug.toLowerCase()))
      ?? poles.find((p) => p.name === group.project.workspace)
      ?? null;
    const to = target.workspace as PoleRecord | null;
    if ((from?.slug ?? null) === (to?.slug ?? null)) return;
    const label = (key: string) => (key.toLowerCase() === slug.toLowerCase() ? group.project.name || group.project.slug : key);
    const plan = {
      kind: 'moveProject' as const,
      agent: group.main?.name ?? '',
      project: slug,
      pole: { slug: to?.slug ?? '', name: to?.name ?? t('agentsPage.confirmNoPole') },
      clearReportsTo: false,
    };
    const yes = await confirmAction({
      title: dropConfirmText(plan, { reportsTo: null, projectPole: from?.name ?? null, project: slug }, label),
      confirmLabel: t('agentsPage.confirmApply'),
    });
    if (!yes) return;
    const error = await setProjectPole(slug, to?.name ?? null);
    void loadCore();
    if (error) {
      toast.error(t('agentsPage.actionFailed', { error }));
      return;
    }
    toast.success(to
      ? dropDoneText(plan, label)
      : t('agentsPage.removedProject', { project: label(slug) }), {
      action: {
        label: t('agentsPage.undo'),
        onClick: () => {
          void setProjectPole(slug, from?.name ?? null).then((failed) => {
            void loadCore();
            if (failed) toast.error(t('agentsPage.actionFailed', { error: failed }));
            else toast(t('agentsPage.undone'));
          });
        },
      },
    });
  }, [groups, poles, loadCore]);

  const removeWorkspace = useCallback(async (pole: PoleRecord) => {
    if (await deleteWorkspaceAfterConfirm(pole)) void loadCore();
  }, [loadCore]);

  // Counted on `groups` and not on `visible`: the button must announce
  // everything hidden, including what a search would exclude anyway.
  const hiddenCount = useMemo(
    () => groups.filter((g) => hidden.has(g.project.slug)).length,
    [groups, hidden],
  );

  const archivedCount = useMemo(() => groups.filter((g) => isArchivedProject(g.project)).length, [groups]);

  const toggleFocus = useCallback((box: BandBox) => {
    setFocus((prev) => (prev?.key === box.key ? null : { key: box.key, slugs: new Set(box.slugs) }));
    setBulk((prev) => (prev?.progress.running ? prev : null));
  }, []);
  const clearFocus = useCallback(() => {
    setFocus(null);
    setBulk((prev) => (prev?.progress.running ? prev : null));
  }, []);
  /** Another workspace: the band's filter belonged to the one left, so it goes too. */
  const chooseWorkspace = useCallback((key: string | null) => {
    setWorkspaceChoice(key);
    writeStored(WORKSPACE_STORAGE_KEY, key ?? '');
    clearFocus();
  }, [clearFocus]);

  const nameOf = useCallback(
    (slug: string) => projectsBySlug.get(slug.toLowerCase())?.name || slug,
    [projectsBySlug],
  );

  /** The filtered projects that still have the problem: what a grouped action acts on. */
  const focusBox = useMemo(() => (focus ? boxes.find((b) => b.key === focus.key) ?? null : null), [focus, boxes]);
  const focusPending = useMemo(
    () => (focus && focusBox ? focusBox.slugs.filter((slug) => focus.slugs.has(slug)) : []),
    [focus, focusBox],
  );

  /** The box's gesture on one project: the closure its own line reported for it. */
  const runStep = useCallback(async (key: string, slug: string) => {
    const problem = readings.get(slug)?.problems.find((p) => p.key === key);
    if (!problem?.bulk?.run) return;
    await problem.bulk.run();
  }, [readings]);

  const runFocusAction = useCallback(() => {
    if (!focus || !focusBox?.problem.bulk?.run || bulk?.progress.running || focusPending.length === 0) return;
    const key = focus.key;
    void runBulk(focusPending, (slug) => runStep(key, slug), (progress) => setBulk({ key, progress }))
      .then((result) => {
        // The bar lists the failures; once it is closed, only a toast can say it.
        if (result.failures.length > 0 && focusRef.current?.key !== key) {
          toast.error(t('agentsGrid.band.bulk.doneWithFailures', { done: result.done - result.failures.length, failed: result.failures.length }));
        }
      });
  }, [focus, focusBox, focusPending, bulk, runStep]);


  const renderCard = (g: SectionGroup) => (
    <div
      key={g.project.slug}
      draggable={canManage}
      onDragStart={(event) => startProjectDrag(event, g.project.slug)}
      className="min-w-0"
    >
      <ProjectCard
        project={g.project}
        main={g.main}
        secondaries={g.secondaries}
        stateByAgent={stateByAgent}
        hidden={hidden.has(g.project.slug)}
        onToggleHidden={() => toggleHidden(g.project.slug)}
        onEdited={() => void loadCore()}
        pendingCommands={pendingFor(pendingCommands, g.project.slug)}
        inMission={agentsInMission(projectsActivity, g.project.slug)}
        lastActivity={g.at || null}
        layout={layout === 'list' ? 'row' : 'card'}
        signals={signals}
      />
    </div>
  );

  const renderSection = (section: ProjectSection<SectionGroup>, { resting = false, alone = false } = {}) => {
    const folded = sectionFolded({ key: section.key, resting, searching, alone, choices: folds });
    return (
      <WorkspaceSection
        key={section.key}
        section={section}
        stats={statsOf(section)}
        projectsBySlug={projectsBySlug}
        canManage={canManage}
        onEdit={setPoleDialog}
        onDelete={(pole) => void removeWorkspace(pole)}
        onDropProject={(slug, target) => void moveProject(slug, target)}
        renderCard={renderCard}
        resting={resting}
        folded={folded}
        // A search or the bar's pick shows the section unfolded whatever the caret: no caret then.
        onToggleFold={searching || alone ? undefined : () => chooseFold(section.key, !folded)}
        layout={layout}
      />
    );
  };

  return (
    // `h-full`: the route's height, the viewport's alone, an island's in the workspace (§1).
    <div ref={rootRef} className="relative z-[1] h-full overflow-hidden">
      {/* Central column: the only scrollable area. The side margins
          keep room for the fixed rails (Notifications on the left from md,
          Tasks on the right from lg) and the bottom for the action bar.
          A size container from lg: the workspace bar measures its height on
          it, the island's own, never the viewport's (`page-island-height`). */}
      <div className={cn(contentClass, "absolute inset-0 overflow-y-auto overflow-x-hidden pb-24 lg:[container-type:size]")}>
        <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-4">
          {/* The toolbar: nothing on the left, and on the right, side by
              side, the search, the sort's funnel, then the page's pictos. */}
          <div className="flex flex-wrap items-center justify-end gap-1.5" data-projects-toolbar>
            <div className="relative w-full sm:w-[240px]">
              {/* Above the field: its backdrop blur makes it a layer that painted over the magnifier. */}
              <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 z-[1] size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchRef}
                aria-keyshortcuts={VIEW_SEARCH_KEYSHORTCUTS}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('agentsGrid.filterProject')}
                aria-label={t('agentsGrid.filterProject')}
                className="h-8 border-border/60 bg-[var(--timon-step-1)] pl-8 text-[12.5px]"
              />
            </div>
            <SortMenu value={sortMode} onChange={chooseSort} />
            <SignalsToggle value={signals} onChange={chooseSignals} />
            <LayoutToggle value={layout} onChange={chooseLayout} />
            {archivedCount > 0 && (
              <button
                type="button"
                onClick={toggleArchived}
                aria-pressed={showArchived}
                title={showArchived ? t('agentsGrid.hideArchivedProjects') : t('agentsGrid.showArchivedProjects')}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-[10px] transition-colors',
                  showArchived
                    ? 'border-primary/60 bg-primary/10 text-primary'
                    : 'border-border/60 bg-[var(--timon-step-1)] text-muted-foreground hover:text-foreground',
                )}
              >
                <Archive className="size-3.5" />
                {t('agentsGrid.archivedProjects', { count: archivedCount })}
              </button>
            )}
            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={() => setShowHidden((v) => !v)}
                title={
                  showHidden
                    ? t('agentsGrid.hideHiddenProjects')
                    : t('agentsGrid.showHiddenProjects')
                }
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-[10px] transition-colors',
                  showHidden
                    ? 'border-primary/60 bg-primary/10 text-primary'
                    : 'border-border/60 bg-[var(--timon-step-1)] text-muted-foreground hover:text-foreground',
                )}
              >
                <EyeOff className="size-3.5" />
                {t('agentsGrid.hiddenProjects', { count: hiddenCount })}
              </button>
            )}
          </div>

          <TodoBand boxes={boxes} active={focus?.key ?? null} onToggle={toggleFocus} />

          {focus && (
            <FilterBar
              box={focusBox}
              shown={visible.filter((g) => inChosen(g.project.slug)).length}
              pending={focusPending.length}
              progress={bulk?.key === focus.key ? bulk.progress : null}
              nameOf={nameOf}
              onRun={runFocusAction}
              onClear={clearFocus}
            />
          )}

          {/* The workspace bar and the sections share one row under the band:
              the bar's first entry and the first section start level. */}
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
            {/* The workspace bar: a column that sticks on a wide screen (its
                offset counts from the scrolled area's top padding, which
                already clears the top bar), a row above the projects below lg.
                `100cqh` is the scrolled area's content box, paddings left out:
                a long list scrolls inside the bar, above the action bar. */}
            <WorkspaceBar
              entries={barEntries}
              total={listed.length}
              choice={workspace}
              onChoose={chooseWorkspace}
              canManage={canManage}
              onDropProject={(slug, target) => void moveProject(slug, target)}
              className="min-w-0 lg:sticky lg:top-0 lg:max-h-[100cqh] lg:w-48 lg:shrink-0 lg:overflow-y-auto xl:w-52"
            />

            <div className="flex min-w-0 flex-1 flex-col gap-4">
            {/* One section per workspace, or the chosen one alone; inside,
                auto-fill bounded by the container width → 3 columns on a large
                screen, 2 then 1 when the rails eat the room. */}
            {nothingShown ? (
              <p className="rounded-xl bg-[var(--timon-step-1)] p-10 text-center text-[12.5px] text-muted-foreground">
                {loading ? t('agentsGrid.loading') : t('agentsGrid.noMatchingProject')}
              </p>
            ) : chosen ? (
              <div className="flex flex-col gap-4">{renderSection(chosen.section, { resting: chosen.resting, alone: true })}</div>
            ) : (
              <div className="flex flex-col gap-4">
                {sections.map((section) => renderSection(section))}
                {resting.map((section) => renderSection(section, { resting: true }))}
                {unsorted && renderSection(unsorted)}
              </div>
            )}
            </div>
          </div>
        </div>
      </div>

      {/* Every project's lines, hidden: a project filtered out, folded or scrolled past still counts in the band. */}
      <ProjectSignalReporters projects={reporters} />

      {poleDialog && (
        <PoleDialog
          pole={poleDialog}
          agents={agents.map((a) => a.name)}
          onClose={() => setPoleDialog(null)}
          onSaved={() => void loadCore()}
        />
      )}
    </div>
  );
}
