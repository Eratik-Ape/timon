/**
 * Flip the n-th task-list checkbox (`- [ ]` / `- [x]`) of a Markdown source.
 *
 * The rendered HTML shows one `<input type="checkbox">` per task item, in
 * source order, so the index of the box a person clicked is the index of the
 * item to flip here. Fenced and indented code are skipped, as the renderer
 * does not make checkboxes of them.
 */

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ITEM = /^(\s*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])(\]\s+\S)/;
const LIST_MARKER = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;

/** Where each task item's state character sits in `source`, in order. */
function taskItemOffsets(source: string): number[] {
  const offsets: number[] = [];
  let fence: { ch: string; len: number } | null = null;
  let inList = false;
  let afterBlank = true;
  let pos = 0;
  for (const line of source.split('\n')) {
    const start = pos;
    pos += line.length + 1;
    const blank = line.trim() === '';
    const fenceHit = FENCE.exec(line);
    if (fence) {
      // A closing fence uses the same character, at least as long, with nothing after it.
      if (fenceHit && fenceHit[1]![0] === fence.ch && fenceHit[1]!.length >= fence.len && line.trim() === fenceHit[1]) fence = null;
      continue;
    }
    if (fenceHit) {
      fence = { ch: fenceHit[1]![0]!, len: fenceHit[1]!.length };
      afterBlank = false;
      continue;
    }
    if (blank) { afterBlank = true; continue; }
    const indent = /^ */.exec(line)![0].length;
    const tabbed = line.startsWith('\t');
    // Four columns of indent after a blank line, outside any list, is a code block.
    if ((indent >= 4 || tabbed) && afterBlank && !inList) continue;
    const m = ITEM.exec(line);
    if (m) offsets.push(start + m[1]!.length);
    if (LIST_MARKER.test(line)) inList = true;
    else if (indent === 0 && !tabbed) inList = false;
    afterBlank = false;
  }
  return offsets;
}

/** The number of task-list checkboxes in `source`. */
export function countTaskItems(source: string): number {
  return taskItemOffsets(source).length;
}

/**
 * `source` with the `index`-th (0-based) checkbox flipped: `[ ]` becomes `[x]`,
 * `[x]` or `[X]` becomes `[ ]`. Returns `null` when there is no such checkbox.
 */
export function toggleTaskItem(source: string, index: number): string | null {
  const at = taskItemOffsets(source)[index];
  if (at === undefined) return null;
  return `${source.slice(0, at)}${source[at] === ' ' ? 'x' : ' '}${source.slice(at + 1)}`;
}
