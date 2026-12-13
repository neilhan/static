import React, { useMemo, useState } from 'react';
import {
  addMonthsClamped,
  collectSubtreeIds,
  containerDisplayLabel,
} from '../core/tree';
import { ContainerKind, ContainerRef, JournalItem } from '../core/types';
import { addDays } from '../state/journalActions';

type MoveFormProps = {
  itemId: string;
  currentContainer: ContainerRef;
  currentParentId: string | null;
  allItems: JournalItem[];
  todayStr: string;
  onMove: (target: ContainerRef, targetParentId?: string | null) => void;
  onCancel: () => void;
};

const getMondayOfDate = (dateStr: string): string => {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMon = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMon);
  return dt.toISOString().slice(0, 10);
};

export const MoveForm: React.FC<MoveFormProps> = ({
  itemId,
  currentContainer,
  currentParentId,
  allItems,
  todayStr,
  onMove,
  onCancel,
}) => {
  const isNested = currentParentId !== null;
  const [findQuery, setFindQuery] = useState('');
  const [kind, setKind] = useState<ContainerKind>(currentContainer.kind);
  const [dayVal, setDayVal] = useState<string>(
    currentContainer.kind === 'day'
      ? currentContainer.key
      : currentContainer.kind === 'week'
        ? currentContainer.key.replace(/^week-/, '')
        : todayStr
  );
  const [monthVal, setMonthVal] = useState<string>(
    currentContainer.kind === 'month'
      ? currentContainer.key
      : todayStr.slice(0, 7)
  );
  const [yearVal, setYearVal] = useState<string>(
    currentContainer.kind === 'year'
      ? currentContainer.key
      : todayStr.slice(0, 4)
  );

  const itemsById = useMemo(
    () => new Map(allItems.map((i) => [i.id, i])),
    [allItems]
  );

  const excludedIds = useMemo(
    () => collectSubtreeIds(allItems, itemId),
    [allItems, itemId]
  );

  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) return [];

    const getBreadcrumb = (item: JournalItem): string => {
      const parts: string[] = [item.title];
      let cur = item.parentId ? itemsById.get(item.parentId) : undefined;
      let guard = 0;
      while (cur && guard < 6) {
        parts.unshift(cur.title);
        cur = cur.parentId ? itemsById.get(cur.parentId) : undefined;
        guard += 1;
      }
      return parts.join(' / ');
    };

    const scored: Array<{ item: JournalItem; label: string; containerLabel: string; score: number }> = [];
    for (const candidate of allItems) {
      if (candidate.status === 'archived' || candidate.calendar) continue;
      if (excludedIds.has(candidate.id)) continue;
      if (candidate.id === currentParentId) continue;

      const titleLower = candidate.title.toLowerCase();
      const containerLabel = containerDisplayLabel(candidate.container);
      const containerLower = containerLabel.toLowerCase();
      const fullLabel = getBreadcrumb(candidate);
      const fullLower = fullLabel.toLowerCase();

      let score = -1;
      if (titleLower.startsWith(q)) score = 0;
      else if (titleLower.includes(q)) score = 1;
      else if (fullLower.includes(q)) score = 2;
      else if (containerLower.includes(q)) score = 3;

      if (score >= 0) {
        // Prefer open items over done items
        const statusPenalty = candidate.status === 'done' ? 10 : 0;
        scored.push({
          item: candidate,
          label: fullLabel,
          containerLabel,
          score: score + statusPenalty,
        });
      }
    }

    scored.sort((a, b) => a.score - b.score || a.label.localeCompare(b.label));
    return scored.slice(0, 12);
  }, [allItems, currentParentId, excludedIds, findQuery, itemsById]);

  const targetContainer = useMemo((): ContainerRef | null => {
    switch (kind) {
      case 'day':
        return /^\d{4}-\d{2}-\d{2}$/.test(dayVal)
          ? { kind: 'day', key: dayVal }
          : null;
      case 'week':
        return /^\d{4}-\d{2}-\d{2}$/.test(dayVal)
          ? { kind: 'week', key: `week-${getMondayOfDate(dayVal)}` }
          : null;
      case 'month':
        return /^\d{4}-\d{2}$/.test(monthVal)
          ? { kind: 'month', key: monthVal }
          : null;
      case 'year':
        return /^\d{4}$/.test(yearVal)
          ? { kind: 'year', key: yearVal }
          : null;
      case 'notes':
        return { kind: 'notes', key: 'notes' };
    }
  }, [kind, dayVal, monthVal, yearVal]);

  const alreadyThere =
    !isNested &&
    targetContainer !== null &&
    targetContainer.kind === currentContainer.kind &&
    targetContainer.key === currentContainer.key;

  const baseDay =
    currentContainer.kind === 'day' && currentContainer.key > todayStr
      ? currentContainer.key
      : todayStr;
  const isAlreadyToday =
    !isNested &&
    currentContainer.kind === 'day' &&
    currentContainer.key === todayStr;
  const isAlreadyNotes =
    !isNested && currentContainer.kind === 'notes';

  const quickTargets: Array<{ label: string; target: ContainerRef }> = [
    ...(!isAlreadyToday
      ? [{ label: 'Today', target: { kind: 'day' as const, key: todayStr } }]
      : []),
    { label: 'Next Day', target: { kind: 'day', key: addDays(baseDay, 1) } },
    {
      label: 'Next Week',
      target: {
        kind: 'week',
        key: `week-${addDays(getMondayOfDate(todayStr), 7)}`,
      },
    },
    {
      label: 'Next Month',
      target: {
        kind: 'month',
        key: addMonthsClamped(todayStr, 1).slice(0, 7),
      },
    },
    ...(!isAlreadyNotes
      ? [{ label: 'Notes', target: { kind: 'notes' as const, key: 'notes' } }]
      : []),
  ];

  return (
    <div className="move-form-wrap">
      <div className="inline-move-bar">
        {quickTargets.map((qt) => {
          const isSame =
            !isNested &&
            qt.target.kind === currentContainer.kind &&
            qt.target.key === currentContainer.key;
          return (
            <button
              key={qt.label}
              type="button"
              className="btn-sm"
              disabled={isSame}
              onClick={() => onMove(qt.target, null)}
            >
              {qt.label}
            </button>
          );
        })}
      </div>

      <div className="move-find-wrap">
        <input
          type="search"
          className="move-find-input"
          placeholder="Move under item (type to find)…"
          value={findQuery}
          onChange={(e) => setFindQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              if (findQuery) setFindQuery('');
              else onCancel();
            } else if (e.key === 'Enter' && findMatches.length > 0) {
              e.preventDefault();
              const top = findMatches[0].item;
              onMove(top.container, top.id);
            }
          }}
          aria-label="Find item to move under"
        />
        {findQuery.trim().length > 0 && (
          <div className="move-find-results" role="listbox">
            {findMatches.length === 0 ? (
              <div className="move-find-empty">No matching items</div>
            ) : (
              findMatches.map(({ item: candidate, label, containerLabel }) => (
                <button
                  key={candidate.id}
                  type="button"
                  className="move-find-item"
                  onClick={() => onMove(candidate.container, candidate.id)}
                >
                  <span className="move-find-title">{label}</span>
                  <span className="move-find-meta">{containerLabel}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <div className="inline-move-bar">
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as ContainerKind)}
          aria-label="Move target type"
        >
          <option value="day">Day</option>
          <option value="week">Week</option>
          <option value="month">Month</option>
          <option value="year">Year</option>
          <option value="notes">Notes</option>
        </select>

        {(kind === 'day' || kind === 'week') && (
          <input
            type="date"
            value={dayVal}
            onChange={(e) => setDayVal(e.target.value)}
            aria-label={kind === 'week' ? 'Pick any day in target week' : 'Target date'}
          />
        )}

        {kind === 'month' && (
          <input
            type="month"
            value={monthVal}
            onChange={(e) => setMonthVal(e.target.value)}
            aria-label="Target month"
          />
        )}

        {kind === 'year' && (
          <input
            type="number"
            min={2000}
            max={2100}
            value={yearVal}
            onChange={(e) => setYearVal(e.target.value)}
            aria-label="Target year"
            style={{ width: '5.5rem' }}
          />
        )}

        <button
          type="button"
          className="btn-primary btn-sm"
          disabled={!targetContainer || alreadyThere}
          onClick={() => {
            if (targetContainer) onMove(targetContainer, null);
          }}
        >
          Move
        </button>
        <button type="button" className="btn-sm btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
};
