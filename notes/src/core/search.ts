import { containerDisplayLabel } from './tree';
import { JournalItem } from './types';

export const tokenizeQuery = (query: string): string[] =>
  query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

/**
 * Order-independent, partial-word matching across item fields.
 * Every whitespace-separated token must appear as a substring in at least one
 * searchable field (title, optional extra context like breadcrumb, body, or container).
 * Lower score = better match; returns null if any token fails to match.
 */
export const scoreItemSearch = (
  item: JournalItem,
  tokens: string[],
  options?: {
    includeBody?: boolean;
    extraText?: string;
    fullQuery?: string;
  }
): number | null => {
  if (tokens.length === 0) return null;

  const titleLower = item.title.toLowerCase();
  const extraLower = (options?.extraText ?? '').toLowerCase();
  const containerLower = containerDisplayLabel(item.container).toLowerCase();
  const bodyLower = options?.includeBody !== false ? item.body.toLowerCase() : '';

  const combined = `${titleLower} ${extraLower} ${containerLower} ${bodyLower}`;
  for (const tok of tokens) {
    if (!combined.includes(tok)) return null;
  }

  const allInTitle = tokens.every((t) => titleLower.includes(t));
  const allInTitleOrExtra =
    allInTitle ||
    tokens.every(
      (t) => titleLower.includes(t) || extraLower.includes(t) || containerLower.includes(t)
    );

  let score = 30;
  if (allInTitle) {
    score = 10;
    const full = (options?.fullQuery ?? '').trim().toLowerCase();
    if (full && titleLower.startsWith(full)) score = 0;
    else if (titleLower.startsWith(tokens[0])) score = 4;
    else if (full && titleLower.includes(full)) score = 6;
  } else if (allInTitleOrExtra) {
    score = 20;
  }

  if (item.status === 'done') score += 5;
  return score;
};
