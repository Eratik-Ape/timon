'use client';

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { PendingImage } from '@/components/chat/chat-types';
import type { PendingFile } from '@/lib/attachments';

/**
 * The images and files attached in a composer and not sent yet, kept per
 * conversation like its text draft (`useComposerDraft`).
 *
 * Every conversation mounts its own chat tree (`ChatClient` is keyed by agent
 * and mission), so attachments held in that tree's state were lost as soon as
 * the user opened another conversation, while the text typed next to them
 * came back. They are kept here, under the draft's key, and a remounted
 * composer starts from what it held.
 *
 * Memory only, on purpose: a message carries up to `MAX_TURN_BYTES` of base64,
 * well past what localStorage holds, so attachments survive a conversation
 * switch but not a reload. A thumbnail's `blob:` URL stays valid for the
 * page's lifetime, so a kept image still shows; it is revoked when the image
 * is removed or sent, as before.
 */

type Stash = { images: PendingImage[]; files: PendingFile[] };

const stashes = new Map<string, Stash>();

function stashOf(key: string): Stash {
  return stashes.get(key) ?? { images: [], files: [] };
}

/** An empty draft leaves no entry: sending must leave nothing behind. */
function keep(key: string, stash: Stash): void {
  if (stash.images.length === 0 && stash.files.length === 0) stashes.delete(key);
  else stashes.set(key, stash);
}

function useStashedList<K extends keyof Stash>(
  key: string,
  field: K,
): [Stash[K], Dispatch<SetStateAction<Stash[K]>>] {
  const [value, setValue] = useState<Stash[K]>(() => stashOf(key)[field]);
  // Read by the setter so successive updates in one tick chain, and by async
  // adders (image compression) that resolve renders later.
  const valueRef = useRef(value);
  const keyRef = useRef(key);

  // The conversation on screen changed without a remount (a mission got
  // bound): show the attachments of the new one, as the text draft does.
  useEffect(() => {
    if (keyRef.current === key) return;
    keyRef.current = key;
    const next = stashOf(key)[field];
    valueRef.current = next;
    setValue(next);
  }, [key, field]);

  const set = useCallback<Dispatch<SetStateAction<Stash[K]>>>((update) => {
    const next = typeof update === 'function' ? update(valueRef.current) : update;
    valueRef.current = next;
    setValue(next);
    keep(keyRef.current, { ...stashOf(keyRef.current), [field]: next });
  }, [field]);

  return [value, set];
}

/** Images pending in the composer of the conversation `key` (`draftKey`). */
export function useComposerImages(key: string) {
  return useStashedList(key, 'images');
}

/** Files and long pastes pending in the composer of the conversation `key`. */
export function useComposerFiles(key: string) {
  return useStashedList(key, 'files');
}

/** Test seam: forget every kept attachment. */
export function resetComposerAttachmentsForTests(): void {
  stashes.clear();
}
