import { TreeNodeInput } from '../state/journalActions';

export type ParsedOutlineNode = TreeNodeInput & {
  key: string;
  depth: number;
};

const BULLET_RE = /^(?:[-*•–—]|\d+[.)])\s+/;

const countIndent = (rawLine: string): number => {
  let spaces = 0;
  for (let i = 0; i < rawLine.length; i += 1) {
    const ch = rawLine[i];
    if (ch === ' ') spaces += 1;
    else if (ch === '\t') spaces += 2;
    else break;
  }
  return spaces;
};

/**
 * Parses a pasted indented outline or bulleted list into a flat parent-before-child
 * TreeNodeInput list suitable for createJournalTree.
 *
 * Supports:
 * - A non-bullet heading line followed by unindented `- ` bullets (the heading becomes parent)
 * - Indented bullet lists (`- `, `* `, `• `, `1. `, etc.)
 * - Plain space/tab indented lines
 */
export const parseOutlineText = (text: string): ParsedOutlineNode[] => {
  const rawLines = text.split(/\r?\n/);
  const parsed: Array<{ rawIndent: number; isBullet: boolean; title: string }> = [];

  for (const raw of rawLines) {
    if (!raw.trim()) continue;
    const rawIndent = countIndent(raw);
    const trimmed = raw.trim();
    const isBullet = BULLET_RE.test(trimmed);
    const title = (isBullet ? trimmed.replace(BULLET_RE, '') : trimmed).trim();
    if (!title) continue;
    parsed.push({ rawIndent, isBullet, title });
  }

  if (parsed.length === 0) return [];

  // If line 0 is a non-bullet heading at indent 0 and any bullet starts at indent 0,
  // shift bullets down by 1 level so they nest cleanly under the heading.
  const hasTopHeading =
    !parsed[0].isBullet &&
    parsed[0].rawIndent === 0 &&
    parsed.slice(1).some((l) => l.isBullet && l.rawIndent === 0);

  const stack: Array<{ indent: number; key: string; depth: number }> = [];
  const result: ParsedOutlineNode[] = [];

  parsed.forEach((line, idx) => {
    const key = `n${idx}`;
    const effectiveIndent =
      line.isBullet && hasTopHeading ? line.rawIndent + 1 : line.rawIndent;

    while (stack.length > 0 && stack[stack.length - 1].indent >= effectiveIndent) {
      stack.pop();
    }

    const parent = stack.length > 0 ? stack[stack.length - 1] : null;
    const depth = parent ? parent.depth + 1 : 0;

    result.push({
      key,
      ...(parent ? { parentKey: parent.key } : {}),
      title: line.title,
      depth,
    });

    stack.push({ indent: effectiveIndent, key, depth });
  });

  return result;
};
