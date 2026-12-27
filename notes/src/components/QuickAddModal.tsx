import React, { useEffect, useMemo, useState } from 'react';
import { parseOutlineText } from '../core/outlineImport';
import { ContainerRef } from '../core/types';
import { addDays, TreeNodeInput } from '../state/journalActions';

type QuickAddKind =
  | 'today'
  | 'tomorrow'
  | 'day'
  | 'week'
  | 'month'
  | 'year'
  | 'notes';

type QuickAddMode = 'single' | 'import';

type QuickAddModalProps = {
  todayStr: string;
  selectedDay: string;
  onAdd: (params: {
    title: string;
    body?: string;
    container: ContainerRef;
    time?: string;
  }) => void;
  onImportTree: (params: {
    container: ContainerRef;
    nodes: TreeNodeInput[];
  }) => void;
  onClose: () => void;
};

const getMondayOfDate = (dateStr: string): string => {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMon);
  return dt.toISOString().slice(0, 10);
};

export const QuickAddModal: React.FC<QuickAddModalProps> = ({
  todayStr,
  selectedDay,
  onAdd,
  onImportTree,
  onClose,
}) => {
  const [mode, setMode] = useState<QuickAddMode>('single');
  const [text, setText] = useState('');
  const [importText, setImportText] = useState('');
  const [when, setWhen] = useState<QuickAddKind>(
    selectedDay === todayStr ? 'today' : 'day'
  );
  const [dayVal, setDayVal] = useState(selectedDay);
  const [monthVal, setMonthVal] = useState(todayStr.slice(0, 7));
  const [yearVal, setYearVal] = useState(todayStr.slice(0, 4));
  const [timeVal, setTimeVal] = useState('');

  const targetContainer = useMemo((): ContainerRef | null => {
    switch (when) {
      case 'today':
        return { kind: 'day', key: todayStr };
      case 'tomorrow':
        return { kind: 'day', key: addDays(todayStr, 1) };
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
  }, [when, todayStr, dayVal, monthVal, yearVal]);

  const lines = text.split(/\r?\n/);
  const title = (lines[0] ?? '').trim();
  const body = lines.slice(1).join('\n').trim();
  const isDayTarget = when === 'today' || when === 'tomorrow' || when === 'day';

  const parsedTree = useMemo(
    () => (mode === 'import' ? parseOutlineText(importText) : []),
    [mode, importText]
  );

  const handleSubmit = () => {
    if (!targetContainer) return;
    if (mode === 'import') {
      if (parsedTree.length === 0) return;
      onImportTree({ container: targetContainer, nodes: parsedTree });
      onClose();
      return;
    }
    if (!title) return;
    onAdd({
      title,
      body: body || undefined,
      container: targetContainer,
      time: isDayTarget && timeVal ? timeVal : undefined,
    });
    onClose();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const canSubmit =
    Boolean(targetContainer) &&
    (mode === 'import' ? parsedTree.length > 0 : Boolean(title));

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'import' ? 'Import Outline' : 'New Item'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="mode-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'single'}
              className={`mode-tab ${mode === 'single' ? 'active' : ''}`}
              onClick={() => setMode('single')}
            >
              New Item
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'import'}
              className={`mode-tab ${mode === 'import' ? 'active' : ''}`}
              onClick={() => {
                setMode('import');
                setWhen('notes');
              }}
            >
              Import Tree
            </button>
          </div>
          <button type="button" className="btn-sm btn-ghost" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="modal-body">
          {mode === 'single' ? (
            <label className="field">
              <span>Title (Shift+Enter for details)</span>
              <textarea
                rows={3}
                autoFocus
                placeholder="First line = title&#10;Optional details..."
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSubmit();
                  }
                  if (e.key === 'Escape') {
                    onClose();
                  }
                }}
              />
            </label>
          ) : (
            <>
              <label className="field">
                <span>Paste heading & indented bullets</span>
                <textarea
                  rows={8}
                  autoFocus
                  className="import-textarea"
                  placeholder={
                    'Parent title\n- Sub-item 1\n- Sub-item 2\n  - Nested detail'
                  }
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                />
              </label>

              {parsedTree.length > 0 && (
                <div className="import-preview">
                  <div className="import-preview-label">
                    Preview ({parsedTree.length} items)
                  </div>
                  <div className="import-preview-list">
                    {parsedTree.map((node) => (
                      <div
                        key={node.key}
                        className="import-preview-row"
                        style={{ paddingLeft: `${node.depth * 14}px` }}
                      >
                        <span className="import-preview-dot">•</span>
                        <span>{node.title}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <label className="field">
            <span>{mode === 'import' ? 'Destination' : 'When'}</span>
            <select
              value={when}
              onChange={(e) => setWhen(e.target.value as QuickAddKind)}
            >
              <option value="today">Today ({todayStr})</option>
              <option value="tomorrow">Tomorrow ({addDays(todayStr, 1)})</option>
              <option value="day">Pick a day…</option>
              <option value="week">Week (rough plan)</option>
              <option value="month">Month (rough plan)</option>
              <option value="year">Year (rough plan)</option>
              <option value="notes">Notes</option>
            </select>
          </label>

          {(when === 'day' || when === 'week') && (
            <label className="field">
              <span>{when === 'week' ? 'Any day in target week' : 'Date'}</span>
              <input
                type="date"
                value={dayVal}
                onChange={(e) => setDayVal(e.target.value)}
              />
            </label>
          )}

          {when === 'month' && (
            <label className="field">
              <span>Month</span>
              <input
                type="month"
                value={monthVal}
                onChange={(e) => setMonthVal(e.target.value)}
              />
            </label>
          )}

          {when === 'year' && (
            <label className="field">
              <span>Year</span>
              <input
                type="number"
                min={2000}
                max={2100}
                value={yearVal}
                onChange={(e) => setYearVal(e.target.value)}
              />
            </label>
          )}

          {mode === 'single' && isDayTarget && (
            <label className="field">
              <span>Time (optional)</span>
              <input
                type="time"
                value={timeVal}
                onChange={(e) => setTimeVal(e.target.value)}
              />
            </label>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-sm btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!canSubmit}
            onClick={handleSubmit}
          >
            {mode === 'import'
              ? `Import (${parsedTree.length})`
              : 'Add'}
          </button>
        </div>
      </div>
    </div>
  );
};
