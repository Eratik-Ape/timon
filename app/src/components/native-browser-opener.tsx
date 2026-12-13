'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { BROWSER_PANEL_OPEN, BROWSER_PANEL_QUERY, BROWSER_PANEL_TOGGLE, publishBrowserPanelState, requestBrowserNavigate } from '@/lib/browser-panel-bus';
import { desktopBridge } from '@/lib/desktop';
import { activateIslandTab, closeIslandTab, islandTabOf, openInIsland, useIslandBus } from '@/lib/island-bus';
import type { IslandContent } from '@/lib/island-tree';

/** The browser as a content of the island workspace (`components/browser-island.tsx` registers it). */
export const BROWSER_ISLAND_KEY = 'view';
export const BROWSER_ISLAND_TYPE = `@timon/browser-embedded:${BROWSER_ISLAND_KEY}`;

/**
 * "Open the browser", mounted once at the root of the app. The browser has no
 * window any more: it is an island (`browser-island.tsx`), one per agent — a
 * profile has one native view and one control lease. The toggles of the chat
 * and the nav rail (`browser-panel-bus.ts`) land here: the first opens it as a
 * popup over the page, the next one closes it.
 */
export function NativeBrowserPanel() {
  const pathname = usePathname();
  const params = useSearchParams();
  const agent = params.get('agent') || '';
  const bus = useIslandBus();
  const islandTab = agent ? islandTabOf(bus, BROWSER_ISLAND_TYPE, (p) => p.agent === agent) : null;
  const tabRef = useRef(islandTab);
  tabRef.current = islandTab;
  const contentRef = useRef<IslandContent | null>(null);
  // No mission: the island outlives the conversation it opens beside, and follows the chat instead.
  contentRef.current = pathname === '/chat' && agent
    ? { type: BROWSER_ISLAND_TYPE, params: { agent, display: 'auto' } }
    : null;
  useEffect(() => {
    const show = () => {
      const tab = tabRef.current;
      if (tab) activateIslandTab(tab.id);
      else if (contentRef.current) openInIsland(contentRef.current, { edge: 'float' });
    };
    const toggle = () => {
      const tab = tabRef.current;
      if (tab) closeIslandTab(tab.id);
      else show();
    };
    const query = () => publishBrowserPanelState(!!tabRef.current);
    window.addEventListener(BROWSER_PANEL_TOGGLE, toggle);
    window.addEventListener(BROWSER_PANEL_QUERY, query);
    window.addEventListener(BROWSER_PANEL_OPEN, show);
    return () => {
      window.removeEventListener(BROWSER_PANEL_TOGGLE, toggle);
      window.removeEventListener(BROWSER_PANEL_QUERY, query);
      window.removeEventListener(BROWSER_PANEL_OPEN, show);
    };
  }, []);
  useEffect(() => { publishBrowserPanelState(!!islandTab); }, [islandTab]);
  // "Open in Timon's browser" on a link (the desktop's right-click menu). Away from a chat there is
  // no agent whose browser to open: the link goes to the system browser, as a left click does.
  useEffect(() => desktopBridge()?.browser?.onOpenUrl?.((url) => {
    if (!tabRef.current && !contentRef.current) { window.open(url, '_blank', 'noopener'); return; }
    requestBrowserNavigate(url);
    window.dispatchEvent(new CustomEvent(BROWSER_PANEL_OPEN));
  }), []);
  return null;
}
