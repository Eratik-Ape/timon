'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { ArrowDown } from 'lucide-react';

import { cn } from '@/lib/utils';
import { t as i18n } from '@/lib/i18n';

/**
 * Whether the thread offers its way back to the end: once the reader is
 * further from the bottom than the distance the thread still follows from
 * (`followSlack`), new turns no longer bring them down, so the only way back
 * was to scroll the whole way.
 */
export function offersJumpToLatest(
  box: { scrollHeight: number; scrollTop: number; clientHeight: number },
  followSlack: number,
): boolean {
  return box.scrollHeight - box.scrollTop - box.clientHeight > followSlack;
}

/**
 * The button that brings a reader who went up the thread back to its last
 * message. It floats over the bottom of the thread, centred on the reading
 * column, and only while the thread is away from its end. When the thread
 * grows meanwhile (the agent keeps answering), it says so.
 *
 * Its container has no height: placed right under the scroller, it takes no
 * room from the thread or the composer.
 */
export function JumpToLatest({
  scrollRef,
  followSlack,
  onJump,
  compact = false,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  followSlack: number;
  /** Called before the scroll: the thread follows new turns again from here. */
  onJump: () => void;
  compact?: boolean;
}) {
  const [shown, setShown] = useState(false);
  const [fresh, setFresh] = useState(false);
  /** Thread geometry when the reader left its end: growth below the viewport
   *  (`fromBottom` increases with `scrollHeight`) is new messages, whereas
   *  older history prepended above keeps `fromBottom` unchanged. */
  const leftAt = useRef<{ height: number; fromBottom: number } | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const away = offersJumpToLatest(el, followSlack);
      const fromBottom = el.scrollHeight - el.scrollTop;
      if (!away) {
        leftAt.current = null;
        setFresh(false);
      } else if (leftAt.current === null) {
        leftAt.current = { height: el.scrollHeight, fromBottom };
      } else if (el.scrollHeight > leftAt.current.height && fromBottom > leftAt.current.fromBottom) {
        leftAt.current = { height: el.scrollHeight, fromBottom };
        setFresh(true);
      } else {
        leftAt.current = { height: el.scrollHeight, fromBottom };
      }
      setShown(away);
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    // The thread also grows without a scroll event: a turn arriving while the
    // reader is up the thread is exactly the case to tell them about.
    const grow = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (grow) {
      grow.observe(el);
      for (const child of Array.from(el.children)) grow.observe(child);
    }
    return () => {
      el.removeEventListener('scroll', measure);
      grow?.disconnect();
    };
  }, [scrollRef, followSlack]);

  const jump = () => {
    const el = scrollRef.current;
    if (!el) return;
    onJump();
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: still ? 'auto' : 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  };

  const label = fresh ? i18n('chatPage.newMessagesBelow') : i18n('chatPage.jumpToLatest');
  return (
    <div className="relative z-20 h-0" data-jump-to-latest-host="">
      <button
        type="button"
        onClick={jump}
        aria-label={i18n('chatPage.jumpToLatest')}
        title={i18n('chatPage.jumpToLatest')}
        tabIndex={shown ? 0 : -1}
        aria-hidden={!shown}
        data-jump-to-latest={shown ? (fresh ? 'fresh' : '') : undefined}
        className={cn(
          'absolute left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background/90 text-muted-foreground shadow-md backdrop-blur',
          'transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none',
          'hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          compact ? 'bottom-2 h-7 px-2.5 text-[11.5px]' : 'bottom-3 h-8 px-3 text-[12px]',
          fresh && 'text-foreground',
          shown ? 'opacity-100' : 'pointer-events-none translate-y-2 opacity-0',
        )}
      >
        <ArrowDown className="size-3.5 shrink-0" />
        {fresh && <span>{label}</span>}
      </button>
    </div>
  );
}
