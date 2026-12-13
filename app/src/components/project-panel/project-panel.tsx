'use client';

/**
 * A project's side panel: the product's window of a project
 * (`project-edit-dialog.tsx`), for its editing and its creation.
 *
 * A surface of the whole app, not of a page: the agents grid, a project's
 * card, the canvas and the chat's project menu open it through the same host,
 * and it stands over the page at the right of the window, the page left where
 * it was. On a phone it is the pages' drawer from the bottom (`BottomSheet`),
 * holding the same content.
 *
 * - Editing: the project's head (logo, name and how its last write went,
 *   workspace, last activity, its "…" menu with the deletion), then its
 *   sections in one scroll, no tabs (`project-tabs.ts`): Project (its form,
 *   saving each field by itself), Agents, what waits and the missions, Git,
 *   Services, Integrations. A section with nothing to show is not there: Git
 *   and Services are the project's state lines (`project.signal`), hidden
 *   while none of their lines has anything to say about the project.
 * - Creation: the same form, empty, then Create. Once created, the panel
 *   stays open on the new project's form, which saves each field from then on.
 */

import { useCallback, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { MoreHorizontal, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useProjectEditDialog, type ProjectEditFields } from '@/components/project-edit-dialog-context';
import { ProjectSettingsSlot } from '@/components/project-settings-slot';
import { MOBILE_MQ } from '@/hooks/use-mobile';
import { t } from '@/lib/i18n';
import { NativeViewCover } from '@/lib/native-view-cover';
import { isAsleep } from '@/app/agents-grid/project-health';
import { humanAge } from '@/app/agents-grid/types';
import { BottomSheet } from '@/app/agents/bottom-sheet';
import { PageFrameProbe } from '@/app/agents/page-frame';
import { ActionTip, IconAction, PanelSection } from './panel-rows';
import { WorkSection } from './overview-tab';
import type { ProjectSection, ProjectSectionProps } from './project-tabs';
import { EMPTY_FIELDS, ProjectCreateForm, ProjectFormSection, ProjectMark, workspaceOfTag } from './project-tab';
import { SignalLines } from './signal-tab';
import { UsageSection } from './usage-section';
import { useProjectPanelData, type ProjectPanelData } from './use-project-panel-data';
import { AgentsSection } from './work-tabs';

/** The module whose line the Git section holds; every other line is a service of the project. */
const GIT_MODULE = '@timon/git';

/** The rows plugins add to the project (`project.settings`), under their own label; nothing while none paints. */
function IntegrationsSection({ slug }: ProjectSectionProps): ReactElement | null {
  return <ProjectSettingsSlot project={slug} />;
}

/** The product's sections, in their order. Plugin sections (`project.panel.tab`, to come) go after them. */
export const PROJECT_PANEL_SECTIONS: readonly ProjectSection[] = [
  { id: 'project', Panel: ProjectFormSection },
  { id: 'agents', Panel: AgentsSection },
  { id: 'work', Panel: WorkSection },
  { id: 'usage', Panel: UsageSection },
  { id: 'git', label: () => t('projectPanel.section.git'), lines: (entry) => entry.pluginId === GIT_MODULE },
  { id: 'services', label: () => t('projectPanel.section.services'), lines: (entry) => entry.pluginId !== GIT_MODULE },
  { id: 'integrations', Panel: IntegrationsSection },
];

/**
 * The sections asked by a former tab's name: "Project settings…" of the chat's
 * project menu still says `settings`, and the work was the Overview tab.
 */
const SECTION_ALIASES: Readonly<Record<string, string>> = { settings: 'project', overview: 'work' };

/** What a creation focuses on opening: its name. An edition focuses nothing, a keyboard would cover a phone. */
const CREATION_FOCUS = '[data-project-form="create"] #project-field-name-input';

/** A phone: the panel becomes the drawer from the bottom. Read at once, the panel only opens on a gesture. */
function usePhone(): boolean {
  const query = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(MOBILE_MQ).matches;
  const [phone, setPhone] = useState(query);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(MOBILE_MQ);
    const sync = () => setPhone(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  return phone;
}

export function ProductProjectPanel(): ReactElement | null {
  const host = useProjectEditDialog();
  const phone = usePhone();
  const slug = host?.slug ?? null;
  const asked = host?.initialTab ?? 'project';
  const target = SECTION_ALIASES[asked] ?? asked;
  const data = useProjectPanelData(slug);
  // The line sections that have something to show, as they say once mounted.
  const [painted, setPainted] = useState<ReadonlySet<string>>(() => new Set());
  const paint = useCallback((id: string, on: boolean) => {
    setPainted((was) => {
      if (was.has(id) === on) return was;
      const next = new Set(was);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  // A creation's draft, held here for the head that paints it.
  const [draft, setDraft] = useState<ProjectEditFields>(EMPTY_FIELDS);

  // The section the opener asked for, scrolled to once it shows: Git and
  // Services paint only once their lines are read. The form is at the top
  // already; a scroll of the person's own cancels the wait.
  const scroller = useRef<HTMLDivElement>(null);
  const pending = useRef<string | null>(null);
  useEffect(() => {
    pending.current = target === 'project' ? null : target;
  }, [slug, target]);
  useEffect(() => {
    const id = pending.current;
    const section = id ? scroller.current?.querySelector<HTMLElement>(`[data-project-section="${id}"]`) : null;
    if (!section || section.hidden || !section.childElementCount) return;
    pending.current = null;
    section.scrollIntoView({ block: 'start' });
  });

  if (!host) return null;
  const creating = slug === null;
  const fields = creating ? draft : host.project ?? { ...EMPTY_FIELDS, slug };
  const close = host.close;
  const lead = data.agents.find((a) => a.role === 'orchestrator' || a.orchestrator === true)?.name ?? null;
  const name = fields.name.trim() || (creating ? t('projectPanel.newProject') : slug ?? '');
  const busy = host.busy !== null;

  const asleep = isAsleep(data.lastActivity || null, Date.now());

  // The head follows the record as the form writes it, not the slower list the data hook polls.
  const tag = fields.workspace.trim();
  const workspace = tag ? workspaceOfTag(tag, data.workspaces) ?? { name: tag, color: null } : null;
  const saveState = creating ? null : host.busy === 'save' ? t('projectPanel.saving') : host.savedAt > 0 ? t('projectPanel.saved') : null;

  const head = (title: ReactNode) => (
    <PanelHead
      fields={fields}
      title={title}
      saveState={saveState}
      line={creating ? t('projectPanel.notCreated') : activityLine(data)}
      workspace={workspace?.name ?? null}
      workspaceColor={workspace?.color ?? null}
      menu={host.remove ? (
        <DropdownMenu modal={false}>
          <ActionTip label={t('projectPanel.more')}>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="icon" variant="ghost" className="size-8 text-muted-foreground" aria-label={t('projectPanel.more')} data-project-panel-menu="">
                <MoreHorizontal aria-hidden className="size-4" />
              </Button>
            </DropdownMenuTrigger>
          </ActionTip>
          <DropdownMenuContent align="end" className="min-w-40">
            <DropdownMenuItem variant="destructive" disabled={busy} onSelect={() => { void host.remove?.(); }}>
              <Trash2 aria-hidden />
              {host.busy === 'delete' ? t('projectsPage.deleting') : t('projectPanel.delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      onClose={phone ? null : close}
    />
  );

  const body = creating ? (
    <ProjectCreateForm
      draft={draft}
      onDraft={setDraft}
      workspaces={data.workspaces}
      footer={<Button type="button" variant="ghost" onClick={close} disabled={busy}>{t('common.cancel')}</Button>}
    />
  ) : (
    <div
      ref={scroller}
      className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-1"
      data-project-sections=""
      onWheel={() => { pending.current = null; }}
      onTouchMove={() => { pending.current = null; }}
    >
      <div className="flex flex-col gap-6">
        {PROJECT_PANEL_SECTIONS.map((entry) => entry.lines ? (
          // Mounted while hidden: only its lines know whether they have anything to show.
          <div key={entry.id} data-project-section={entry.id} hidden={!painted.has(entry.id)}>
            <PanelSection title={entry.label()}>
              <SignalLines slug={slug ?? ''} lines={entry.lines} asleep={asleep} onPainted={(on) => paint(entry.id, on)} />
            </PanelSection>
          </div>
        ) : (
          // A section with nothing to show paints nothing, or an empty card (a
          // slot whose rows all stay blank): no gap is left for either.
          <div key={entry.id} data-project-section={entry.id} className="empty:hidden has-[>section>div:empty]:hidden">
            <entry.Panel slug={slug ?? ''} project={host.project} data={data} lead={lead} onClose={close} />
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <>
      {phone ? (
        <PhoneFrame title={name} onClose={close}>
          {head(null)}
          {body}
        </PhoneFrame>
      ) : (
        <SideFrame onClose={close}>
          {head(<DialogPrimitive.Title asChild><h2 className="m-0 truncate text-[15px] font-semibold leading-tight">{name}</h2></DialogPrimitive.Title>)}
          {body}
        </SideFrame>
      )}
    </>
  );
}

function activityLine(data: ProjectPanelData): string {
  return data.lastActivity
    ? t('projectPanel.activeAgo', { age: humanAge(Math.max(0, Date.now() - data.lastActivity)) })
    : t('projectPanel.neverActive');
}

/** The project's head: its mark, its name, its workspace and last activity, its menu and the close button. */
function PanelHead({ fields, title, saveState, line, workspace, workspaceColor, menu, onClose }: {
  fields: ProjectEditFields;
  /** The name, as the frame's title; `null` where the frame already names the project (the phone's drawer). */
  title: ReactNode;
  /** How the form's last write went ("Saving…", "Saved"), beside the name; `null` before any. */
  saveState: string | null;
  line: string;
  workspace: string | null;
  workspaceColor: string | null;
  menu: ReactNode;
  onClose: (() => void) | null;
}): ReactElement {
  return (
    <div className="flex shrink-0 items-center gap-3 px-4 pb-3 pt-4" data-project-panel-head="">
      <ProjectMark fields={fields} size={44} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex min-w-0 items-baseline gap-2">
          {title}
          <span aria-live="polite" className="shrink-0 text-[11px] text-muted-foreground" data-project-save-state="">{saveState}</span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full"
            style={{ background: workspace ? workspaceColor || 'hsl(var(--primary))' : 'hsl(var(--muted-foreground) / 0.5)' }}
          />
          <span className="min-w-0 truncate" data-project-panel-workspace="">{workspace ?? t('projectPanel.noWorkspace')}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0 tabular-nums">{line}</span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5 self-start">
        {menu}
        {onClose && (
          <IconAction label={t('projectPanel.close')} onClick={onClose} data-project-panel-close="">
            <X aria-hidden />
          </IconAction>
        )}
      </div>
    </div>
  );
}

/**
 * The panel on a wide screen: a raised island at the right of the window,
 * over a light scrim; the page stays where it was. Escape and a click outside
 * close it; a field whose typing pause is still running is written as it closes.
 */
function SideFrame({ onClose, children }: { onClose: () => void; children: ReactNode }): ReactElement {
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="timon-window-layer fixed inset-0 z-50 bg-black/10 data-[state=open]:animate-in data-[state=open]:fade-in-0 dark:bg-black/40" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          data-project-panel=""
          onOpenAutoFocus={(event) => {
            // Radix would focus the first button, the head's "…", and ring it as if
            // the person had tabbed there: a creation's name takes the focus, else the panel.
            event.preventDefault();
            const panel = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
            (panel?.querySelector<HTMLElement>(CREATION_FOCUS) ?? panel)?.focus();
          }}
          className="timon-below-window-band fixed bottom-2 right-2 top-2 z-50 flex w-[min(460px,calc(100vw-1rem))] flex-col overflow-hidden rounded-2xl bg-popover text-popover-foreground shadow-elev-3 outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-right-8 data-[state=open]:duration-200"
        >
          <NativeViewCover />
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** The panel on a phone: the pages' drawer from the bottom, nearly as tall as the page, under the dialogs it opens. */
function PhoneFrame({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }): ReactElement {
  const id = useId();
  const frame = useRef<HTMLSpanElement>(null);
  // Portalled with its probe: a card's own box (a blur, a transform) would otherwise be what the probe measures.
  return createPortal(
    <>
      <PageFrameProbe ref={frame} />
      <BottomSheet
        id={id}
        name="project-panel"
        title={title}
        onClose={onClose}
        frame={frame}
        dragFrom="head"
        fill={0.9}
        under
        initialFocus={(panel) => panel.querySelector<HTMLElement>(CREATION_FOCUS) ?? panel}
      >
        <div className="flex min-h-0 flex-1 flex-col" data-project-panel="">{children}</div>
      </BottomSheet>
    </>,
    document.body,
  );
}
