'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { openChat } from '@/lib/chat-navigation';
import { chatHref } from '@/lib/chat-island-params';
import { PluginBoundary } from '@/lib/plugin-host/plugin-boundary';
import {
  AgentsCanvasStyleContext,
  type AgentsCanvasLayout,
  type AgentsCanvasScene,
  type AgentsCanvasStyle,
  type CanvasBounds,
  type CanvasCollisionShape,
  type CanvasPoint,
} from '@/lib/agents-canvas-style';
import { CanvasStyleMenu } from './canvas-style-menu';
import { CanvasArrangementBar, CanvasArrangementMenuItems, CanvasStyleCorner } from './canvas-arrangement-bar';
import { useAgentsMobileBar } from './agents-mobile-bar';
import { useAgentsReveal } from './agents-reveal';
import { WorkspaceSheetChip } from './workspace-sheet';
import { MenuActionItem } from '@/components/ui/menu-action-item';
import { useCan } from '@/hooks/use-me';
import { useCanvasStyleChoice } from './canvas-style-choice';
import { emptyWorkspaces, sceneWorkspaceResolver } from './canvas-scene-groups';
import { circleRingOf, isArrangement, type CircleRing } from './canvas-arrangements';
import { canvasDensity, captionRoom, DESKTOP_DENSITY, nodeGeometry } from './canvas-density';
import { drawsElbowLinks, holdsNodesStill } from './canvas-arrangement-styles';
import { circleRingLayer } from './canvas-circle-ring';
import { BEAM_CSS, beamLayer, delegationsUnderWay, resolveShownNode, type DelegatedMission } from './canvas-beams';
import { LINK_TONE_CSS, WORKSPACE_HALO_CSS, workspaceHaloLayer } from './canvas-workspace-halo';
import { amplifiedWorkspace, linkTone, type HaloLanding } from '@/lib/workspace-halo';
import { onNodeKey } from './canvas-node-keys';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as d3 from 'd3';
import { graphNodeFace } from '@/lib/graph-face';
import { LiveAgentMascot } from '@/components/mascot/live-agent-mascot';
import { Focus, ListCollapse, ListTree, Scan } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { onAgentStateEvent } from '@/lib/active-agents';
import { sseOn } from '@/lib/sse-stream';
import { t as i18n } from '@/lib/i18n';
import type { ActiveAgent, ActiveState } from '@/lib/agent-state';
import { livenessHint } from '@/plugins-client/missions/liveness-badge';
import { mainAgentOf, mainSeatCandidates } from '@/lib/main-agent';
import { MainSeatNotice } from './main-seat-notice';
import { resolveHierarchy, workspaceNodeId } from '@/lib/hierarchy';
import { planDrop, projectDropId, type DropPlan } from '@/lib/hierarchy-drop';
import { attachRadius, nodeRing, regionRing, resolvePush, type AttachRing, type Offset, type PushBody, type PushShape } from '@/lib/canvas-drag';
import { applyPlan, setProjectPole, setReportsTo, type MoveSnapshot } from './hierarchy-actions';
import { dropConfirmText, dropDoneText, dropRefusalText } from './drop-confirm';
import { confirmAction } from '@/components/confirm-dialog/confirm-dialog-context';
import { DuplicateAgentDialog } from '@/components/duplicate-agent-dialog';
import { RenameAgentDialog } from '@/components/agent-editor/rename-agent-dialog';
import { NodeMenu, type MenuTarget } from './node-menu';
import { ORG_ROOT, OrgTree } from './org-tree';
import { PoleDialog } from './pole-dialog';
import { FAN_CLAIM, type Frame } from '@/lib/graph-layout';
import { colorFor, constellationLayout, constellationRenderer, EMPTY_SPHERE_CSS, nodeId, type GraphLink, type GraphMascot, type Node, type NodeSelection } from './canvas-constellation';
import {
  descendantsOf,
  inheritedOffset,
  ownOffsetAt,
  parentsOf,
  parsePins,
  PIN_MIN_MOVE,
  PINS_STORAGE_KEY,
  reaimAnchors,
  serializePins,
  totalOffset,
} from '@/lib/graph-pins';
import { FOLD_STORAGE_KEY, foldedStates, foldsHiding, foldView, parseFoldOverrides, pulseRingLit, toggleFold } from '@/lib/graph-fold';
import { AGENTS_CHANGED_EVENT, rekeyAgent, type AgentRename } from '@/lib/agents-changed';
import { agentLabel } from '@/lib/agent-label';
import { missionDisplayTitle, type MissionTitleFields } from '@/lib/mission-title';
import { NodeCardHost, type NodeCardController, type NodeCardSubject } from './node-card-host';
import { fixedRateTicks } from './canvas-sim-clock';
import { nodeName } from '@/lib/graph-labels';
import { machineScopedStorage } from '@/lib/machines/machine-storage';
import { ALL_WORKSPACES, WORKSPACE_PARAM, isInWorkspace } from './workspace-selection';
import { workspaceCardOrder, workspaceChoices, type AgentsWorkspaceSelector } from '@/lib/agents-workspace-selector';
import { WorkspaceDock } from './workspace-dock';
import { useSelectorMask } from './canvas-selector-mask';
import { useAgentsTopRightInset } from './agents-widget-rails';
import { AGENTS_SWITCH_HEIGHT_VAR } from './agents-view-selector';
import { dragsAtOnce, touchPress, zoomTakes } from './canvas-touch-press';

import { AGENTS_STRUCTURE_CHANGED_EVENT, AgentsOrganizationContext } from '@/lib/agents-actions';
import { sharedGet } from '@/lib/shared-read';

type LiveAgent = {
  name: string;
  display_name?: string | null;
  main?: boolean;
  kind?: string;
  role?: string | null;
  backend?: string | null;
  model?: string;
  /** The thinking level (`config.reasoningEffort`), kept or dropped when the card changes the model. */
  reasoning_effort?: string | null;
  project?: string | null;
  reports_to?: string | null;
  emoji?: string | null;
  color?: string | null;
  icon_url?: string | null;
  /** Mascot look and picked head (`config.look`, `config.avatar`), read by `graphNodeFace`. */
  look?: unknown;
  avatar?: unknown;
  ephemeral?: boolean;
};

/** A pole (workspace) as GET /api/workspaces returns it. */
export type PoleRecord = {
  slug: string;
  name: string;
  color: string | null;
  lead_agent: string | null;
  projects: string[];
};

/** What the node menu needs to offer folding a node. */
export type FoldInfo = { folded: boolean; hidden: number };

function kfmt(n: number) {
  return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
}


/**
 * One icon button of the canvas's top-right controls, named by its title.
 * Unavailable, it stays focusable (aria-disabled rather than disabled) so
 * its title can still say why.
 */
function CanvasControl({ label, disabledReason = null, onClick, children }: {
  label: string;
  disabledReason?: string | null;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const off = disabledReason != null;
  // `aria-disabled`, not `disabled`: a disabled button takes no hover, and its tooltip says why it is off.
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={off ? undefined : onClick}
          aria-label={label}
          aria-disabled={off || undefined}
          className={cn(
            'flex size-9 items-center justify-center rounded-lg bg-card/90 text-muted-foreground shadow-elev-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            off ? 'cursor-not-allowed opacity-50' : 'hover:bg-card hover:text-foreground',
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>{disabledReason ?? label}</TooltipContent>
    </Tooltip>
  );
}

export function AgentsClient() {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<SVGSVGElement>(null);
  /** The canvas's unzoomed container, masked under the workspace selector, and the path that takes the pointer there. */
  const layerRef = useRef<HTMLDivElement>(null);
  const ringCanvasRef = useRef<HTMLCanvasElement>(null);
  const shieldRef = useRef<SVGPathElement>(null);
  /** The card of a node (`agents.node.card`), driven by the D3 node gestures. */
  const cardRef = useRef<NodeCardController | null>(null);
  /** Bridge between the workspace effect (which reacts to the switch) and
   *  the big D3 effect (which holds render/sim/layoutStar in closure). The
   *  big effect publishes its re-filter function here; the workspace effect
   *  calls it. */
  const redrawRef = useRef<(() => void) | null>(null);
  /** Same idea: the D3 closure publishes its zoom-to-fit function
   *  ("auto-fit") here, called by the floating button and after every
   *  re-layout (workspace switch, load, resize). */
  /** The canvas's camera and fold controls, published by the D3 closure. */
  const controlsRef = useRef<{ showAll: () => void; recenter: () => void; foldAll: () => void } | null>(null);
  /** What the fold-all control does next; null when no project has sub-agents to fold. */
  const [foldAllAction, setFoldAllAction] = useState<'fold' | 'unfold' | null>(null);
  /** The D3 closure's reveal of an agent, for the page's search (`useAgentsReveal`). */
  const revealRef = useRef<((id: string) => void) | null>(null);
  /** Current workspace read by the D3 closure (a ref, not React state, so
   *  it stays accessible from the big effect with `[]` deps). */
  const workspaceRef = useRef(ALL_WORKSPACES);
  /** `?project=` not framed yet ("Show the team" of a team pack): the next
   *  fit frames that project's agents instead, once they are drawn. */
  const projectParam = useSearchParams().get('project');
  const projectFocusRef = useRef<string | null>(null);
  const focusProjectRef = useRef<(() => boolean) | null>(null);
  useEffect(() => {
    projectFocusRef.current = projectParam?.toLowerCase() || null;
    focusProjectRef.current?.();
  }, [projectParam]);

  const { styles, selected: selectedStyle, entry: selectedEntry, selectStyle } = useCanvasStyleChoice();
  const Style = selectedEntry?.Component;
  const styleRef = useRef<AgentsCanvasStyle | null>(null);
  /** Key of the style on screen, read by the D3 closure: an arrangement keeps its hand-placed spots to itself. */
  const styleKeyRef = useRef<string | null>(null);
  styleKeyRef.current = selectedStyle?.key ?? null;
  const updateStyleRef = useRef<(() => void) | null>(null);
  const paintStyleRef = useRef<(() => void) | null>(null);
  const activateStyle = useCallback((style: AgentsCanvasStyle) => {
    styleRef.current = style;
    updateStyleRef.current?.();
    return () => {
      if (styleRef.current !== style) return;
      styleRef.current = null;
      // A replacement mounts in the same commit. Keep its layout if it arrived.
      queueMicrotask(() => { if (!styleRef.current) updateStyleRef.current?.(); });
    };
  }, []);

  // Stats panel removed from the navbar — we keep the computation (feeds
  // other potential derivatives and the missions polling) but the value is
  // no longer read.
  const [, setStats] = useState({ active: 0, events: 0, cost: 0 });
  const [agentNames, setAgentNames] = useState<string[]>([]);
  // What the hierarchy gestures work on — the same lists the graph was built
  // from, republished by every load().
  const [graphAgents, setGraphAgents] = useState<LiveAgent[]>([]);
  /** Lower-cased slugs of the daemon's projects, for the counts of the workspace selector. */
  const [graphProjects, setGraphProjects] = useState<string[]>([]);
  // When each project was last active, from the projects already loaded: the wheel's faces follow it.
  const [graphActivity, setGraphActivity] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [mainAgent, setMainAgent] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const [poleDialog, setPoleDialog] = useState<{ pole: PoleRecord | null; mode?: 'create-workspace' | 'rename-workspace' | 'color-workspace' } | null>(null);
  const [duplicateOf, setDuplicateOf] = useState<string | null>(null);
  const [renameOf, setRenameOf] = useState<string | null>(null);
  const organization = useContext(AgentsOrganizationContext);
  /** The page's bottom bar on a phone: the workspace chip and the canvas's menu entries go there, and no dock is painted. */
  const mobileBar = useAgentsMobileBar();
  const orgOpen = organization?.open ?? false;
  /** Nodes whose head is their mascot, published by every D3 join. */
  const [mascots, setMascots] = useState<GraphMascot[]>([]);
  /** Bridges from the D3 closure (drag end, right click) to React. */
  /** What a drop of `source` onto `target` would do, read while dragging to light the attach ring. */
  const planRef = useRef<((source: string, target: string) => DropPlan) | null>(null);
  /** Asks to confirm a canvas drop, then applies it; settles once the question is answered. */
  const confirmDropRef = useRef<((source: string, target: string) => Promise<void>) | null>(null);
  /** Tells why a drop onto `target` does nothing, when there is something to say. */
  const refuseDropRef = useRef<((source: string, target: string) => void) | null>(null);
  /** Project labels by key, published by every load(), for the drop sentences. */
  const projectLabelsRef = useRef<Map<string, string>>(new Map());
  /** Project names and colours by key, published by every load(), for a node's card. */
  const projectMetaRef = useRef<Map<string, { label: string; color: string | null }>>(new Map());
  /** Mission titles by id, published by the stats poll, for the state line of a node's card. */
  const missionTitlesRef = useRef<Map<string, string>>(new Map());
  const menuRef = useRef<((target: MenuTarget) => void) | null>(null);
  // Renaming or recolouring a workspace is the daemon's to accept: the Workspaces view offers it to the same accounts.
  const canManageWorkspaces = useCan('projects:manage') === true;
  /** The router, for the D3 closure's click: a chat opens without reloading the app. */
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  /** Folding, published by the D3 closure: state of a node, and its toggle. */
  const foldRef = useRef<{ info: (id: string) => FoldInfo | null; toggle: (id: string) => void } | null>(null);
  /** Hand-placed nodes, published by the D3 closure. */
  const pinRef = useRef<{ has: (id: string) => boolean; reset: (id: string) => void } | null>(null);
  // A card links to a specific filter. The bare canvas keeps the last manually selected filter.
  const requestedWorkspace = useSearchParams().get(WORKSPACE_PARAM);
  const [storedWorkspace, setStoredWorkspace] = useState(ALL_WORKSPACES);
  const [poles, setPoles] = useState<PoleRecord[]>([]);
  const [polesLoaded, setPolesLoaded] = useState(false);
  const selection = requestedWorkspace ?? storedWorkspace;
  /** The D3 effect publishes its reload here: page actions (new pole, moved
   *  agent) call it once the daemon has accepted the change. */
  const loadRef = useRef<(() => Promise<void>) | null>(null);
  const setWorkspace = useCallback((w: string) => {
    setStoredWorkspace(w);
    const storage = machineScopedStorage(window.localStorage);
    if (w === ALL_WORKSPACES) storage.removeItem('timon:workspace');
    else storage.setItem('timon:workspace', w);
    const url = new URL(window.location.href);
    if (url.searchParams.has(WORKSPACE_PARAM)) {
      if (w === ALL_WORKSPACES) url.searchParams.delete(WORKSPACE_PARAM);
      else url.searchParams.set(WORKSPACE_PARAM, w);
      window.history.replaceState(null, '', url);
    }
  }, []);
  useEffect(() => {
    const stored = machineScopedStorage(window.localStorage).getItem('timon:workspace');
    if (stored) setStoredWorkspace(stored);
  }, []);

  const hierarchy = useMemo(
    () => resolveHierarchy(graphAgents, poles, graphAgents.length ? mainAgent : null),
    [graphAgents, poles, mainAgent],
  );
  // An empty seat is a state of the page, not a gap to fill with a guess
  // (TIM-0143): it is said, and the eligible agents are offered.
  const seatCandidates = useMemo(
    () => (graphAgents.length && !mainAgent ? mainSeatCandidates(graphAgents) : null),
    [graphAgents, mainAgent],
  );
  const reload = useCallback(() => { void loadRef.current?.(); }, []);

  // What the workspace selector offers: every workspace, each one, and what belongs to none.
  const workspaceChoiceList = useMemo(() => workspaceChoices({
    agents: graphAgents, workspaces: poles, projects: graphProjects, lastActivity: graphActivity, hierarchy,
    labels: { all: i18n('agentsWheel.all'), unassigned: i18n('agentsViews.unassigned') },
  }), [graphAgents, poles, graphProjects, graphActivity, hierarchy]);
  // A remembered or linked filter that names nothing on offer any more shows everything.
  const workspace = polesLoaded && !workspaceChoiceList.some((choice) => choice.key === selection) ? ALL_WORKSPACES : selection;

  // The D3 closure reframes the selected zone; the rest of the constellation
  // stays as it is. Run it again once the workspace nodes have loaded.
  useEffect(() => {
    workspaceRef.current = workspace;
    redrawRef.current?.();
  }, [workspace, poles]);

  // One filter, whoever asks: the selector at the bottom, a workspace's menu, a card of the Workspaces view.
  const workspaceSelector = useMemo<AgentsWorkspaceSelector>(() => ({
    workspaces: workspaceChoiceList,
    active: workspace,
    select: (key) => { if (workspaceChoiceList.some((choice) => choice.key === key)) setWorkspace(key); },
    canManage: canManageWorkspaces,
    create: () => { if (canManageWorkspaces) setPoleDialog({ pole: null, mode: 'create-workspace' }); },
    edit: (key) => {
      const pole = poles.find((candidate) => candidate.slug === key);
      if (canManageWorkspaces && pole) setPoleDialog({ pole });
    },
  }), [workspaceChoiceList, workspace, setWorkspace, canManageWorkspaces, poles]);

  /** Runs a move, then offers to undo it from the confirmation toast. */
  const runMove = useCallback(
    async (message: string, run: () => Promise<{ error: string | null; undo?: () => Promise<string | null> }>) => {
      const { error, undo } = await run();
      reload();
      if (error) {
        toast.error(i18n('agentsPage.actionFailed', { error }));
        return;
      }
      toast.success(message, undo ? {
        action: {
          label: i18n('agentsPage.undo'),
          onClick: () => {
            void undo().then((failed) => {
              reload();
              if (failed) toast.error(i18n('agentsPage.actionFailed', { error: failed }));
              else toast(i18n('agentsPage.undone'));
            });
          },
        },
      } : undefined);
    },
    [reload],
  );

  const snapshotOf = useCallback((agent: string): MoveSnapshot => {
    const a = graphAgents.find((x) => x.name === agent);
    const project = a?.project?.toLowerCase();
    const slug = project ? hierarchy.workspaceOfProject.get(project) : undefined;
    return {
      reportsTo: a?.reports_to ?? null,
      projectPole: slug ? poles.find((p) => p.slug === slug)?.name ?? null : null,
      project: a?.project ?? null,
    };
  }, [graphAgents, hierarchy, poles]);

  const projectLabel = useCallback((key: string) => projectLabelsRef.current.get(key.toLowerCase()) ?? key, []);
  /** How a sentence names an agent: the name people read, from the list the graph was built from. */
  const agentName = useCallback((name: string) => {
    const a = graphAgents.find((x) => x.name === name);
    return a ? agentLabel(a) : name;
  }, [graphAgents]);

  /** What a node's card says about its agent; null for a workspace node, which is not one. */
  const describeNode = useCallback((id: string): NodeCardSubject | null => {
    const a = graphAgents.find((x) => x.name === id);
    const n = stateRef.current.nodes.find((x) => x.id === id);
    if (!a || !n || n.pole) return null;
    const state = liveStatesRef.current.get(id) ?? 'idle';
    const live = liveInfoRef.current.get(id);
    const key = a.project?.toLowerCase() ?? null;
    const project = key ? projectMetaRef.current.get(key) : undefined;
    const pole = n.workspace ? poles.find((p) => p.slug === n.workspace) : undefined;
    return {
      agent: {
        name: a.name,
        label: agentLabel(a),
        role: a.role ?? null,
        backend: a.backend ?? null,
        model: a.model ?? null,
        main: a.name === mainAgent,
        project: a.project && key ? { key, label: project?.label ?? a.project, color: project?.color ?? null } : null,
        workspace: pole ? { slug: pole.slug, label: pole.name, color: pole.color } : null,
        state,
        mission: state !== 'idle' && live ? { id: live.mission_id, title: missionTitlesRef.current.get(live.mission_id) || null } : null,
        face: { emoji: a.emoji ?? null, color: a.color ?? null, iconUrl: n.face?.iconUrl ?? a.icon_url ?? null, look: a.look, avatar: a.avatar },
      },
      reasoningEffort: a.reasoning_effort ?? null,
    };
  }, [graphAgents, poles, mainAgent]);

  const runPlan = useCallback((plan: DropPlan) => {
    if (plan.kind === 'none') {
      const refusal = dropRefusalText(plan);
      if (refusal) toast.info(refusal);
      return;
    }
    const before = snapshotOf(plan.agent);
    void runMove(dropDoneText(plan, projectLabel, agentName), () => applyPlan(plan, before));
  }, [runMove, snapshotOf, projectLabel, agentName]);

  /** Hands an agent back to its default manager (no explicit reports_to). */
  const resetManager = useCallback((agent: string) => {
    const before = snapshotOf(agent);
    if (!before.reportsTo) return;
    void runMove(i18n('agentsPage.movedDefault', { agent: agentName(agent) }), async () => ({
      error: await setReportsTo(agent, null),
      undo: () => setReportsTo(agent, before.reportsTo),
    }));
  }, [runMove, snapshotOf, agentName]);

  const onDrop = useCallback((source: string, target: string) => {
    if (target === ORG_ROOT) { resetManager(source); return; }
    runPlan(planDrop(source, target, graphAgents, poles, hierarchy));
  }, [graphAgents, poles, hierarchy, runPlan, resetManager]);

  const onReportsTo = useCallback((agent: string, manager: string | null) => {
    if (manager === null) resetManager(agent);
    else runPlan({ kind: 'reportsTo', agent, manager });
  }, [resetManager, runPlan]);

  const onMovePole = useCallback((agent: string, project: string, pole: PoleRecord | null) => {
    if (pole) {
      const a = graphAgents.find((x) => x.name === agent);
      runPlan({ kind: 'moveProject', agent, project, pole, clearReportsTo: !!a?.reports_to });
      return;
    }
    const before = snapshotOf(agent);
    if (!before.projectPole) return;
    void runMove(i18n('agentsPage.removedProject', { project }), async () => ({
      error: await setProjectPole(project, null),
      undo: () => setProjectPole(project, before.projectPole),
    }));
  }, [graphAgents, runPlan, runMove, snapshotOf]);

  // A drop on the canvas asks first, in the words of the change; the
  // Organization tree, a precise list, applies at once with its undo toast.
  const planFor = useCallback(
    (source: string, target: string) => planDrop(source, target, graphAgents, poles, hierarchy),
    [graphAgents, poles, hierarchy],
  );
  const confirmDrop = useCallback(async (source: string, target: string) => {
    const plan = planFor(source, target);
    if (plan.kind === 'none') { runPlan(plan); return; }
    const yes = await confirmAction({
      title: dropConfirmText(plan, snapshotOf(plan.agent), projectLabel, agentName),
      confirmLabel: i18n('agentsPage.confirmApply'),
    });
    if (yes) runPlan(plan);
  }, [planFor, runPlan, snapshotOf, projectLabel, agentName]);

  useEffect(() => {
    planRef.current = planFor;
    confirmDropRef.current = confirmDrop;
    refuseDropRef.current = (source, target) => {
      const plan = planFor(source, target);
      if (plan.kind === 'none') runPlan(plan);
    };
    menuRef.current = setMenu;
  }, [planFor, confirmDrop, runPlan]);

  // The D3 simulation lives in a ref so React renders don't recreate it.
  const stateRef = useRef<{
    nodes: Node[];
    links: GraphLink[];
    totalEvents: number;
    totalCost: number;
    filter: string;
  }>({
    nodes: [],
    links: [],
    totalEvents: 0,
    totalCost: 0,
    filter: '',
  });

  // Live agent-state mirror: poll /api/ui/agents/active and stamp a
  // `data-state` attribute on each matching <g.node>. The CSS rules below
  // pick that up to colour the pulse-ring / status-dot the same way the
  // chat topbar strip does, so the canvas reflects "thinking / needs you
  // / done" without bespoke per-event animations. Idle agents get the
  // attribute cleared, falling back to the legacy styling.
  // Hidden agent → the folded node that stands for it (cf. applyFilter), so
  // an agent working under a fold still lights the bubble that hides it.
  const hiddenOwnerRef = useRef<Map<string, string>>(new Map());
  const liveStatesRef = useRef<Map<string, ActiveState>>(new Map());
  // Fine state per agent (finished turn / open / cut), for the small dot on a node.
  const liveInfoRef = useRef<Map<string, ActiveAgent>>(new Map());
  // Repaints from the last poll; applyFilter calls it after a fold change
  // rather than leaving the bubble stale until the next 4 s tick.
  const paintStatesRef = useRef<() => void>(() => {});
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    function paint() {
      const svgEl = stageRef.current;
      if (!svgEl) return;
      const shown = foldedStates(liveStatesRef.current, hiddenOwnerRef.current);
      const nodes = svgEl.querySelectorAll<SVGGElement>('g.node[data-id]');
      nodes.forEach((g) => {
        const id = g.getAttribute('data-id');
        if (!id) return;
        // Written only on change: every write re-styles the graph, and
        // this runs every 4 s on every node.
        const s = shown.get(id) ?? null;
        if (g.getAttribute('data-state') !== s) {
          if (s) g.setAttribute('data-state', s);
          else g.removeAttribute('data-state');
        }
        // The ring above says "working"; this dot says what the others are —
        // a live process whose turn ended, an open mission, a cut one.
        const info = liveInfoRef.current.get(id);
        const fine = info?.liveness === 'turn_done' || info?.liveness === 'open' || info?.liveness === 'interrupted' ? info.liveness : null;
        if (g.getAttribute('data-liveness') !== fine) {
          if (fine && info) {
            g.setAttribute('data-liveness', fine);
            const tip = g.querySelector('.liveness-dot title');
            if (tip) {
              tip.textContent = [
                i18n(`missionLiveness.${fine}`) + ' — ' + livenessHint({ liveness: fine, interrupted_reason: info.interrupted_reason ?? null }),
                info.pending_messages ? i18n('missionLiveness.pendingMessages', { count: info.pending_messages }) : '',
                info.open_deliveries ? i18n('missionLiveness.openDeliveries', { count: info.open_deliveries }) : '',
              ].filter(Boolean).join(' · ');
            }
          } else g.removeAttribute('data-liveness');
        }
        const ring = g.querySelector('.pulse-ring');
        if (ring) {
          // The poll is the only judge: a turn that ended (`idle`) or a
          // mission gone from the list puts the ring out, not only `done`.
          const on = pulseRingLit(s);
          if (ring.classList.contains('on') !== on) ring.classList.toggle('on', on);
        }
      });
      paintStyleRef.current?.();
    }
    paintStatesRef.current = paint;

    async function refresh() {
      try {
        const r = await fetch('/api/ui/agents/active', { cache: 'no-store' });
        if (!r.ok) return;
        const j = (await r.json()) as { agents: ActiveAgent[] };
        if (cancelled) return;
        liveStatesRef.current = new Map(j.agents.map((a) => [a.name, a.state]));
        liveInfoRef.current = new Map(j.agents.map((a) => [a.name, a]));
        paint();
      } catch { /* ignore */ }
    }
    refresh();
    timer = setInterval(refresh, 4000);
    const stopStateEvents = onAgentStateEvent(() => { void refresh(); });
    return () => {
      cancelled = true;
      paintStatesRef.current = () => {};
      if (timer) clearInterval(timer);
      stopStateEvents();
    };
  }, []);

  useEffect(() => {
    const svgEl = stageRef.current;
    const ringCanvas = ringCanvasRef.current;
    if (!svgEl || !ringCanvas) return;
    const state = stateRef.current;
    let disposed = false;
    let activeStyle = styleRef.current;
    let sceneLayout: AgentsCanvasLayout | null = null;
    let workspaces: AgentsCanvasScene['workspaces'] = [];
    let projects: AgentsCanvasScene['projects'] = [];

    // `state.nodes` / `state.links` = master (everything that exists, fed
    // by the loader + refreshNodeStats). `viewNodes` / `viewLinks` = the
    // subset actually rendered and simulated, derived from the master
    // according to the current workspace. render() / layoutStar() / the
    // simulation operate on the VIEW; the master remains the global source
    // of truth.
    let viewNodes: Node[] = [];
    let viewLinks: GraphLink[] = [];
    // Constellation frames of the last layout (cf. layoutStar).
    let frames: Map<string, Frame> | null = null;
    const layoutKeys = new Map<string, string>();
    // Timer for the deferred auto-fit (cf. applyFilter).
    let fitTimer: number | null = null;
    // The agent the daemon flags as main when the list lands — never the
    // `_main` literal, which onboarding renames away. `null` is an empty seat:
    // no node is drawn as main and nobody is hung under a stand-in (TIM-0143).
    let mainName: string | null = null;
    // Agents that report to nobody, from the last load. With an empty seat the
    // real root is one of them, not the main node, and must not start folded.
    let rootAgents = new Set<string>();
    // Agents of the previous load: one that appears later is revealed, never left under a fold.
    let knownAgents: Set<string> | null = null;

    const svg = d3.select(svgEl);
    // The style mounted before this effect ran: its node cursor is set here, later changes in updateStyleRef.
    svg.classed('nodes-held', holdsNodesStill(activeStyle));
    let labelsOff = false;
    const viewport = svg.select<SVGGElement>('#viewport');
    const surfaces = viewport.select<SVGGElement>('#surfaces').node();
    const halos = workspaceHaloLayer(viewport.select<SVGGElement>('#halos'));
    // Painted under the SVG with the transform the SVG shows (cf. paintZoom), held still while a finger moves the canvas.
    const circleRing = circleRingLayer(ringCanvas, { view: () => committed, paused: () => svgEl.classList.contains('gesturing') });
    // The Circle's glide (cf. holdOnSpots), declared before anything lays the graph out.
    const GLIDE_MS = 480;
    // After a node carried on the Circle is home: the time its sub-tree gets to catch up on the anchors.
    const TRAIL_SETTLE_MS = 450;
    let glide: d3.Timer | null = null;
    /** Some node is held by the Circle (fx/fy set by holdOnSpots). */
    let holding = false;
    const gLinks = viewport.select<SVGGElement>('#links');
    const gFlows = viewport.select<SVGGElement>('#flows');
    const gNodes = viewport.select<SVGGElement>('#nodes');

    // Pan / pinch-zoom: D3 zoom on the SVG, applied to the viewport group.
    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.12, 6])
      // A lone finger on a node drags the node, never the canvas (cf. zoomTakes).
      .filter((e: Event) => zoomTakes(e, (target) => target instanceof Element && !!target.closest('g.node')))
      // A finger's pan or pinch holds the canvas's own animations still (cf. `.gesturing`).
      .on('start', (e) => { if ((e.sourceEvent as Event | null)?.type.startsWith('touch')) svg.classed('gesturing', true); })
      .on('end', () => { if (!svgEl.querySelector('g.node.lifted')) svg.classed('gesturing', false); })
      .on('zoom', (e) => {
        target = e.transform;
        // A wheel gesture is scaled by the compositor and the graph redrawn
        // once it pauses; anything else (a pan, a fit transition) is drawn
        // at most once per frame. Redrawing the SVG — every caption, every
        // gradient — at each wheel notch was what made zooming crawl.
        const wheel = (e.sourceEvent as Event | null)?.type === 'wheel';
        if (settleTimer != null) window.clearTimeout(settleTimer);
        settleTimer = wheel ? window.setTimeout(() => { settleTimer = null; paintZoom(false); }, 120) : null;
        if (frame) cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => paintZoom(wheel));
      });
    // Transform drawn into the SVG, and the one d3-zoom asks for.
    let committed = d3.zoomIdentity;
    let target = d3.zoomIdentity;
    let frame = 0;
    let settleTimer: number | null = null;
    const stageEl = svgEl.parentElement as HTMLElement;
    function paintZoom(fast: boolean) {
      frame = 0;
      if (fast) {
        // The stage layer shows `target` by scaling what `committed` drew.
        const kr = target.k / committed.k;
        stageEl.style.transform = `translate(${target.x - kr * committed.x}px, ${target.y - kr * committed.y}px) scale(${kr})`;
        return;
      }
      stageEl.style.transform = '';
      viewport.attr('transform', target.toString());
      committed = target;
      circleRing.moved();
      // Zoomed out, the names are unreadable anyway: they only come back
      // on hover (pole names excepted), which declutters the whole graph.
      // Written only when the threshold is crossed: rewriting the class on
      // every frame re-styled the whole graph each time.
      const off = target.k < 0.6;
      if (off !== labelsOff) {
        labelsOff = off;
        svg.classed('labels-off', off);
      }
    }
    svg.call(zoom);

    // The stage's frame is `fixed inset-0`: the window alone, the page's
    // island in the island workspace (§1), where `fixed` resolves against
    // the island. Its size, not the window's, is the room the graph has.
    const frameEl = svgEl.parentElement ?? svgEl;
    const frameSize = () => ({ w: frameEl.clientWidth || window.innerWidth, h: frameEl.clientHeight || window.innerHeight });
    let W = frameSize().w;
    let H = frameSize().h;
    const consoleH = 200;
    // Read on the stage, not the document root: the island workspace sets
    // them to 0 for what it holds — no nav rail, no top bar in an island.
    const chromeVar = (name: string, fallback: number) => {
      const n = parseInt(getComputedStyle(frameEl).getPropertyValue(name), 10);
      return Number.isFinite(n) ? n : fallback;
    };
    // Actual TopBar height (fixed, overlaid on the canvas), read live from
    // the CSS variable published by components/topbar.tsx — the active
    // agents row makes it vary, so a fixed number regularly underestimated
    // the occupied space and let fitNodes() wedge nodes under the header
    // (e.g. a .main agent's avatar clipped at the top of the screen).
    // The view selector floats under it, at the top of the canvas: its room is published with it.
    const topInset = () => chromeVar('--timon-topbar-h', 72) + 16 + chromeVar(AGENTS_SWITCH_HEIGHT_VAR, 0);
    // How high something painted over the foot of the stage stands above its bottom edge: 0 when it is not painted.
    const riseOf = (selector: string) => {
      // The page's own buttons stand beside the canvas, in the page's box: the whole page is looked through.
      const scope: ParentNode | undefined = rootRef.current?.closest('[data-agents-page]') ?? rootRef.current ?? undefined;
      const box = scope?.querySelector(selector)?.getBoundingClientRect();
      if (!box || box.height <= 0) return 0;
      return Math.max(0, frameEl.getBoundingClientRect().bottom - box.top);
    };
    // How high the workspace selector stands above the bottom of the stage: read live, it is lowered and raised, and climbs above the bottom row.
    const selectorRise = () => riseOf('[data-agents-workspace-dock]');
    // What stands at the bottom left and the page's buttons, as they stand now: they stack on a narrow page.
    const bottomRowRise = () => Math.max(
      riseOf('[data-agents-mobile-bar]'),
      riseOf('[data-agents-bottom-left]'),
      riseOf('[data-agents-actions-trigger]'),
      riseOf('[data-agents-help-trigger]'),
    );
    // Sizes for the stage's room: smaller discs on a phone, the desktop's
    // lengths kept (cf. canvas-density). Read live: a resize can cross the breakpoint.
    const densityNow = () => canvasDensity(W);
    const layoutScale = () => densityNow().spread;

    // Pole hub: the agent leading a pole, or the grouping node of a pole
    // without one. Heavier anchor and charge.
    const isHub = (d: Node) => !!d.hubOf || !!d.pole;

    // Only the orchestrators show by default: the main agent, the pole hubs
    // and any other root stay open, every other agent with sub-agents starts
    // folded.
    const foldedByDefault = (d: Node) => !d.isMain && !isHub(d) && !rootAgents.has(d.id);
    let foldOverrides = parseFoldOverrides(machineScopedStorage(window.localStorage).getItem(FOLD_STORAGE_KEY));
    const isFolded = (d: Node) => foldOverrides.get(d.id) ?? foldedByDefault(d);
    let foldParents = new Set<string>();
    // What "fold every project" acts on: every agent with sub-agents. The main
    // agent and the workspace hubs stay open, or whole workspaces would vanish.
    const foldable = () => state.nodes.filter((n) => foldParents.has(n.id) && !n.isMain && !isHub(n));

    const anchorX = (d: Node) => d.tx ?? W / 2;
    const anchorY = (d: Node) => d.ty ?? (H - consoleH) / 2 + 16;
    const sim = d3
      .forceSimulation<Node>(viewNodes)
      .force(
        'link',
        d3
          .forceLink<Node, GraphLink>(viewLinks)
          .id((d) => d.id)
          // Rest length = the seed distance (cf. layoutStar), so link and
          // anchor pull toward the SAME target and nothing fights the layout.
          .distance((l) => (typeof l.target === 'string' ? null : l.target.rest) ?? 130 * layoutScale())
          .strength(() => activeStyle?.precise ? 0 : 0.6),
      )
      .force(
        'charge',
        // Weak and short-ranged: the seed already spaces everything, charge
        // only adds a little organic give around it.
        d3.forceManyBody<Node>().strength((d) => activeStyle?.precise ? 0 : d.isMain || isHub(d) ? -260 : -120).distanceMax(260),
      )
      .force(
        'collide',
        // A sub-agent's radius matches FAN_CLAIM (graph-layout.ts), or the
        // collision would push a fan back out to its old length.
        d3.forceCollide<Node>().radius((d) => activeStyle?.precise ? 0 : (d.isMain ? 70 : isHub(d) ? 62 : FAN_CLAIM) * layoutScale()),
      )
      // Anchor: each node has a target (tx,ty) set by layoutStar(), which
      // already guarantees the spacing; the spring is firm enough that the
      // forces only wobble around it (a dragged node pulls its neighbours,
      // then everyone settles back). No centering force: the seed places the
      // largest constellation at the centre itself.
      .force(
        'anchorX',
        d3
          .forceX<Node>(anchorX)
          .strength((d) => (d.isMain || isHub(d) ? 0.45 : 0.35)),
      )
      .force(
        'anchorY',
        d3
          .forceY<Node>(anchorY)
          .strength((d) => (d.isMain || isHub(d) ? 0.45 : 0.35)),
      )
      .alphaDecay(0.04)
      // The seed already places everything: stop once the give around it is
      // imperceptible rather than ticking on for another second.
      .alphaMin(0.01);

    // ── INTER-BRANCH repulsion: clusters (lead + its sub-agents) repel one
    //    another so they never overlap → their links don't cross. INSIDE a
    //    cluster, nothing is repelled: link + charge keep the cohesion, so
    //    dragging a node does pull its neighbors along (no stiffening).
    //    O(n²), ~100 nodes on a busy install.
    let repelNodes: Node[] = [];
    function branchRepel(alpha: number) {
      if (activeStyle?.precise) return;
      const minSep = 118 * layoutScale(); // min gap between 2 nodes of different branches
      const n = repelNodes.length;
      for (let i = 0; i < n; i++) {
        const a = repelNodes[i];
        if (!a) continue;
        const ax = a.x ?? 0;
        const ay = a.y ?? 0;
        for (let j = i + 1; j < n; j++) {
          const b = repelNodes[j];
          if (!b) continue;
          // Same branch → let link/charge do their job; we only repel
          // nodes belonging to different clusters.
          if (a.branch && b.branch && a.branch === b.branch) continue;
          let dx = (b.x ?? 0) - ax;
          let dy = (b.y ?? 0) - ay;
          let d = Math.sqrt(dx * dx + dy * dy);
          if (d < 1e-6) {
            dx = (j - i) * 0.5;
            dy = 0;
            d = Math.abs(dx) || 1;
          }
          if (d < minSep) {
            const push = ((minSep - d) / d) * alpha * 0.5;
            const ox = dx * push;
            const oy = dy * push;
            // `_main` is the hub: we don't push it (centered elsewhere).
            if (!a.isMain) {
              a.x = ax - ox;
              a.y = ay - oy;
            }
            if (!b.isMain) {
              b.x = (b.x ?? 0) + ox;
              b.y = (b.y ?? 0) + oy;
            }
          }
        }
      }
    }
    branchRepel.initialize = (nodes: Node[]) => {
      repelNodes = nodes;
    };
    sim.force('branchRepel', branchRepel);

    function cssEscape(s: string) {
      return typeof CSS !== 'undefined' && CSS.escape
        ? CSS.escape(s)
        : s.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
    }

    // Nodes whose ring paintActive last lit, so a fold change can put out
    // the ones a hidden agent no longer lights.
    const litNodes = new Set<string>();
    function paintActive(id: string) {
      const n = state.nodes.find((x) => x.id === id);
      if (!n) return;
      const sel = gNodes.select<SVGGElement>(`g.node[data-id="${cssEscape(id)}"]`);
      if (sel.empty()) return;
      const owner = hiddenOwnerRef.current;
      const on = !!n.active || state.nodes.some((x) => x.active && owner.get(x.id) === id);
      const ring = sel.select('.pulse-ring');
      if (on) {
        litNodes.add(id);
        const rStart = n.isMain ? 34 : 22;
        const rEnd = n.isMain ? 70 : 50;
        ring
          .style('--r-start', rStart + 'px')
          .style('--r-end', rEnd + 'px')
          .attr('r', rEnd)
          .classed('on', true);
        sel.select('.halo').attr('opacity', n.isMain ? 0.95 : 0.8);
      } else {
        litNodes.delete(id);
        ring.classed('on', false).attr('r', n.isMain ? 34 : 22);
        sel.select('.halo').attr('opacity', n.isMain ? 0.8 : 0.35);
      }
    }
    function repaintActive() {
      const owner = hiddenOwnerRef.current;
      const ids = new Set(litNodes);
      state.nodes.forEach((x) => { if (x.active) ids.add(owner.get(x.id) ?? x.id); });
      ids.forEach(paintActive);
    }


    // Recomputes the VIEW from the master + current workspace, then
    // re-layouts and re-renders. render()'s data-join removes (exit) the
    // filtered-out nodes and re-adds (enter) the ones coming back; the
    // simulation only runs on the view. No SVG teardown → the tick/zoom
    // handlers (bound once on persistent groups) stay intact, and the drag
    // listeners of removed nodes leave with their <g> via exit().remove().
    // Semantics: `_main` always visible; a node with no workspace is only
    // visible in "all". ALL nodes are NOW always rendered: the workspace
    // toggle no longer hides them (the old `isVisible`), it reframes the
    // camera on the workspace's zone (cf. focusWorkspace). A node with no
    // workspace stays visible whatever the selection.
    function applyFilter(refit = true) {
      const byId = new Map(state.nodes.map((n) => [n.id, n]));
      const fold = foldView(
        state.nodes.map((n) => n.id),
        state.links.map((l) => ({ source: nodeId(l.source), target: nodeId(l.target) })),
        (id) => { const n = byId.get(id); return !!n && isFolded(n); },
      );
      foldParents = fold.parents;
      hiddenOwnerRef.current = fold.hiddenOwner;
      const shown = foldable().filter((n) => !fold.hidden.has(n.id));
      setFoldAllAction(!shown.length ? null : shown.some((n) => !isFolded(n)) ? 'fold' : 'unfold');
      viewNodes = state.nodes.filter((n) => !fold.hidden.has(n.id));
      viewNodes.forEach((n) => { n.hiddenBelow = fold.hiddenBelow.get(n.id) ?? 0; });
      const visibleIds = new Set(viewNodes.map((n) => n.id));
      viewLinks = state.links.filter((l) => {
        return visibleIds.has(nodeId(l.source)) && visibleIds.has(nodeId(l.target));
      });
      layoutStar();
      render();
      repaintActive();
      paintStatesRef.current();
      // After an edit made on this page the camera stays where the user is,
      // unless a project asked for by the URL is still waiting for its agents.
      if (refit) scheduleFit();
      else if (projectFocusRef.current) window.setTimeout(() => { if (!disposed) focusProject(); }, 750);
    }

    function scheduleFit(animate = true, delay = 750) {
      // Reframes the view AFTER the forces have settled (otherwise we'd
      // frame the tight seed, then the constellation would spread and
      // overflow). Deferred + deduplicated via fitTimer. In "all" → global
      // fit; otherwise we (re)focus the current workspace's zone.
      if (fitTimer != null) window.clearTimeout(fitTimer);
      fitTimer = window.setTimeout(() => {
        fitTimer = null;
        if (focusProject()) return;
        if (workspaceRef.current === ALL_WORKSPACES) fitToView(animate);
        else focusWorkspace(animate);
      }, delay);
    }

    // ─── drag: push, attach ring, confirmation ───
    // A drag reads the board as it stood when it began (`base`): targets are
    // found there, and what it pushes moves from there, so a pushed node
    // never runs away from the pointer looking for it.
    type Region = ReturnType<typeof positionedRegions>[number];
    /** A node target keeps its node: the ring follows it where the forces hold it. */
    type Candidate = { id: string; ring: AttachRing; node?: Node };
    type DragSession = {
      from: CanvasPoint;
      group: { n: Node; x: number; y: number }[];
      carried: Set<string>;
      base: Map<string, CanvasPoint>;
      regions: readonly Region[];
      /** Regions the dragged group carries, and everything inside them. */
      own: readonly CanvasBounds[];
      mover: PushShape[];
      bodies: { body: PushBody; nodes: Node[] }[];
      /** A leaf agent only attaches; a sub-tree, a plate or a zone also pushes. */
      pushing: boolean;
      pushes: Map<string, Offset>;
      candidate: Candidate | null;
      /** A target under the pointer whose plan is refused, said on release. */
      refused: string | null;
      /** Where a drop would put the agent, as the board stood when the drag began. */
      landing: HaloLanding;
    };
    let session: DragSession | null = null;
    /** How the last press on a node was made: a tap opens its card, a click its chat. */
    let lastPointer = 'mouse';
    /** The node's card is held shut while a node is dragged. */
    let cardHeld = false;
    const holdCard = () => { if (!cardHeld) { cardHeld = true; cardRef.current?.suspend(); } };
    let paintFrame = 0;
    const gRing = viewport.select<SVGGElement>('#attach-ring');

    function styleCollisions(): (node: Node) => CanvasCollisionShape | null {
      const collision = activeStyle?.collision?.bind(activeStyle);
      if (!collision) return () => null;
      const scene = canvasScene();
      const byId = new Map(scene.nodes.map((node) => [node.id, node]));
      let failed = false;
      return (d) => {
        const node = byId.get(d.id);
        if (!node || failed) return null;
        try {
          return collision(node, scene);
        } catch (error) {
          failed = true;
          console.error('[agents] canvas style collision failed', error);
          return null;
        }
      };
    }
    function footprint(d: Node, at: CanvasPoint, collision: CanvasCollisionShape | null): PushShape {
      if (collision?.kind === 'rect') return { kind: 'rect', x: at.x - collision.width / 2, y: at.y - collision.height / 2, width: collision.width, height: collision.height };
      // The disc and its caption below.
      return { kind: 'circle', x: at.x, y: at.y, r: collision?.kind === 'circle' ? collision.r : nodeGeometry(d.isMain, densityNow().node).footprint };
    }
    const boxOf = (bounds: CanvasBounds): PushShape => ({ kind: 'rect', ...bounds });
    const within = (outer: CanvasBounds, inner: CanvasBounds) => inner.x >= outer.x && inner.y >= outer.y
      && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
    const holds = (b: CanvasBounds, x: number, y: number) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height;

    function startSession(d: Node, from: CanvasPoint): DragSession {
      const parentOf = hierarchy();
      // The visible sub-tree follows through its anchors, not pinned to the
      // cursor: the springs lag behind and the branches stretch a little,
      // then catch up.
      const below = descendantsOf(d.id, parentOf);
      const group = viewNodes
        .filter((n) => below.has(n.id) && n.tx != null && n.ty != null)
        .map((n) => ({ n, x: n.tx!, y: n.ty! }));
      const carried = new Set([d.id, ...group.map((g) => g.n.id)]);
      const base = new Map(viewNodes.map((n) => [n.id, { x: n.tx ?? n.x ?? 0, y: n.ty ?? n.y ?? 0 }]));
      const regions = positionedRegions();
      const collision = styleCollisions();
      const shapeOf = (n: Node) => footprint(n, base.get(n.id)!, collision(n));
      const owners = new Map(regions.map((r) => [r, regionOwner(r)]));
      const ownRegions = regions.filter((r) => carried.has(owners.get(r) ?? '')).map((r) => r.bounds);
      const own = regions.map((r) => r.bounds).filter((b) => ownRegions.some((o) => within(o, b)));
      const rootOf = (id: string) => {
        const seen = new Set<string>();
        let cur = id;
        while (parentOf.has(cur) && !seen.has(cur)) { seen.add(cur); cur = parentOf.get(cur)!; }
        return cur;
      };
      // What gets pushed moves as a whole constellation, the way a pin moves
      // it: a root and its visible sub-tree, with the regions they anchor.
      const ownRoot = rootOf(d.id);
      const byRoot = new Map<string, Node[]>();
      for (const n of viewNodes) {
        if (carried.has(n.id)) continue;
        const root = rootOf(n.id);
        if (root === ownRoot) continue;
        byRoot.set(root, [...(byRoot.get(root) ?? []), n]);
      }
      const bodies = [...byRoot].map(([root, nodes]) => {
        const ids = new Set(nodes.map((n) => n.id));
        const shapes = [...nodes.map(shapeOf), ...regions.filter((r) => ids.has(owners.get(r) ?? '')).map((r) => boxOf(r.bounds))];
        return { body: { id: root, shapes }, nodes };
      });
      const mover = [...viewNodes.filter((n) => carried.has(n.id)).map(shapeOf), ...ownRegions.map(boxOf)];
      const byId = new Map(state.nodes.map((n) => [n.id, n]));
      const landing: HaloLanding = {
        workspaceOfProject: (project) => projects.find((p) => p.key === project)?.workspace ?? null,
        workspaceOf: sceneWorkspaceResolver(canvasScene()),
        anchored: (agent) => !!byId.get(agent)?.project || !!byId.get(agent)?.hubOf,
      };
      return {
        from, group, carried, base, regions, own, mover, bodies,
        // On the Circle the others hold their spots on the ring: nothing is pushed aside.
        pushing: !holding && (group.length > 0 || ownRegions.length > 0 || !!d.pole),
        pushes: new Map(), candidate: null, refused: null, landing,
      };
    }

    const ringOf = (n: Node, at: CanvasPoint) => nodeRing(at, nodeGeometry(n.isMain, densityNow().node).core);

    // The attach target under the pointer: the nearest node within a fixed
    // distance on screen, else the innermost region that takes a drop.
    function targetAt(s: DragSession, d: Node, x: number, y: number): Candidate | null {
      if (d.pole) return null;
      const reach = attachRadius(d3.zoomTransform(svgEl!).k);
      let best: Node | null = null;
      let bestD = reach;
      for (const n of viewNodes) {
        if (s.carried.has(n.id)) continue;
        const at = s.base.get(n.id);
        if (!at) continue;
        const dist = Math.hypot(at.x - x, at.y - y);
        if (dist < bestD) { bestD = dist; best = n; }
      }
      if (best) return { id: best.id, ring: ringOf(best, s.base.get(best.id)!), node: best };
      for (const region of [...s.regions].reverse()) {
        const { bounds } = region;
        if (!holds(bounds, x, y) || s.own.some((o) => within(o, bounds))) continue;
        const node = region.target ? viewNodes.find((n) => n.id === region.target) : null;
        // The node a region hands its drops to wears the ring, as when the pointer is on it.
        if (node && !s.carried.has(node.id)) return { id: node.id, ring: ringOf(node, s.base.get(node.id)!), node };
        if (!region.target && region.project) return { id: projectDropId(region.project), ring: regionRing(bounds) };
      }
      return null;
    }

    let ringKey: string | null = null;
    // Always a circle: a boxed ring around a round avatar read as a selection frame, not as a target.
    function showRing(candidate: Candidate | null) {
      const { node } = candidate ?? {};
      const ring = node?.x != null && node.y != null ? ringOf(node, { x: node.x, y: node.y }) : candidate?.ring;
      const key = candidate?.id ?? null;
      // Same target: the ring moves with it rather than restarting its pulse.
      if (key !== ringKey) {
        ringKey = key;
        gRing.selectAll('*').remove();
        if (ring) gRing.append('circle').attr('class', 'attach-ring');
      }
      if (!ring) return;
      gRing.select<SVGCircleElement>('.attach-ring').attr('cx', ring.x).attr('cy', ring.y).attr('r', ring.r);
    }

    // Pushed constellations aim at their base plus their push; a constellation
    // no longer pushed goes back to its base.
    function applyPushes(s: DragSession, next: Map<string, Offset>) {
      let changed = false;
      for (const { body, nodes } of s.bodies) {
        const before = s.pushes.get(body.id);
        const after = next.get(body.id);
        if (before?.dx === after?.dx && before?.dy === after?.dy) continue;
        changed = true;
        for (const n of nodes) {
          const at = s.base.get(n.id)!;
          n.tx = at.x + (after?.dx ?? 0);
          n.ty = at.y + (after?.dy ?? 0);
          snap(n);
        }
      }
      s.pushes = next;
      return changed;
    }
    function schedulePaint() {
      if (paintFrame) return;
      paintFrame = requestAnimationFrame(() => { paintFrame = 0; paintStyle(); });
    }
    // Bounded styles paint their regions where the nodes aim: the nodes go
    // there at once too, or a card would jump while its avatars glide behind.
    function snap(n: Node) {
      if (!activeStyle?.precise || n.tx == null || n.ty == null) return;
      n.x = n.tx;
      n.y = n.ty;
    }
    // Back to where they stood before the drag, pins and all.
    function restorePushed(s: DragSession) {
      for (const root of s.pushes.keys()) retarget(root);
      for (const { body, nodes } of s.bodies) if (s.pushes.has(body.id)) nodes.forEach(snap);
      s.pushes = new Map();
      renderer.tick();
    }
    // A move that stays keeps what it pushed aside: each pushed constellation
    // is pinned where it went, a pinned one included (its pin moves).
    function commitPushes(s: DragSession) {
      if (!s.pushes.size) return;
      for (const [root, o] of s.pushes) {
        const own = pins.get(root) ?? { dx: 0, dy: 0 };
        pins.set(root, { dx: own.dx + o.dx, dy: own.dy + o.dy });
      }
      savePins();
      for (const root of s.pushes.keys()) retarget(root);
      for (const { body, nodes } of s.bodies) if (s.pushes.has(body.id)) nodes.forEach(snap);
      s.pushes = new Map();
      renderer.tick();
    }

    // A finger on a node (cf. canvas-touch-press.ts): the node lifts once the
    // finger drifts past the slop, or after a long press, and follows it.
    // `pressed` is the node under that finger, `pressOffset` the gap between
    // where the finger landed and the node's centre.
    let pressed: { d: Node; el: SVGGElement } | null = null;
    let pressOffset: CanvasPoint = { x: 0, y: 0 };
    let lastTouch: { clientX: number; clientY: number } | null = null;
    const press = touchPress((clientX, clientY) => {
      const p = pressed;
      if (!p || session) { press.reset(); return; }
      const [px, py] = d3.pointer({ clientX, clientY }, gNodes.node());
      const x = p.d.x ?? px;
      const y = p.d.y ?? py;
      pressOffset = { x: x - px, y: y - py };
      beginDrag(p.d, { x, y });
      lift(p.d);
    });
    // The canvas's coordinates of a finger, with the gap the lift kept.
    const touchAt = (t: { clientX: number; clientY: number }): CanvasPoint => {
      const [x, y] = d3.pointer(t, gNodes.node());
      return { x: x + pressOffset.x, y: y + pressOffset.y };
    };
    const touchOf = (list: TouchList, id: number | null): Touch | null => {
      if (id == null) return null;
      for (let i = 0; i < list.length; i += 1) if (list[i]!.identifier === id) return list[i]!;
      return null;
    };

    function lift(d: Node) {
      holdCard();
      gNodes.selectAll<SVGGElement, Node>('g.node').classed('lifted', (n) => n === d);
      svg.classed('gesturing', true);
      navigator.vibrate?.(12);
      sim.alphaTarget(0.3).restart();
    }

    function beginDrag(d: Node, at: CanvasPoint) {
      d.fx = d.x;
      d.fy = d.y;
      session = startSession(d, at);
    }

    function moveDrag(d: Node, x: number, y: number) {
      const s = session;
      if (!s) return;
      const dx = x - s.from.x;
      const dy = y - s.from.y;
      if (Math.hypot(dx, dy) >= PIN_MIN_MOVE) holdCard();
      d.fx = x;
      d.fy = y;
      // The dragged node is held by fx/fy; its target only matters to the
      // regions it carries, which are painted where it aims.
      const at = s.own.length || activeStyle?.precise ? s.base.get(d.id) : undefined;
      if (at) { d.tx = at.x + dx; d.ty = at.y + dy; }
      // The sub-tree only gets new targets, as on main: its springs pull it
      // there late, so a quick gesture stretches the branches.
      for (const g of s.group) {
        g.n.tx = g.x + dx;
        g.n.ty = g.y + dy;
        // On the Circle the sub-tree leaves its spot for the drag: the anchors
        // pull it after the node, late, as the springs do on the free graph.
        if (holding) { g.n.fx = null; g.n.fy = null; } else snap(g.n);
      }
      const target = targetAt(s, d, x, y);
      const plan = target ? planRef.current?.(d.id, target.id) : undefined;
      const valid = target && plan?.kind !== 'none' ? target : null;
      s.candidate = valid;
      s.refused = target && !valid ? target.id : null;
      showRing(valid);
      // The ring says which node takes the drop, the halo which workspace the agent lands in.
      halos.amplify(valid && plan ? amplifiedWorkspace(plan, s.landing) : null);
      // Over a target the push holds off: what is under the pointer stays put.
      const pushes = s.pushing && !valid
        ? resolvePush(s.mover.map((shape) => ({ ...shape, x: shape.x + dx, y: shape.y + dy })), s.bodies.map((b) => b.body))
        : new Map<string, Offset>();
      const pushed = applyPushes(s, pushes);
      if (s.group.length || pushed || at) reaimAnchors(sim, anchorX, anchorY);
      if (activeStyle?.precise) renderer.tick();
      if (pushed || s.own.length) schedulePaint();
    }

    /** `cancelled`: the browser took the finger, nothing is kept. */
    function endDrag(d: Node, x: number, y: number, others: number, cancelled = false) {
      const s = session;
      session = null;
      if (cardHeld) { cardHeld = false; cardRef.current?.resume(); }
      if (!others) sim.alphaTarget(0);
      gNodes.selectAll<SVGGElement, Node>('g.node').classed('lifted', false);
      svg.classed('gesturing', false);
      showRing(null);
      halos.amplify(null);
      if (!s) return;
      d.fx = null;
      d.fy = null;
      // The Circle keeps every node on its ring: a drop on a target asks its
      // question, then the node glides back (a confirmed move re-lays the ring);
      // let go anywhere else, it glides back at once. Nothing is pinned.
      if (holding) {
        if (s.candidate && !cancelled) {
          d.fx = d.x = x;
          d.fy = d.y = y;
          void (confirmDropRef.current?.(d.id, s.candidate.id) ?? Promise.resolve()).finally(() => {
            retarget(d.id);
            backToSpots(d);
          });
        } else {
          if (s.refused && !cancelled) refuseDropRef.current?.(d.id, s.refused);
          retarget(d.id);
          backToSpots(d);
        }
        return;
      }
      const moved = !cancelled && Math.hypot(x - s.from.x, y - s.from.y) >= PIN_MIN_MOVE;
      if (s.candidate && !cancelled) {
        // Held where it was dropped until the question is answered,
        // then back to its place: a confirmed move re-lays it out.
        restorePushed(s);
        d.fx = x;
        d.fy = y;
        const release = () => {
          d.fx = null;
          d.fy = null;
          retarget(d.id);
          sim.alpha(0.3).restart();
        };
        void (confirmDropRef.current?.(d.id, s.candidate.id) ?? Promise.resolve()).finally(release);
      // Released in the open: a constellation root stays where it was
      // put, now and after a reload, its sub-tree with it.
      } else if (moved && !hierarchy().has(d.id)) {
        pinNode(d, x, y);
        commitPushes(s);
        restFromTargets();
        sim.force<d3.ForceLink<Node, GraphLink>>('link')!.links(viewLinks);
      // Anything else springs back under its parent: keeping it would
      // leave one very long branch.
      } else {
        if (s.refused && !cancelled) refuseDropRef.current?.(d.id, s.refused);
        restorePushed(s);
        retarget(d.id);
      }
      sim.alpha(0.3).restart();
      paintStyle();
    }

    function openNodeMenu(d: Node, x: number, y: number) {
      cardRef.current?.close();
      menuRef.current?.({ id: d.id, x, y });
    }

    function onPressStart(this: SVGGElement, e: TouchEvent, d: Node) {
      const t = e.changedTouches[0];
      if (!t) return;
      if (!press.start(t.identifier, t.clientX, t.clientY, e.touches.length)) return;
      pressed = { d, el: this };
      pressOffset = { x: 0, y: 0 };
      lastTouch = { clientX: t.clientX, clientY: t.clientY };
    }

    function onPressMove(e: TouchEvent) {
      const t = touchOf(e.changedTouches, press.finger);
      const p = pressed;
      if (!t || !p) return;
      lastTouch = { clientX: t.clientX, clientY: t.clientY };
      // The node has the finger, waiting or lifted: the canvas holds still under it.
      e.preventDefault();
      if (press.move(t.identifier, t.clientX, t.clientY, e.touches.length) !== 'drag') return;
      e.stopPropagation();
      const at = touchAt(t);
      moveDrag(p.d, at.x, at.y);
    }

    function onPressEnd(e: TouchEvent) {
      const t = touchOf(e.changedTouches, press.finger);
      const p = pressed;
      if (!t || !p) return;
      const at = touchAt(t);
      const end = press.end(t.identifier, t.clientX, t.clientY, e.type === 'touchcancel');
      pressed = null;
      lastTouch = null;
      if (end === 'tap' || end === null) return;
      if (end === 'hold') {
        // Held and let go where it was: the node's menu, as a right click.
        endDrag(p.d, at.x, at.y, 0, true);
        openNodeMenu(p.d, t.clientX, t.clientY);
        return;
      }
      endDrag(p.d, at.x, at.y, 0, end === 'cancel');
    }

    // A second finger anywhere drops the node's press, waiting or lifted (the
    // node springs back), and goes on to d3.zoom, which pinches with every
    // finger on the screen, the node's one included.
    const onCanvasTouch = (e: TouchEvent) => {
      if (press.phase == null || e.touches.length < 2) return;
      const p = pressed;
      const t = touchOf(e.touches, press.finger);
      const was = press.extraFinger();
      pressed = null;
      lastTouch = null;
      if (was === 'lifted' && p && t) {
        const at = touchAt(t);
        endDrag(p.d, at.x, at.y, 0, true);
      }
    };
    svgEl.addEventListener('touchstart', onCanvasTouch, { capture: true, passive: true });
    // A double tap on a node is two taps on its card, not a zoom.
    const zoomOnDoubleTap = svg.on('dblclick.zoom');
    if (zoomOnDoubleTap) {
      svg.on('dblclick.zoom', function (this: SVGSVGElement, e: Event, d: unknown) {
        if (e.type.startsWith('touch') && e.target instanceof Element && e.target.closest('g.node')) return;
        zoomOnDoubleTap.call(this, e, d);
      });
    }

    function bindNodes(ent: NodeSelection) {
      ent
        .call(
          d3
            .drag<SVGGElement, Node>()
            // The mouse and the pen drag at once; a finger is the press's, above.
            .filter((e: Event) => dragsAtOnce(e))
            // Stop zoom from interpreting a node drag as a canvas pan.
            .on('start', (e, d) => {
              e.sourceEvent?.stopPropagation();
              beginDrag(d, { x: e.x, y: e.y });
              if (!e.active) sim.alphaTarget(0.3).restart();
            })
            .on('drag', (e, d) => moveDrag(d, e.x, e.y))
            .on('end', (e, d) => endDrag(d, e.x, e.y, e.active)),
        )
        .on('touchstart.press', onPressStart)
        .on('touchmove.press', onPressMove, { passive: false })
        .on('touchend.press touchcancel.press', onPressEnd)
        // Reachable from the keyboard: Tab to a node, Enter for its chat,
        // Shift+F10 or the Menu key for its own menu.
        .attr('tabindex', 0)
        .attr('role', 'button')
        .attr('aria-label', (d) => nodeName(d))
        .on('keydown', function (e, d) {
          const key = e as KeyboardEvent;
          // Escape closes the node's card; Tab walks into it when it is open.
          if (key.key === 'Escape') cardRef.current?.close();
          if (key.key === 'Tab' && !key.shiftKey && cardRef.current?.enter(d.id)) { key.preventDefault(); return; }
          onNodeKey(key, this, {
            menu: (x, y) => { cardRef.current?.close(); menuRef.current?.({ id: d.id, x, y }); },
            open: () => { if (!d.pole) openChat(chatHref(d.id), routerRef.current); },
          });
        })
        // The card opens for a mouse resting on the node, never for a touch
        // (a tap opens it, below) nor while a button is held (a pan, a drag).
        .on('pointerenter', (e, d) => {
          const p = e as PointerEvent;
          if (p.pointerType === 'mouse' && p.buttons === 0) cardRef.current?.hover(d.id);
        })
        .on('pointerleave', (e, d) => { if ((e as PointerEvent).pointerType === 'mouse') cardRef.current?.leave(d.id); })
        .on('pointerdown', (e) => { lastPointer = (e as PointerEvent).pointerType; })
        .on('focus', function (_e, d) { if (this.matches(':focus-visible')) cardRef.current?.focus(d.id); })
        .on('blur', (e, d) => cardRef.current?.blur(d.id, (e as FocusEvent).relatedTarget))
        .on('contextmenu', (e, d) => {
          (e as MouseEvent).preventDefault();
          // Android's own long press: the finger's press decides, a lift or the menu on release.
          if (press.echoes()) return;
          openNodeMenu(d, (e as MouseEvent).clientX, (e as MouseEvent).clientY);
        })
        .on('click', (_e, d) => {
          // A pole without a lead is not an agent: nothing to chat with.
          if (d.pole) return;
          // The click some browsers send after a long press: the press already answered.
          if (press.echoes()) return;
          // A tap has no hover to show the card: it opens it, and the card opens the chat.
          if (lastPointer === 'touch' || lastPointer === 'pen') { cardRef.current?.tap(d.id); return; }
          openChat(chatHref(d.id), routerRef.current);
        });
    }

    const renderer = constellationRenderer({ gLinks, gFlows, gNodes, bindNodes, updateMascots: setMascots, toggleNodeFold, density: densityNow });
    // The nodes on screen by id, from the last render: the beams read their places at every frame.
    let viewById = new Map<string, Node>();
    const beams = beamLayer(viewport.select<SVGGElement>('#beams').node()!, {
      links: () => viewLinks,
      shownAs: (agent) => resolveShownNode(agent, viewById, hiddenOwnerRef.current, mainName),
      centre: (id) => {
        const n = viewById.get(id);
        return n?.x != null && n.y != null ? [n.x, n.y] : null;
      },
      radius: (id) => nodeGeometry(!!viewById.get(id)?.isMain, densityNow().node).ring,
      zoom: () => committed.k,
      linkPoints: renderer.linkPoints,
      linkElement: renderer.linkElement,
      gesturing: () => svgEl.classList.contains('gesturing'),
    });
    // A message between two agents sends its beams at once, rather than at the next poll.
    const stopMessages = sseOn('agent_message', (e) => {
      try {
        const body: unknown = JSON.parse(String(e.data));
        if (!body || typeof body !== 'object') return;
        const { fromAgent, toAgent } = body as { fromAgent?: unknown; toAgent?: unknown };
        if (typeof fromAgent === 'string' && typeof toAgent === 'string') beams.message(fromAgent, toAgent);
      } catch { /* not ours to read */ }
    });
    // Density the nodes were last drawn at: a resize across the breakpoint redraws them.
    let drawnDensity = densityNow();
    function render() {
      const scene = canvasScene();
      const workspaceOf = sceneWorkspaceResolver(scene);
      const colorOf = new Map(workspaces.map((workspace) => [workspace.key, workspace.color]));
      const density = densityNow();
      drawnDensity = density;
      const fixedLimit = activeStyle?.precise ? 12 : undefined;
      // On a phone a caption is cut to the room its neighbours leave, from where the layout puts them.
      const room = density.fitCaptions
        ? captionRoom(viewNodes.flatMap((n) => {
          const x = n.tx ?? n.x;
          const y = n.ty ?? n.y;
          return x == null || y == null ? [] : [{ id: n.id, x, y, isMain: n.isMain }];
        }), density)
        : null;
      const captionLimit = room
        ? (n: Node) => {
          const fits = room.get(n.id);
          return fits == null ? fixedLimit : Math.min(fits, fixedLimit ?? fits);
        }
        : fixedLimit;
      renderer.drawGraph(
        viewNodes, activeStyle?.showLinks === false ? [] : viewLinks, foldParents, captionLimit,
        emptyWorkspaces(scene, workspaceOf),
        (link) => linkTone(workspaceOf(nodeId(link.source)), workspaceOf(nodeId(link.target)), (key) => colorOf.get(key) ?? null),
        drawsElbowLinks(activeStyle),
      );
      haloMembers = new Map();
      for (const n of viewNodes) {
        const workspace = workspaceOf(n.id);
        if (workspace) haloMembers.set(workspace, [...(haloMembers.get(workspace) ?? []), n]);
      }
      updateHalos();
      sim.nodes(viewNodes);
      sim.force<d3.ForceLink<Node, GraphLink>>('link')!.links(viewLinks);
      sim.alpha(0.7).restart();
      viewById = new Map(viewNodes.map((n) => [n.id, n]));
      beams.refresh();
    }

    // The nodes on screen of each workspace, from the last render: a drag's halo reads their places at every tick.
    let haloMembers = new Map<string, Node[]>();
    function updateHalos() {
      halos.update(workspaces.map((workspace) => {
        const nodes = haloMembers.get(workspace.key) ?? [];
        return {
          key: workspace.key,
          color: workspace.color,
          hub: nodes.find((n) => n.id === workspace.target) ?? null,
          nodes,
        };
      }));
    }

    // Seed targets (tx,ty) from the radial layout (graph-layout.ts): one ring
    // per depth around each constellation's root, constellations packed side
    // by side. The forces only relax around these targets.
    // Hand-placed nodes (cf. graph-pins.ts). An arrangement neither reads
    // nor writes them: a node moved on the ring or the line stays moved
    // until the arrangement changes, and the constellation's spots are
    // still there when it comes back.
    const storedPins = () => (isArrangement(styleKeyRef.current) ? new Map<string, Offset>() : parsePins(machineScopedStorage(window.localStorage).getItem(PINS_STORAGE_KEY)));
    let pins = storedPins();
    // The whole hierarchy, folded parts included: a hidden node inherits its
    // ancestors' offsets when it comes back.
    function hierarchy() {
      return parentsOf(state.links.map((l) => ({ source: nodeId(l.source), target: nodeId(l.target) })));
    }
    // Re-aims a node and its visible sub-tree at seed + composed offsets.
    function retarget(id: string) {
      const parentOf = hierarchy();
      const ids = descendantsOf(id, parentOf).add(id);
      for (const n of viewNodes) {
        if (!ids.has(n.id) || n.seedX == null || n.seedY == null) continue;
        const o = totalOffset(n.id, parentOf, pins);
        n.tx = n.seedX + o.dx;
        n.ty = n.seedY + o.dy;
      }
      reaimAnchors(sim, anchorX, anchorY);
      paintStyle();
    }
    function savePins() {
      if (isArrangement(styleKeyRef.current)) return;
      const raw = serializePins(pins);
      if (raw) machineScopedStorage(window.localStorage).setItem(PINS_STORAGE_KEY, raw);
      else machineScopedStorage(window.localStorage).removeItem(PINS_STORAGE_KEY);
    }
    // A moved node's links rest at the distance it was given, or the link
    // force would keep pulling it back toward its computed place.
    function restFromTargets() {
      const byId = new Map(viewNodes.map((n) => [n.id, n]));
      for (const l of viewLinks) {
        const a = byId.get(nodeId(l.source));
        const b = byId.get(nodeId(l.target));
        if (a?.tx == null || a.ty == null || b?.tx == null || b.ty == null) continue;
        b.rest = Math.hypot(b.tx - a.tx, b.ty - a.ty);
      }
    }
    function pinNode(d: Node, x: number, y: number) {
      if (d.seedX == null || d.seedY == null) return;
      pins.set(d.id, ownOffsetAt(x, y, { x: d.seedX, y: d.seedY }, inheritedOffset(d.id, hierarchy(), pins)));
      savePins();
      retarget(d.id);
      restFromTargets();
      // Re-reads the rest lengths just changed.
      sim.force<d3.ForceLink<Node, GraphLink>>('link')!.links(viewLinks);
      // Settles the group on its new target instead of freezing mid-release.
      sim.alpha(0.3).restart();
    }
    function unpinNode(id: string) {
      const d = viewNodes.find((n) => n.id === id);
      if (!pins.delete(id)) return;
      savePins();
      if (!d) return;
      // Back under its parent; its sub-tree follows.
      retarget(id);
      restFromTargets();
      sim.force<d3.ForceLink<Node, GraphLink>>('link')!.links(viewLinks);
      sim.alpha(0.4).restart();
    }
    pinRef.current = { has: (id) => pins.has(id), reset: unpinNode };

    function canvasScene(): AgentsCanvasScene {
      return {
        nodes: state.nodes.map((node) => ({
          id: node.id,
          name: nodeName(node),
          kind: node.isMain ? 'main' : node.pole ? 'workspace' : 'agent',
          workspace: node.workspace ?? null,
          project: node.project?.toLowerCase() ?? null,
          state: liveStatesRef.current.get(node.id) ?? 'idle',
          hidden: hiddenOwnerRef.current.has(node.id),
          folded: foldParents.has(node.id) && isFolded(node),
          hiddenCount: node.hiddenBelow ?? 0,
          pinned: pins.has(node.id),
        })),
        links: state.links.map((l) => ({ source: nodeId(l.source), target: nodeId(l.target) })),
        workspaces,
        projects,
        workspace: workspaceRef.current === ALL_WORKSPACES ? null : workspaceRef.current,
      };
    }

    /**
     * The node a region moves with: its anchor, else the node it hands drops
     * to, else the first node laid out inside it. A pin, a drag or a push
     * moves that node, and the region with it.
     */
    function regionOwner(region: NonNullable<AgentsCanvasLayout['regions']>[number]): string | null {
      if (region.anchor) return region.anchor;
      if (region.target) return region.target;
      const { x, y, width, height } = region.bounds;
      return viewNodes.find((n) => n.seedX != null && n.seedY != null
        && n.seedX >= x && n.seedX <= x + width && n.seedY >= y && n.seedY <= y + height)?.id ?? null;
    }

    function positionedRegions() {
      const regions = sceneLayout?.regions ?? [];
      const offsets = new Map(viewNodes.map((node) => [
        node.id, { dx: (node.tx ?? 0) - (node.seedX ?? 0), dy: (node.ty ?? 0) - (node.seedY ?? 0) },
      ]));
      return regions.map((region) => {
        const owner = regionOwner(region);
        const offset = owner ? offsets.get(owner) : null;
        if (!offset?.dx && !offset?.dy) return region;
        const { bounds } = region;
        return { ...region, bounds: { ...bounds, x: bounds.x + offset.dx, y: bounds.y + offset.dy } };
      });
    }

    /** Span of the nodes' targets on screen, null before the first layout. */
    function targetSpan(): CanvasBounds | null {
      const placed = viewNodes.filter((n) => n.tx != null && n.ty != null);
      if (!placed.length) return null;
      const xs = placed.map((n) => n.tx!);
      const ys = placed.map((n) => n.ty!);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
    }

    /** Union of the style's regions, null without any. */
    function boardBounds(): CanvasBounds | null {
      const regions = sceneLayout?.regions ?? [];
      if (!regions.length) return null;
      const x = Math.min(...regions.map((r) => r.bounds.x));
      const y = Math.min(...regions.map((r) => r.bounds.y));
      return {
        x, y,
        width: Math.max(...regions.map((r) => r.bounds.x + r.bounds.width)) - x,
        height: Math.max(...regions.map((r) => r.bounds.y + r.bounds.height)) - y,
      };
    }

    function paintStyle() {
      if (!surfaces || !sceneLayout || !activeStyle?.paint) return;
      try {
        activeStyle.paint(surfaces, canvasScene(), { ...sceneLayout, regions: positionedRegions() });
      } catch (error) {
        console.error('[agents] canvas style paint failed', error);
        activeStyle = null;
        surfaces.replaceChildren();
        applyFilter(false);
      }
    }

    function layoutStar() {
      const parentOf = pins.size ? hierarchy() : new Map<string, string>();
      // Roots keep their hand-placed spots. Reparenting releases their pins.
      let pruned = false;
      for (const id of pins.keys()) if (parentOf.has(id)) pruned = pins.delete(id) || pruned;
      if (pruned) savePins();

      sceneLayout = null;
      if (activeStyle) {
        try {
          sceneLayout = activeStyle.layout(canvasScene(), { x: 0, y: 0, width: W, height: H });
        } catch (error) {
          console.error('[agents] canvas style layout failed', error);
          activeStyle = null;
          surfaces?.replaceChildren();
        }
      }
      const positions = sceneLayout?.positions;
      const held = holdsNodesStill(activeStyle);
      // Where the held nodes stand now: a ring that grows takes them along from there.
      const from = new Map<Node, CanvasPoint>();
      if (held) for (const n of viewNodes) if (n.x != null && n.y != null) from.set(n, { x: n.x, y: n.y });
      const radial = viewNodes.every((n) => positions?.has(n.id)) ? null : constellationLayout(
        viewNodes,
        viewLinks.map((l) => ({ source: nodeId(l.source), target: nodeId(l.target) })),
        { scale: layoutScale(), cx: W / 2, cy: (H - consoleH) / 2 + 16, preferCenter: mainName, previous: frames, orderKey: (id) => layoutKeys.get(id) ?? id },
      );
      if (radial) frames = radial.frames;
      viewNodes.forEach((n) => {
        const radialPoint = radial?.placed.get(n.id);
        const point = positions?.get(n.id) ?? radialPoint;
        if (!point) return;
        const o = totalOffset(n.id, parentOf, pins);
        n.seedX = point.x;
        n.seedY = point.y;
        n.tx = point.x + o.dx;
        n.ty = point.y + o.dy;
        n.branch = radialPoint?.root;
        n.rest = radialPoint?.parentDistance;
        // Bounded layouts and their surfaces resize together.
        if (activeStyle?.precise || n.x == null) n.x = n.tx;
        if (activeStyle?.precise || n.y == null) n.y = n.ty;
      });
      if (sceneLayout?.positions.size || pins.size) restFromTargets();
      if (held) holdOnSpots(from, circleRingOf(sceneLayout));
      else if (holding) releaseHeld();
      if (activeStyle?.precise) renderer.tick();
    }

    // ─── Circle: every node held on its spot, the ring drawn under them ───
    // Held by fx/fy, so the forces never move them; when the ring grows (an
    // agent unfolded) the nodes and the ring glide to their new places together.
    function stopGlide() {
      glide?.stop();
      glide = null;
    }
    function holdOnSpots(from: ReadonlyMap<Node, CanvasPoint>, ring: CircleRing | null) {
      stopGlide();
      holding = true;
      const moves = viewNodes.flatMap((n) => {
        if (n.tx == null || n.ty == null) return [];
        return [{ n, a: from.get(n) ?? { x: n.tx, y: n.ty }, b: { x: n.tx, y: n.ty } }];
      });
      const ringFrom = circleRing.shown;
      const place = (k: number) => {
        for (const { n, a, b } of moves) {
          n.fx = n.x = a.x + (b.x - a.x) * k;
          n.fy = n.y = a.y + (b.y - a.y) * k;
        }
        circleRing.draw(ring && ringFrom && k < 1
          ? { x: ringFrom.x + (ring.x - ringFrom.x) * k, y: ringFrom.y + (ring.y - ringFrom.y) * k, r: ringFrom.r + (ring.r - ringFrom.r) * k }
          : ring);
        renderer.tick();
      };
      const far = moves.some(({ a, b }) => Math.hypot(b.x - a.x, b.y - a.y) > 0.5)
        || (!!ring && !!ringFrom && Math.abs(ring.r - ringFrom.r) > 0.5);
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      if (!far || still) { place(1); return; }
      place(0);
      const timer = d3.timer((elapsed) => {
        const t = Math.min(1, elapsed / GLIDE_MS);
        place(d3.easeCubicInOut(t));
        if (t === 1) { timer.stop(); if (glide === timer) glide = null; }
      });
      glide = timer;
    }
    /** The Circle after a drag: every node goes from where it stands back to its spot, the ring unchanged. */
    function backToSpots(carried?: Node) {
      if (!holding) return;
      const holdAll = () => {
        const from = new Map<Node, CanvasPoint>();
        for (const n of viewNodes) if (n.x != null && n.y != null) from.set(n, { x: n.x, y: n.y });
        holdOnSpots(from, circleRing.shown);
      };
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      if (!carried || still || carried.x == null || carried.y == null || carried.tx == null || carried.ty == null) { holdAll(); return; }
      // The carried node glides home on its own; its sub-tree, let go, trails
      // after it on the anchors as during the drag, so the branches bend the
      // way it goes. Once they have caught up, everything is held again.
      stopGlide();
      const below = descendantsOf(carried.id, hierarchy());
      // Their spots on the ring; on the way home they aim at them offset by
      // where the node still is, as during the drag, so the node leads and
      // pulls them rather than racing them home.
      const trail = viewNodes.flatMap((n) => below.has(n.id) && n.tx != null && n.ty != null ? [{ n, spot: { x: n.tx, y: n.ty } }] : []);
      for (const { n } of trail) { n.fx = null; n.fy = null; }
      const a = { x: carried.x, y: carried.y };
      const b = { x: carried.tx, y: carried.ty };
      sim.alphaTarget(0.3).restart();
      const timer = d3.timer((elapsed) => {
        const k = Math.min(1, elapsed / GLIDE_MS);
        const e = d3.easeCubicOut(k);
        carried.fx = carried.x = a.x + (b.x - a.x) * e;
        carried.fy = carried.y = a.y + (b.y - a.y) * e;
        for (const { n, spot } of trail) {
          n.tx = spot.x + (carried.x - b.x);
          n.ty = spot.y + (carried.y - b.y);
        }
        // forceX/forceY read the targets once: re-aim them, as the drag does.
        if (trail.length) reaimAnchors(sim, anchorX, anchorY);
        if (elapsed < GLIDE_MS + TRAIL_SETTLE_MS) return;
        timer.stop();
        if (glide === timer) glide = null;
        sim.alphaTarget(0);
        holdAll();
      });
      glide = timer;
    }
    /** Lets every node go: no style but the Circle holds one. */
    function releaseHeld() {
      stopGlide();
      holding = false;
      for (const n of state.nodes) { n.fx = null; n.fy = null; }
      circleRing.draw(null);
    }

    /**
     * Auto-fit ("fit to view"): computes the bbox of the tx/ty targets
     * (current x/y positions once the simulation has settled) and applies
     * a zoom transform that frames the whole constellation within the
     * visible zone (above the console). Called by the floating button and,
     * deferred, after every re-layout (giving the forces time to settle).
     */
    function fitNodes(nodes: Node[], regions: readonly CanvasBounds[], animate = true, maxScale = 2) {
      const density = densityNow();
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      nodes.forEach((n) => {
        const x = n.x ?? n.tx;
        const y = n.y ?? n.ty;
        if (x == null || y == null) return;
        const r = nodeGeometry(n.isMain, density.node).fit; // halo + label margin
        if (x - r < minX) minX = x - r;
        if (x + r > maxX) maxX = x + r;
        if (y - r < minY) minY = y - r;
        if (y + r > maxY) maxY = y + r;
      });
      for (const region of regions) {
        minX = Math.min(minX, region.x);
        minY = Math.min(minY, region.y);
        maxX = Math.max(maxX, region.x + region.width);
        maxY = Math.max(maxY, region.y + region.height);
      }
      if (!Number.isFinite(minX)) return;
      const bw = Math.max(1, maxX - minX);
      const bh = Math.max(1, maxY - minY);
      const pad = regions.length ? 24 : density.fitPad;
      const inset = topInset() + (regions.length ? 50 : 0);
      // Bounded regions only need to clear what floats at the bottom: the
      // view selector climbs above the action bar below 2xl, then below lg.
      // What is painted there is measured; the numbers only stand in before it is.
      const row = bottomRowRise();
      const chrome = row > 0 ? row + 12 : !regions.length ? consoleH : W >= 1536 ? 108 : W >= 1024 ? 124 : 160;
      // The workspace selector stands at the bottom centre: the frame stops above what of it stands, cards lowered or not.
      const bottom = Math.max(chrome, selectorRise());
      const railBounds = (zone: string) => document.querySelector(`[data-widget-zone="${zone}"]`)?.getBoundingClientRect();
      const leftRail = railBounds('agents.left.widget');
      const rightRail = railBounds('agents.right.widget');
      const nav = chromeVar('--timon-nav-w', 56);
      const left = W >= 1024 && leftRail ? nav + leftRail.width + 32 : nav;
      const right = W >= 1024 && rightRail ? rightRail.width + 32 : 0;
      const availW = Math.max(1, W - left - right - pad * 2);
      const availH = Math.max(1, H - inset - bottom - pad * 2);
      const fits = Math.min(maxScale, Math.min(availW / bw, availH / bh));
      const scale = Math.max(density.minFit, fits);
      // Held above what would fit, the graph overflows: frame the main agent rather than the middle of the whole.
      const main = scale > fits && density !== DESKTOP_DENSITY ? nodes.find((n) => n.isMain) : undefined;
      const bcx = main?.x ?? main?.tx ?? (minX + maxX) / 2;
      const bcy = main?.y ?? main?.ty ?? (minY + maxY) / 2;
      const tx = left + (W - left - right) / 2 - scale * bcx;
      const ty = inset + (H - inset - bottom) / 2 - scale * bcy;
      const t = d3.zoomIdentity.translate(tx, ty).scale(scale);
      svg.interrupt();
      if (animate) svg.transition().duration(550).call(zoom.transform, t);
      else svg.call(zoom.transform, t);
    }

    // Global fit (the whole constellation) — floating button + after re-layout.
    function fitToView(animate = true) {
      // The Circle's ring is framed whole, its sides included where no node stands.
      const ring = holding ? circleRingOf(sceneLayout) : null;
      const ringBounds = ring ? [{ x: ring.x - ring.r, y: ring.y - ring.r, width: 2 * ring.r, height: 2 * ring.r }] : [];
      fitNodes(viewNodes, [...positionedRegions().map((region) => region.bounds), ...ringBounds], animate);
    }

    /** Frames the agents of the project the URL names, once: `false` while none is drawn. */
    function focusProject(): boolean {
      const slug = projectFocusRef.current;
      if (!slug) return false;
      const zone = viewNodes.filter((n) => n.project?.toLowerCase() === slug);
      if (!zone.length) return false;
      projectFocusRef.current = null;
      fitNodes(zone, [], true, 1.1);
      return true;
    }

    // The workspace switch keeps node positions stable and reframes the
    // camera. It only moves the camera: every other workspace stays as
    // visible and as clickable as the selected one (a product decision).
    // Membership is the styles' own (an agent without a project belongs to
    // its manager's workspace).
    function focusWorkspace(animate = true) {
      const ws = workspaceRef.current;
      paintStyle();
      if (ws === ALL_WORKSPACES) {
        fitToView(animate);
        return;
      }
      const workspaceOf = sceneWorkspaceResolver(canvasScene());
      const zone = viewNodes.filter((n) => isInWorkspace(workspaceOf(n.id), ws));
      const regions = positionedRegions().filter((region) => isInWorkspace(region.workspace, ws)).map((region) => region.bounds);
      if (zone.length || regions.length) fitNodes(zone, regions, animate, 1.1);
      else fitToView(animate);
    }

    fixedRateTicks(sim, () => {
      renderer.tick();
      halos.tick();
      if (session) { if (session.candidate?.node) showRing(session.candidate); }
      else if (found) showRing(found);
    });

    const onResize = () => {
      const size = frameSize();
      // The observer reports its first reading at once: nothing moved yet.
      if (size.w === W && size.h === H) return;
      W = size.w;
      H = size.h;
      svg.attr('viewBox', `0 0 ${W} ${H}`);
      // Recomputes the targets for the new layoutScale, then re-binds the
      // links (same nodes) so their rest lengths follow.
      layoutStar();
      // Across the phone breakpoint the discs change size: redraw them.
      if (densityNow() !== drawnDensity) render();
      // Same nodes, so no sim.nodes(): the anchors must be re-aimed by hand.
      reaimAnchors(sim, anchorX, anchorY);
      (sim.force('link') as d3.ForceLink<Node, GraphLink>).links(viewLinks);
      sim.alpha(0.4).restart();
      focusWorkspace(false);
      // The workspace selector takes its new place (beside the bottom row, or
      // above it) once this resize is painted: if it moved, the frame follows.
      const rise = selectorRise();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!disposed && Math.abs(selectorRise() - rise) > 1) focusWorkspace(false);
      }));
    };
    // A gutter of the island workspace resizes the stage without resizing the window.
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onResize);
    resizeObserver?.observe(frameEl);
    window.addEventListener('resize', onResize);
    svg.attr('viewBox', `0 0 ${W} ${H}`);

    // Publishes focus-workspace for the workspace effect (cf. useEffect
    // above): the toggle pans, without re-layouting the whole constellation.
    redrawRef.current = () => focusWorkspace();
    focusProjectRef.current = focusProject;
    paintStyleRef.current = paintStyle;
    updateStyleRef.current = () => {
      activeStyle = styleRef.current;
      // Nothing stays held from the Circle; applyFilter then re-binds the nodes
      // and links (render), which re-reads every force's strength for the new
      // style, reheats the simulation and hands the halos their new members.
      releaseHeld();
      svg.classed('nodes-held', holdsNodesStill(activeStyle));
      pins = storedPins();
      surfaces?.replaceChildren();
      // Start from the new style's places: flying over from the old ones
      // outlasts the deferred fit, which would frame the old scene.
      for (const n of state.nodes) { n.x = undefined; n.y = undefined; }
      applyFilter();
    };
    const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    // One stroke over every project, stored like folds made by hand. Folds
    // when any shown project is open, unfolds everything otherwise: a fold
    // hidden under a folded parent does not count, it cannot be seen.
    function foldAllProjects() {
      const nodes = foldable();
      if (!nodes.length) return;
      const hidden = hiddenOwnerRef.current;
      const fold = nodes.some((n) => !hidden.has(n.id) && !isFolded(n));
      const next = new Map(foldOverrides);
      for (const n of nodes) {
        if (fold === foldedByDefault(n)) next.delete(n.id);
        else next.set(n.id, fold);
      }
      foldOverrides = next;
      if (foldOverrides.size) machineScopedStorage(window.localStorage).setItem(FOLD_STORAGE_KEY, JSON.stringify(Object.fromEntries(foldOverrides)));
      else machineScopedStorage(window.localStorage).removeItem(FOLD_STORAGE_KEY);
      applyFilter(false);
      // Exact places are final at once; the forces need a moment to settle.
      scheduleFit(!reducedMotion(), activeStyle?.precise ? 0 : 450);
    }
    controlsRef.current = {
      showAll: () => { cancelFit(); fitToView(!reducedMotion()); },
      recenter: () => { cancelFit(); focusWorkspace(!reducedMotion()); },
      foldAll: foldAllProjects,
    };
    // A deferred fit still pending would undo the frame just asked for.
    function cancelFit() {
      if (fitTimer != null) { window.clearTimeout(fitTimer); fitTimer = null; }
    }

    // ─── reveal an agent the page's search found ───
    // Its folds open, then the camera centres it (the selected workspace stays:
    // nothing outside it is dimmed), the attach ring lights it a moment, and its card opens.
    /** The ring around the agent just found, followed on every tick. */
    let found: Candidate | null = null;
    let foundTimer: number | null = null;
    /** Asked before the graph loaded: revealed once it has. */
    let revealLater: string | null = null;
    const FOUND_MS = 1800;

    function frameAgent(id: string) {
      const n = state.nodes.find((x) => x.id === id);
      if (!n) return;
      if (fitTimer != null) { window.clearTimeout(fitTimer); fitTimer = null; }
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      const k = d3.zoomTransform(svgEl!).k;
      fitNodes([n], [], !still, Math.min(2.4, Math.max(1.4, k)));
      const x = n.x ?? n.tx;
      const y = n.y ?? n.ty;
      if (x != null && y != null) {
        found = { id: `found:${id}`, ring: ringOf(n, { x, y }), node: n };
        showRing(found);
        if (foundTimer != null) window.clearTimeout(foundTimer);
        foundTimer = window.setTimeout(() => {
          foundTimer = null;
          if (found && ringKey === found.id && !session) showRing(null);
          found = null;
        }, FOUND_MS);
      }
      cardRef.current?.open(id);
      gNodes.select<SVGGElement>(`g.node[data-id="${cssEscape(id)}"]`).node()?.focus({ preventScroll: true });
    }

    function revealAgent(id: string) {
      const n = state.nodes.find((x) => x.id === id);
      if (!n) { revealLater = id; return; }
      revealLater = null;
      const byId = new Map(state.nodes.map((x) => [x.id, x]));
      const open = foldsHiding(
        [id],
        state.links.map((l) => ({ source: nodeId(l.source), target: nodeId(l.target) })),
        (fold) => { const x = byId.get(fold); return !!x && isFolded(x); },
      );
      if (open.length) {
        for (const fold of open) foldOverrides.set(fold, false);
        machineScopedStorage(window.localStorage).setItem(FOLD_STORAGE_KEY, JSON.stringify(Object.fromEntries(foldOverrides)));
        applyFilter(false);
      }
      // A node just unfolded gets a moment to leave its parent before the camera aims at it.
      if (open.length) window.setTimeout(() => { if (!disposed) frameAgent(id); }, 280);
      else frameAgent(id);
    }
    revealRef.current = revealAgent;

    // ─── load live agents and seed nodes ───
    // Rebuilds the master from the daemon: at mount, and after every edit made
    // from this page (pole created, agent moved). Existing Node objects are
    // reused by id, so a reload keeps positions instead of flying in again.
    let loadVersion = 0;
    async function load(refit = true) {
      const version = ++loadVersion;
      try {
        const [agentsRes, projectsRes, polesRes] = await Promise.all([
          sharedGet('/api/ui/agents'),
          fetch('/api/ui/projects', { cache: 'no-store' }),
          fetch('/api/ui/workspaces', { cache: 'no-store' }),
        ]);
        if (!agentsRes.ok) return;
        const j = await agentsRes.json();
        const pj = projectsRes.ok ? await projectsRes.json() : { projects: [] };
        const wj = polesRes.ok ? await polesRes.json() : { workspaces: [] };
        if (disposed || version !== loadVersion) return;
        const metaBySlug = new Map<string, { name?: string; color?: string; icon?: string }>();
        const activityBySlug = new Map<string, number>();
        for (const p of (pj.projects ?? []) as Array<{ slug: string; name?: string; color?: string; icon?: string; last_activity?: number | null }>) {
          metaBySlug.set(p.slug.toLowerCase(), p);
          if (typeof p.last_activity === 'number') activityBySlug.set(p.slug.toLowerCase(), p.last_activity);
        }
        const poles = (wj.workspaces ?? []) as PoleRecord[];
        const live = (j.agents || []) as LiveAgent[];
        setPoles(poles);
        setGraphProjects([...metaBySlug.keys()]);
        setGraphActivity(activityBySlug);
        if (polesRes.ok) setPolesLoaded(true);

        // Who sits at the centre: the agent the daemon flags as main. An empty
        // seat stays empty: falling back to the first agent of the list drew a
        // project coder as main, above the real root (TIM-0143).
        mainName = mainAgentOf(live, poles.map((p) => p.lead_agent));
        const hierarchy = resolveHierarchy(live, poles, mainName);
        rootAgents = new Set(live.filter((a) => !hierarchy.parentOf.get(a.name)).map((a) => a.name));
        // In the order of the wheel's cards, from the same list: the arrangements lay them out that way.
        const cardOrder = workspaceCardOrder(workspaceChoices({
          agents: live, workspaces: poles, projects: [...metaBySlug.keys()], hierarchy, labels: { all: '', unassigned: '' },
        }));
        const rank = (slug: string) => { const at = cardOrder.indexOf(slug); return at < 0 ? cardOrder.length : at; };
        workspaces = [...poles].sort((a, b) => rank(a.slug) - rank(b.slug)).map((pole) => ({
          key: pole.slug, label: pole.name, color: pole.color,
          target: hierarchy.leadOfWorkspace.get(pole.slug) ?? workspaceNodeId(pole.slug),
        }));
        const projectKeys = new Set([...metaBySlug.keys(), ...hierarchy.workspaceOfProject.keys()]);
        for (const { project } of live) if (project) projectKeys.add(project.toLowerCase());
        projects = [...projectKeys].map((key) => {
          const meta = metaBySlug.get(key);
          return {
            key, label: meta?.name || key, color: meta?.color || null, icon: meta?.icon || null,
            workspace: hierarchy.workspaceOfProject.get(key) ?? null,
            target: hierarchy.leadOfProject.get(key) ?? null,
          };
        });
        projectLabelsRef.current = new Map(projects.map((project) => [project.key, project.label]));
        projectMetaRef.current = new Map(projects.map((project) => [project.key, { label: project.label, color: project.color }]));
        const previous = new Map(state.nodes.map((n) => [n.id, n]));
        const nodes: Node[] = [];
        for (const a of live) {
          const isMain = a.name === mainName;
          const n = previous.get(a.name) ?? makeNode(a.role && a.role !== 'live' ? a.role : 'research', a.name, isMain);
          n.isMain = isMain;
          n.kind = isMain ? a.kind || 'main' : a.role || 'live';
          n.model = a.model || n.model;
          n.displayName = agentLabel(a) === a.name ? null : agentLabel(a);
          n.project = a.project ?? null;
          n.live = true;
          n.reportsTo = a.reports_to ?? null;
          n.agentColor = a.color ?? null;
          n.agentEmoji = a.emoji ?? null;
          n.agentIconUrl = a.icon_url ?? null;
          const proj = n.project?.toLowerCase() ?? null;
          const meta = proj ? metaBySlug.get(proj) : undefined;
          n.face = graphNodeFace(a, meta);
          n.projectColor = meta?.color ?? null;
          n.projectIcon = meta?.icon ?? null;
          // A pole lead belongs to its pole (the camera frames it with the
          // pole) and wears the orchestrator's ring.
          const led = hierarchy.workspaceOfLead.get(a.name) ?? null;
          n.hubOf = led;
          n.workspace = led ?? (proj ? hierarchy.workspaceOfProject.get(proj) ?? null : null);
          if (led) n.agentColor = n.agentColor ?? poles.find((w) => w.slug === led)?.color ?? 'hsl(var(--primary))';
          nodes.push(n);
        }
        // A pole without a lead agent still exists on the graph, as a grouping
        // node its projects hang from — and as a place to drop them.
        for (const ws of poles) {
          if (hierarchy.leadOfWorkspace.has(ws.slug)) continue;
          const id = workspaceNodeId(ws.slug);
          const n = previous.get(id) ?? makeNode('workspace', id);
          n.pole = { slug: ws.slug, name: ws.name };
          n.workspace = ws.slug;
          n.projectColor = ws.color;
          n.status = 'pole';
          n.lastAction = i18n('agentsPage.poleProjects', { count: ws.projects.length });
          nodes.push(n);
        }
        const links: { source: string; target: string }[] = [];
        for (const [child, parent] of hierarchy.parentOf) {
          if (!parent) continue;
          links.push({ source: parent.kind === 'agent' ? parent.id : workspaceNodeId(parent.slug), target: child });
        }
        state.nodes = nodes;
        state.links = links;
        if (knownAgents) {
          const fresh = live.map((a) => a.name).filter((name) => !knownAgents!.has(name));
          const byId = new Map(nodes.map((n) => [n.id, n]));
          const open = foldsHiding(fresh, links, (id) => { const n = byId.get(id); return !!n && isFolded(n); });
          if (open.length) {
            for (const id of open) foldOverrides.set(id, false);
            machineScopedStorage(window.localStorage).setItem(FOLD_STORAGE_KEY, JSON.stringify(Object.fromEntries(foldOverrides)));
          }
        }
        knownAgents = new Set(live.map((a) => a.name));
        applyFilter(refit);
        if (revealLater && nodes.some((x) => x.id === revealLater)) {
          const id = revealLater;
          // Once the first layout has spread: framed earlier, the node would still be flying out.
          window.setTimeout(() => { if (!disposed) revealAgent(id); }, 400);
          revealLater = null;
        }
        setAgentNames(live.map((a) => a.name));
        setGraphAgents(live);
        setMainAgent(mainName);
      } catch (err) {
        if (disposed || version !== loadVersion) return;
        // Never silent: an empty graph with nothing in the console is how
        // this failure hid on 26/09/2026.
        console.error('[agents] graph load failed', err);
        applyFilter();
      }
    }
    loadRef.current = () => load(false);
    const onAgentsChanged = (event: Event) => {
      const rename = (event as CustomEvent<AgentRename | undefined>).detail;
      if (rename) {
        const { oldName, newName } = rename;
        // Keep the live D3 node and its simulation state when the new list arrives.
        const node = state.nodes.find((n) => n.id === oldName);
        if (node) {
          node.id = newName;
          const orderKey = layoutKeys.get(oldName) ?? oldName;
          layoutKeys.delete(oldName);
          layoutKeys.set(newName, orderKey);
        }
        if (frames) rekeyAgent(frames, rename);
        rekeyAgent(pins, rename);
        rekeyAgent(foldOverrides, rename);
        if (knownAgents?.delete(oldName)) knownAgents.add(newName);
      }
      void load(false);
    };
    window.addEventListener(AGENTS_CHANGED_EVENT, onAgentsChanged);
    window.addEventListener(AGENTS_STRUCTURE_CHANGED_EVENT, onAgentsChanged);

    function toggleNodeFold(id: string) {
      const n = state.nodes.find((x) => x.id === id);
      if (!n || !foldParents.has(id)) return;
      foldOverrides = toggleFold(foldOverrides, id, isFolded(n), foldedByDefault(n));
      if (foldOverrides.size) machineScopedStorage(window.localStorage).setItem(FOLD_STORAGE_KEY, JSON.stringify(Object.fromEntries(foldOverrides)));
      else machineScopedStorage(window.localStorage).removeItem(FOLD_STORAGE_KEY);
      // The camera stays on the node the user is working on, unless the
      // style's board changed size: then the whole board moved, and is refitted.
      // A board without regions is the span of its exact places.
      const board = () => JSON.stringify(boardBounds() ?? targetSpan());
      const before = board();
      applyFilter(false);
      if (activeStyle?.precise && board() !== before) scheduleFit();
    }
    foldRef.current = {
      info: (id) => {
        const n = state.nodes.find((x) => x.id === id);
        if (!n || !foldParents.has(id)) return null;
        return { folded: isFolded(n), hidden: n.hiddenBelow ?? 0 };
      },
      toggle: toggleNodeFold,
    };
    void load();

    function makeNode(kind: string, id: string, isMain = false): Node {
      return {
        id,
        kind: isMain ? 'main' : kind,
        status: isMain ? 'orchestrating' : 'idle',
        lastAction: isMain ? 'dispatching tasks' : 'awaiting task',
        isMain,
        spawnedBy: isMain ? 'user' : mainName,
        model: 'claude-haiku-4-5',
        tokIn: 0,
        tokOut: 0,
        cost: 0,
        spawnedAt: Date.now(),
        events: 0,
        tools: [],
        log: [],
        active: false,
      };
    }

    // ─── live stats refresh ───
    async function refreshNodeStats() {
      try {
        const r = await fetch('/api/ui/missions?limit=500', { cache: 'no-store' });
        if (!r.ok) return;
        const { missions } = await r.json();
        state.totalCost = 0;
        state.totalEvents = 0;
        missionTitlesRef.current = new Map((missions as MissionTitleFields[]).map((m) => [m.id, missionDisplayTitle(m)]));
        beams.setDelegations(delegationsUnderWay(missions as DelegatedMission[]));
        state.nodes.forEach((n) => {
          const mine = missions.filter((m: any) => m.agent_name === n.id);
          n.events = mine.reduce((s: number, m: any) => s + (m.event_count || 0), 0);
          n.cost = mine.reduce((s: number, m: any) => s + (m.total_cost_usd || 0), 0);
          n.tokIn = mine.reduce((s: number, m: any) => s + (m.tokens_in || 0), 0);
          n.tokOut = mine.reduce((s: number, m: any) => s + (m.tokens_out || 0), 0);
          const last = mine[0];
          n.lastAction = last ? `mission ${last.id.slice(0, 8)} · ${last.status}` : '—';
          state.totalCost += n.cost;
          state.totalEvents += n.events;
        });
        // Only on change: a new object every 5 s re-rendered the whole page.
        const next = {
          active: state.nodes.filter((nn) => nn.active || nn.isMain).length,
          events: state.totalEvents,
          cost: state.totalCost,
        };
        setStats((prev) => (prev.active === next.active && prev.events === next.events && prev.cost === next.cost ? prev : next));
        const names = state.nodes.map((n) => n.id);
        setAgentNames((prev) => (prev.length === names.length && prev.every((n, i) => n === names[i]) ? prev : names));
      } catch {}
    }
    const statsTimer = setInterval(refreshNodeStats, 5000);
    refreshNodeStats();

    return () => {
      disposed = true;
      window.removeEventListener('resize', onResize);
      resizeObserver?.disconnect();
      window.removeEventListener(AGENTS_CHANGED_EVENT, onAgentsChanged);
      loadVersion += 1;
      window.removeEventListener(AGENTS_STRUCTURE_CHANGED_EVENT, onAgentsChanged);
      clearInterval(statsTimer);
      if (fitTimer != null) window.clearTimeout(fitTimer);
      sim.stop();
      stopGlide();
      circleRing.dispose();
      renderer.dispose();
      beams.dispose();
      stopMessages();
      svg.interrupt().on('.zoom', null);
      if (frame) cancelAnimationFrame(frame);
      if (paintFrame) cancelAnimationFrame(paintFrame);
      press.reset();
      svgEl.removeEventListener('touchstart', onCanvasTouch, true);
      if (settleTimer != null) window.clearTimeout(settleTimer);
      if (foundTimer != null) window.clearTimeout(foundTimer);
      revealRef.current = null;
      redrawRef.current = null;
      focusProjectRef.current = null;
      controlsRef.current = null;
      paintStyleRef.current = null;
      updateStyleRef.current = null;
    };
  }, []);
  // After the D3 effect, which publishes `revealRef`: a request waiting for the canvas lands on it.
  const revealAgent = useCallback((name: string) => revealRef.current?.(name), []);
  useAgentsReveal(revealAgent);
  useSelectorMask(layerRef, shieldRef, rootRef, !!mobileBar);
  const topRightInset = useAgentsTopRightInset();

  return (
    // `h-full`: the route's height, the viewport's alone, an island's in the workspace (§1).
    <div ref={rootRef} className="relative z-[1] h-full overflow-hidden">
      {/* graph */}
      {/* Masked under the workspace selector (cf. canvas-selector-mask), in the page's pixels: the mask is on this
         box, which a zoom never scales, so it stays put while the stage inside moves. */}
      <div ref={layerRef} className="fixed inset-0">
      {/* Its own compositor layer: a wheel zoom scales it (cf. paintZoom). */}
      <div className="absolute inset-0 origin-top-left will-change-transform">
        {/* The Circle's halo, under the graph: a canvas paints its glow far cheaper than SVG filters (cf. canvas-circle-ring). */}
        <canvas ref={ringCanvasRef} id="circle-ring" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />
        <svg ref={stageRef} id="graph" className="relative block h-full w-full" xmlns="http://www.w3.org/2000/svg">
          <defs>
            {/* Circular clip for image icons (project/agent logo as a URL).
               Radii aligned with node-core (main=30, sub=20). */}
            <clipPath id="clip-node-main"><circle r={30} /></clipPath>
            <clipPath id="clip-node-sub"><circle r={20} /></clipPath>
            <radialGradient id="g-main" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#1f1410" />
              <stop offset="100%" stopColor="#120a08" />
            </radialGradient>
            <radialGradient id="g-sub" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#181818" />
              <stop offset="100%" stopColor="#0e0e0e" />
            </radialGradient>
            <radialGradient id="g-halo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(125,210,138,.55)" />
              <stop offset="60%" stopColor="rgba(125,210,138,.10)" />
              <stop offset="100%" stopColor="rgba(125,210,138,0)" />
            </radialGradient>
            <radialGradient id="g-halo-salmon" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="hsl(var(--primary) / 0.55)" />
              <stop offset="60%" stopColor="hsl(var(--primary) / 0.10)" />
              <stop offset="100%" stopColor="hsl(var(--primary) / 0)" />
            </radialGradient>
            <radialGradient id="g-halo-amber" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(245,158,11,.70)" />
              <stop offset="60%" stopColor="rgba(245,158,11,.14)" />
              <stop offset="100%" stopColor="rgba(245,158,11,0)" />
            </radialGradient>
            {/* Light and shade of an empty workspace's globe, over its flat colour. */}
            <radialGradient id="g-sphere-light" cx="34%" cy="28%" r="62%">
              <stop offset="0%" stopColor="#fff" stopOpacity={0.8} />
              <stop offset="45%" stopColor="#fff" stopOpacity={0.14} />
              <stop offset="100%" stopColor="#fff" stopOpacity={0} />
            </radialGradient>
            <radialGradient id="g-sphere-shade" cx="40%" cy="35%" r="75%">
              <stop offset="50%" stopColor="#000" stopOpacity={0} />
              <stop offset="100%" stopColor="#000" stopOpacity={0.45} />
            </radialGradient>
          </defs>
          <g id="viewport">
            <g id="halos" pointerEvents="none" />
            <g id="surfaces" pointerEvents="none" />
            <g id="links" />
            <g id="flows" />
            <g id="beams" pointerEvents="none" />
            <g id="nodes" />
            <g id="attach-ring" pointerEvents="none" />
          </g>
          {/* Above the graph, out of the zoom: what the mask hides under the selector is neither hovered nor clicked. */}
          <path ref={shieldRef} data-selector-shield fill="none" pointerEvents="all" />
        </svg>
        {mascots.map((m) => createPortal(<LiveAgentMascot name={m.id} look={m.look} size={m.size} />, m.el, m.id))}
      </div>
      </div>

      {Style && selectedEntry && (
        <AgentsCanvasStyleContext.Provider value={activateStyle}>
          <PluginBoundary key={selectedEntry.id} pluginId={selectedEntry.pluginId} fallback={null}>
            <Style />
          </PluginBoundary>
        </AgentsCanvasStyleContext.Provider>
      )}

      {mobileBar
        ? <>
          {mobileBar.center && createPortal(<WorkspaceSheetChip selector={workspaceSelector} />, mobileBar.center)}
          {mobileBar.menu && createPortal(<>
            <CanvasArrangementMenuItems styles={styles} active={selectedStyle?.key ?? null} select={selectStyle} />
            {foldAllAction && <MenuActionItem icon={foldAllAction === 'fold' ? <ListCollapse /> : <ListTree />} onClick={() => controlsRef.current?.foldAll()}>{i18n(foldAllAction === 'fold' ? 'agentsPage.foldAllAgents' : 'agentsPage.unfoldAllAgents')}</MenuActionItem>}
            <MenuActionItem data-agents-fit icon={<Scan />} onClick={() => controlsRef.current?.showAll()}>{i18n('agentsPage.showAllWorkspaces')}</MenuActionItem>
            {workspace !== ALL_WORKSPACES && <MenuActionItem icon={<Focus />} onClick={() => controlsRef.current?.recenter()}>{i18n('agentsPage.recenterWorkspace')}</MenuActionItem>}
          </>, mobileBar.menu)}
        </>
        : <>
          {/* The style buttons at the bottom left, before the wheel in the page as on screen. */}
          <CanvasStyleCorner>
            <CanvasArrangementBar styles={styles} active={selectedStyle?.key ?? null} select={selectStyle} />
            {selectedStyle && <CanvasStyleMenu styles={styles} active={selectedStyle} select={selectStyle} corner="bottom-left" />}
          </CanvasStyleCorner>
          <WorkspaceDock selector={workspaceSelector} />
        </>}

      <NodeCardHost controller={cardRef} stageRef={stageRef} describe={describeNode} reload={reload} />

      {seatCandidates && !orgOpen && (
        <MainSeatNotice candidates={seatCandidates} className="fixed bottom-[var(--timon-notices-bottom,4rem)] left-[calc(var(--timon-nav-w)+16px)] z-[5] w-[min(18rem,calc(100%-var(--timon-nav-w)-2rem))]" />
      )}

      {/* Marked for the corner fade, which measures it (cf. canvas-corner-fade). */}
      <div data-agents-canvas-controls className={cn('fixed top-[calc(var(--timon-topbar-h)+12px)] z-[5] flex gap-2', topRightInset)}>
        {/* On a computer the style menu stands with the arrangements, at the bottom left. */}
        {mobileBar && selectedStyle && <CanvasStyleMenu
          styles={styles}
          active={selectedStyle}
          select={selectStyle}
        />}
        {/* On a phone these controls are entries of the bottom bar's "⋯" menu. */}
        {!mobileBar && <TooltipProvider delayDuration={300} skipDelayDuration={300}>
          {foldAllAction && <CanvasControl
            label={i18n(foldAllAction === 'fold' ? 'agentsPage.foldAllAgents' : 'agentsPage.unfoldAllAgents')}
            onClick={() => controlsRef.current?.foldAll()}
          >
            {/* A list folding into its first rows, or opening on its branches: the hierarchy, not a sort. */}
            {foldAllAction === 'fold' ? <ListCollapse className="size-4" /> : <ListTree className="size-4" />}
          </CanvasControl>}
          <CanvasControl label={i18n('agentsPage.showAllWorkspaces')} onClick={() => controlsRef.current?.showAll()}>
            {/* An empty frame: everything fitted into view, not the window going full screen. */}
            <Scan className="size-4" />
          </CanvasControl>
          <CanvasControl
            label={i18n('agentsPage.recenterWorkspace')}
            disabledReason={workspace === ALL_WORKSPACES ? i18n('agentsPage.recenterNeedsWorkspace') : null}
            onClick={() => controlsRef.current?.recenter()}
          >
            {/* The same frame on one point: the workspace in force. */}
            <Focus className="size-4" />
          </CanvasControl>
        </TooltipProvider>}
      </div>

      <OrgTree
        open={orgOpen}
        onOpenChange={(open) => organization?.setOpen(open)}
        agents={graphAgents}
        poles={poles}
        hierarchy={hierarchy}
        main={mainAgent}
        notice={seatCandidates && <MainSeatNotice candidates={seatCandidates} />}
        menuOpen={!!menu}
        onDrop={onDrop}
        onMenu={setMenu}
      />
      {menu && (
        <NodeMenu
          key={menu.id}
          target={menu}
          agents={graphAgents}
          poles={poles}
          hierarchy={hierarchy}
          mainAgent={mainAgent}
          fold={foldRef.current?.info(menu.id) ?? null}
          onToggleFold={() => foldRef.current?.toggle(menu.id)}
          pinned={pinRef.current?.has(menu.id) ?? false}
          onResetPosition={() => pinRef.current?.reset(menu.id)}
          onClose={() => setMenu(null)}
          onReportsTo={onReportsTo}
          onMovePole={onMovePole}
          onEditPole={(pole) => setPoleDialog({ pole })}
          workspaceMenu={(pole) => ({
            focused: workspace === pole.slug,
            canManage: canManageWorkspaces,
            onRename: () => setPoleDialog({ pole, mode: 'rename-workspace' }),
            onColor: () => setPoleDialog({ pole, mode: 'color-workspace' }),
            onFocus: () => setWorkspace(workspace === pole.slug ? ALL_WORKSPACES : pole.slug),
          })}
          onDuplicate={setDuplicateOf}
          onRename={setRenameOf}
        />
      )}
      {duplicateOf && <DuplicateAgentDialog source={duplicateOf} onClose={() => setDuplicateOf(null)} />}
      {renameOf && <RenameAgentDialog agent={renameOf} onClose={() => setRenameOf(null)} />}
      {poleDialog && (
        <PoleDialog
          pole={poleDialog.pole}
          mode={poleDialog.mode}
          agents={agentNames}
          onClose={() => setPoleDialog(null)}
          onSaved={reload}
        />
      )}

      <style>{`
        ${WORKSPACE_HALO_CSS}
        ${EMPTY_SPHERE_CSS}
        /* The node-core circle is dark in BOTH themes (radial gradient
           g-sub / g-main on a near-black base), so the label needs to
           stay light regardless of theme — --foreground flips to
           near-black in light mode and the text disappeared. */
        .node-label { font: 600 11px var(--font-sans), system-ui, sans-serif; letter-spacing: .04em; fill: hsl(0 0% 96% / 0.88); pointer-events: none; user-select: none; }
        .node-label.main { font-size: 12.5px; fill: hsl(0 0% 100%); font-weight: 600; }
        /* The one target a dragged agent would attach to: a soft glowing pulse,
           still for those who ask the system for less motion. */
        .attach-ring {
          fill: none; stroke: hsl(var(--primary)); stroke-width: 3; vector-effect: non-scaling-stroke;
          filter: drop-shadow(0 0 6px hsl(var(--primary) / 0.75));
          animation: attach-pulse 1.3s ease-in-out infinite;
        }
        @keyframes attach-pulse {
          0%, 100% { stroke-opacity: 0.95; stroke-width: 3; }
          50% { stroke-opacity: 0.5; stroke-width: 5.5; }
        }
        @media (prefers-reduced-motion: reduce) { .attach-ring { animation: none; } }
        /* The Circle's halo reads the theme's primary colour from its own \`color\` (cf. canvas-circle-ring). */
        #circle-ring { color: hsl(var(--primary)); }
        /* On the Circle a node is carried, then glides back to its spot. */
        #graph.nodes-held g.node { cursor: grab; }
        /* A finger lifts the node, by moving or by resting: the node says it is held,
           grown past the fingertip and trembling, still for those who ask
           the system for less motion. */
        g.node.lifted .node-core { stroke: hsl(var(--primary)) !important; stroke-width: 3 !important; }
        g.node.lifted > * { transform-box: view-box; transform-origin: 0 0; scale: 1.18; animation: node-lift-wiggle .28s ease-in-out infinite alternate; }
        @keyframes node-lift-wiggle { from { rotate: -4deg; } to { rotate: 4deg; } }
        @media (prefers-reduced-motion: reduce) { g.node.lifted > * { animation: none; } }
        /* The canvas is the finger's: no callout, no selection, no browser pan or zoom. */
        #graph { -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; touch-action: none; }
        /* While a finger pans, pinches or carries a node, what animates on its
           own (flows, pulses, globes) holds still: each frame
           then repaints what the gesture moves and nothing else. The lifted
           node and the attach ring keep moving: they are the gesture. */
        #graph.gesturing * { animation-play-state: paused !important; }
        #graph.gesturing :is(g.node.lifted > *, .attach-ring) { animation-play-state: running !important; }
        g.node { outline: none; }
        g.node:focus-visible .node-core { stroke: hsl(var(--ring)) !important; stroke-width: 3 !important; }
        /* A pole without a lead agent: a grouping, drawn hollow and dashed. */
        g.node.pole .node-core { fill: hsl(var(--card) / 0.6); stroke-dasharray: 4 3; stroke-width: 1.6; }
        g.node.pole .node-label { fill: hsl(var(--foreground) / 0.85); }
        #graph.labels-off g.node:not(.pole):not(:hover) .node-sub { opacity: 0; }
        .fold-badge { cursor: pointer; }
        .fold-badge rect { fill: hsl(var(--primary)); stroke: hsl(var(--background)); stroke-width: 1.5; }
        .fold-badge text { font: 600 9.5px var(--font-sans), system-ui, sans-serif; font-variant-numeric: tabular-nums; fill: hsl(var(--primary-foreground)); pointer-events: none; user-select: none; }
        .fold-badge:hover rect { filter: brightness(1.1); }
        .fold-badge.open rect { fill: hsl(var(--surface-3)); stroke: hsl(var(--background)); }
        .fold-badge.open text { fill: hsl(var(--primary)); }
        g.node.pole .node-sub { fill: hsl(var(--foreground) / 0.8); font-weight: 600; text-transform: uppercase; letter-spacing: .08em; }
        /* Nothing blurs what lies over the graph: a backdrop-filter above a
           canvas that redraws on every tick, pan and zoom frame is recomputed
           on each of them — that, more than the graph, made the page crawl.
           Surfaces turn nearly opaque instead. From md up the chrome has no
           ::before of its own: its single layer sits UNDER the page and reads
           the wallpaper only (globals.css), so the graph never re-blurs it.
           Whatever the glass scope: a widget over the graph is never a clear
           card (widgets scope) nor a faint surface on its island (island
           scope), and the reading column's card is no exception. */
        html:has(#graph) [class*='backdrop-blur'],
        html:has(#graph) :is(.timon-topbar-bar, .timon-topbar-agents, .timon-topbar-safe, .timon-nav-rail, .widget-stack, .widget-frame > .widget-content > section)::before {
          -webkit-backdrop-filter: none !important;
          backdrop-filter: none !important;
        }
        html[data-glass]:has(#graph) :is(.timon-topbar-bar, .timon-topbar-agents, .timon-topbar-safe, .timon-nav-rail)::before { background: hsl(var(--chrome) / 0.92) !important; }
        html[data-glass]:has(#graph) :is(.widget-stack, .widget-frame > .widget-content > section)::before,
        html[data-glass]:has(#graph) .timon-glass-chat-card > div { background: hsl(var(--card) / 0.92) !important; }
        html:has(#graph) .timon-glass-chat-card > div { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }
        /* No rim: links stop short of captions instead (cf. trimmed()). */
        .node-sub { font: 500 10.5px var(--font-sans), system-ui, sans-serif; fill: hsl(var(--foreground) / 0.82); pointer-events: none; user-select: none; letter-spacing: .02em; }
        .node-sub.main { font-size: 12px; font-weight: 700; fill: hsl(var(--foreground)); }
        /* Light theme: charcoal discs rather than near-black, softer on a
           light page; the white initials stay readable on them. */
        :root:not(.dark) #g-sub stop:first-child { stop-color: #4a4d52; }
        :root:not(.dark) #g-sub stop:last-child { stop-color: #33363a; }
        :root:not(.dark) #g-main stop:first-child { stop-color: #4d4340; }
        :root:not(.dark) #g-main stop:last-child { stop-color: #37302d; }
        :is(.link, .link-shared) { stroke: hsl(var(--primary) / 0.4); stroke-width: 1.5; transition: stroke .2s ease, stroke-opacity .2s ease, stroke-width .3s ease; fill: none; }
        ${LINK_TONE_CSS}
        ${BEAM_CSS}
        :is(.link-flow, .link-flow-shared) { stroke: hsl(var(--primary)); stroke-width: 1.3; stroke-dasharray: 4 8; fill: none; opacity: 0; }
        :is(.link-flow, .link-flow-shared).on { opacity: .85; animation: flow 1.1s linear infinite; }
        @keyframes flow { from { stroke-dashoffset: 0; } to { stroke-dashoffset: -36; } }
        .pulse-ring { fill: none; stroke: hsl(var(--success)); stroke-width: 1.2; opacity: 0; }
        .pulse-ring.on { animation: ring-pulse 1.4s ease-out infinite; }
        @keyframes ring-pulse {
          0%   { opacity: .6; stroke-width: 1.4; r: var(--r-start, 28); }
          100% { opacity: 0; stroke-width: .4; r: var(--r-end, 60); }
        }
        .halo, .node-core { transition: fill .25s ease, stroke .25s ease, opacity .25s ease, r .4s ease; }

        /* Live-state overrides for the agent canvas — mirror the colours
         * and animations used by the chat topbar's active-agents strip.
         * Driven by polling /api/ui/agents/active, classes set per-node
         * via setAttribute('data-state', ...). */
        g.node[data-state='thinking'] .pulse-ring { stroke: hsl(var(--warning)); }
        g.node[data-state='thinking'] .pulse-ring.on { animation: ring-pulse 1.4s ease-out infinite; }

        g.node[data-state='needs_action'] .pulse-ring { stroke: #f59e0b; }
        g.node[data-state='needs_action'] .pulse-ring.on { animation: ring-pulse 1.1s ease-out infinite; }
        g.node[data-state='needs_action'] .halo { opacity: 0 !important; }
        g.node[data-state='needs_action'] .needs-action-halo { opacity: 0.95 !important; }

        .needs-action-badge { fill: #f59e0b; visibility: hidden; filter: drop-shadow(0 0 5px rgba(245,158,11,.75)); }
        g.node[data-state='needs_action'] .needs-action-badge {
          visibility: visible;
          animation: na-badge-blink 1.5s ease-in-out infinite;
        }
        @keyframes na-badge-blink {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.35; }
        }

        g.node[data-state='done'] .pulse-ring { opacity: 0; }
        /* A mascot is its own frame: no disc, halo or static ring behind it. The
           pulse ring and the needs-action halo stay, they say the agent works. */
        g.node[data-head='mascot'] :is(.halo, .ring, .ring2) { display: none; }
        g.node[data-head='mascot'] .node-core { fill: transparent !important; }
        /* Still outlined while held for a touch drag: that answers the press, it is not a frame. */
        g.node[data-head='mascot']:not(.lifted) .node-core { stroke: none !important; }

        /* Fine mission state, beside the ring: finished turn / open / cut. */
        .liveness-dot { visibility: hidden; stroke: hsl(var(--background)); stroke-width: 1.5; }
        g.node[data-liveness] .liveness-dot { visibility: visible; }
        g.node[data-liveness='turn_done'] .liveness-dot { fill: hsl(var(--success)); }
        g.node[data-liveness='open'] .liveness-dot { fill: hsl(var(--muted-foreground)); }
        g.node[data-liveness='interrupted'] .liveness-dot { fill: hsl(var(--destructive)); }

      `}</style>
    </div>
  );
}

