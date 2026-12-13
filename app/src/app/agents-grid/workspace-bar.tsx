'use client';

/**
 * The workspace bar of the Projects view: "All", then every workspace with its
 * colour and its count (the resting workspaces, dimmed, then "To sort"). A
 * click shows only that workspace; the order and the counts come from
 * `workspace-filter.ts`.
 *
 * On a wide screen it is a quiet column on the left of the projects, sticking
 * while they scroll: no surface of its own, only the chosen entry gets one.
 * Below `lg` it becomes a row that scrolls sideways above them.
 *
 * Showing one workspace hides the others' sections, which were the drop
 * targets that move a project: so every workspace entry accepts a dropped
 * project card too.
 */

import { useState, type DragEvent, type ReactNode } from 'react';
import { Layers } from 'lucide-react';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { PoleRecord } from '@/app/agents/agents-client';
import type { ProjectSection } from './project-sections';
import type { WorkspaceBarEntry } from './workspace-filter';
import { draggedProject, PROJECT_DRAG_TYPE, WorkspaceDot, type SectionGroup } from './workspace-section';

const ENTRY = 'flex min-w-0 shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] outline-none transition-colors motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring lg:shrink';
/** Off: the page's first step in the row, no surface at all in the column. */
const ENTRY_OFF = 'bg-[var(--timon-step-1)] text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground lg:bg-transparent';
const ENTRY_ON = 'bg-foreground/[0.08] font-medium text-foreground';

function Entry({ label, count, on, dimmed = false, onSelect, onDropProject, children }: {
  label: string;
  count: number;
  on: boolean;
  dimmed?: boolean;
  onSelect: () => void;
  /** A project card dropped here; absent on "All", which is no workspace. */
  onDropProject?: (slug: string) => void;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  const accept = (event: DragEvent) => {
    if (!onDropProject || !draggedProject(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (!over) setOver(true);
  };
  return (
    <li className="flex shrink-0 lg:shrink">
      <button
        type="button"
        aria-pressed={on}
        onClick={onSelect}
        onDragEnter={accept}
        onDragOver={accept}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          setOver(false);
          if (!onDropProject || !draggedProject(event)) return;
          event.preventDefault();
          const slug = event.dataTransfer.getData(PROJECT_DRAG_TYPE);
          if (slug) onDropProject(slug);
        }}
        className={cn(ENTRY, 'w-full', on ? ENTRY_ON : ENTRY_OFF, dimmed && !on && 'opacity-60', over && 'ring-2 ring-primary/40')}
      >
        {children}
        <span className="min-w-0 truncate">{label}</span>
        <span className="ml-auto shrink-0 pl-1 text-[11.5px] tabular-nums text-muted-foreground">{count}</span>
      </button>
    </li>
  );
}

export function WorkspaceBar({ entries, total, choice, onChoose, canManage, onDropProject, className }: {
  entries: readonly WorkspaceBarEntry<SectionGroup>[];
  /** Every project of the page: the count of "All". */
  total: number;
  /** The workspace shown; `null` for all of them. */
  choice: string | null;
  onChoose: (key: string | null) => void;
  canManage: boolean;
  onDropProject: (slug: string, section: ProjectSection<SectionGroup>) => void;
  className?: string;
}) {
  return (
    <nav aria-label={t('agentsGrid.workspaceBar.label')} className={className} data-workspace-bar>
      <ul className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] lg:flex-col lg:gap-0.5 lg:overflow-visible lg:pb-0 [&::-webkit-scrollbar]:hidden">
        <Entry label={t('agentsGrid.workspaceBar.all')} count={total} on={choice === null} onSelect={() => onChoose(null)}>
          <Layers aria-hidden className="size-3.5 shrink-0" />
        </Entry>
        {entries.map((entry) => {
          const workspace = entry.section.workspace as PoleRecord | null;
          return (
            <Entry
              key={entry.key}
              label={workspace?.name ?? t('projectSections.unsorted')}
              count={entry.count}
              on={choice === entry.key}
              dimmed={entry.resting}
              onSelect={() => onChoose(choice === entry.key ? null : entry.key)}
              onDropProject={canManage ? (slug) => onDropProject(slug, entry.section) : undefined}
            >
              <WorkspaceDot workspace={workspace} />
            </Entry>
          );
        })}
      </ul>
    </nav>
  );
}
