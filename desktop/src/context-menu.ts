import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron';
import { shellText } from './shell-i18n.js';

/**
 * The right-click menu of the interface's pages (TODO #1133). Electron shows
 * none by default: without it a right click in a field does nothing, and a
 * user who pastes with the mouse (a sign-in code, a key) is stuck. The
 * built-in browser has its own menu (`native-browser.ts`).
 *
 * Built from the page's own report of what is under the pointer, so the
 * menu offers exactly what the field allows:
 * - an editable field: Cut, Copy, Paste, Select All, each enabled per
 *   `editFlags`, preceded by the spelling suggestions of a misspelled word;
 * - a password field: Paste and Select All only, its value never leaves
 *   through the clipboard;
 * - a link: Open in browser and Open in Timon's browser (http(s) only), Copy
 *   link; Copy follows below a separator when text is also selected;
 * - a selection outside a field: Copy;
 * - anything else: no menu.
 */

/** The fields of `ContextMenuParams` the menu reads: the tests build them by hand. */
export type ContextMenuInput = Pick<ContextMenuParams,
  'isEditable' | 'editFlags' | 'selectionText' | 'misspelledWord' | 'dictionarySuggestions' | 'formControlType' | 'linkURL'>;

/**
 * What the link items do. `openInTimonBrowser` is absent where there is no
 * built-in browser to reach (a standalone app's window): the item is then not offered.
 */
export interface LinkActions {
  /** The system browser, through the same filter as a left click. */
  openExternal(url: string): void;
  openInTimonBrowser?(url: string): void;
  copyText(text: string): void;
}

/** What the items act on: the page's `webContents`. */
export interface ContextMenuTarget {
  cut(): void;
  copy(): void;
  paste(): void;
  selectAll(): void;
  replaceMisspelling(text: string): void;
}

/** Chromium offers up to five; more would push the edit items off a short screen. */
const MAX_SUGGESTIONS = 5;

/**
 * The items of the menu, or an empty list when there is nothing to offer.
 * The shortcuts are shown, not registered: the Edit menu already holds them.
 */
export function contextMenuTemplate(params: ContextMenuInput, target: ContextMenuTarget, locale: string, links?: LinkActions): MenuItemConstructorOptions[] {
  const t = shellText(locale);
  if (!params.isEditable) {
    const items: MenuItemConstructorOptions[] = [];
    const link = links ? params.linkURL : '';
    if (links && link) {
      // Only a web address can be opened in a browser; a `mailto:` or another scheme can only be copied.
      if (/^https?:/i.test(link)) {
        items.push({ label: t('contextMenu.openLink'), click: () => links.openExternal(link) });
        const inTimon = links.openInTimonBrowser;
        if (inTimon) items.push({ label: t('contextMenu.openLinkInTimon'), click: () => inTimon(link) });
      }
      items.push({ label: t('contextMenu.copyLink'), click: () => links.copyText(link) });
    }
    if (params.selectionText.trim() !== '') {
      if (items.length > 0) items.push({ type: 'separator' });
      items.push({ label: t('contextMenu.copy'), accelerator: 'CmdOrCtrl+C', registerAccelerator: false, click: () => target.copy() });
    }
    return items;
  }
  // Since Electron 33 the password field is reported as `formControlType`; `inputFieldType` is gone.
  const secret = params.formControlType === 'input-password';
  const items: MenuItemConstructorOptions[] = [];
  const suggestions = params.misspelledWord ? params.dictionarySuggestions.slice(0, MAX_SUGGESTIONS) : [];
  for (const word of suggestions) items.push({ label: word, click: () => target.replaceMisspelling(word) });
  if (items.length > 0) items.push({ type: 'separator' });
  const flags = params.editFlags;
  if (!secret) {
    items.push({ label: t('contextMenu.cut'), accelerator: 'CmdOrCtrl+X', registerAccelerator: false, enabled: flags.canCut, click: () => target.cut() });
    items.push({ label: t('contextMenu.copy'), accelerator: 'CmdOrCtrl+C', registerAccelerator: false, enabled: flags.canCopy, click: () => target.copy() });
  }
  items.push({ label: t('contextMenu.paste'), accelerator: 'CmdOrCtrl+V', registerAccelerator: false, enabled: flags.canPaste, click: () => target.paste() });
  items.push({ type: 'separator' });
  items.push({ label: t('contextMenu.selectAll'), accelerator: 'CmdOrCtrl+A', registerAccelerator: false, enabled: flags.canSelectAll, click: () => target.selectAll() });
  return items;
}
