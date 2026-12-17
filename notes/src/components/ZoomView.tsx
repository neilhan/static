import React, { useEffect, useState } from 'react';
import { containerDisplayLabel } from '../core/tree';
import { ContainerRef, ItemStatus, JournalItem } from '../core/types';
import { AutoGrowTextarea } from './AutoGrowTextarea';
import { EditToolbar } from './EditToolbar';
import { InlineCreateAction, InlineCreateInput } from './InlineCreateInput';
import { MoveForm } from './MoveForm';
import { DragHoverState, OutlineRow } from './OutlineRow';

type ZoomViewProps = {
  item: JournalItem;
  allItems: JournalItem[];
  showDone: boolean;
  todayStr: string;
  onBack: () => void;
  onZoom: (id: string) => void;
  onToggleCollapse: (id: string) => void;
  onEditContent: (
    id: string,
    patch: { title?: string; body?: string; time?: string | undefined }
  ) => void;
  onSetStatus: (id: string, status: ItemStatus) => void;
  onAddSubItem: (
    parentId: string,
    title: string,
    body?: string,
    action?: InlineCreateAction
  ) => void;
  onReorder: (id: string, direction: 'up' | 'down') => void;
  onIndent: (id: string) => void;
  onOutdent: (id: string) => void;
  onMove: (id: string, target: ContainerRef, targetParentId?: string | null) => void;
  onDuplicate: (id: string, zoomToCopy?: boolean) => void;
  onDelete: (id: string) => void;
  dragState?: DragHoverState | null;
  onStartDrag?: (id: string) => void;
  focusTitleId?: string | null;
  onClearFocusTitle?: () => void;
};

export const ZoomView: React.FC<ZoomViewProps> = ({
  item,
  allItems,
  showDone,
  todayStr,
  onBack,
  onZoom,
  onToggleCollapse,
  onEditContent,
  onSetStatus,
  onAddSubItem,
  onReorder,
  onIndent,
  onOutdent,
  onMove,
  onDuplicate,
  onDelete,
  dragState,
  onStartDrag,
  focusTitleId,
  onClearFocusTitle,
}) => {
  const [title, setTitle] = useState(item.title);
  const [body, setBody] = useState(item.body);
  const [time, setTime] = useState(item.time ?? '');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [addingSub, setAddingSub] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  useEffect(() => {
    setTitle(item.title);
    setBody(item.body);
    setTime(item.time ?? '');
    setConfirmDelete(false);
    setEditingTitle(false);
    setEditingDetails(false);
    setDetailsExpanded(false);
  }, [item.id, item.title, item.body, item.time]);

  const siblingList = allItems
    .filter(
      (s) =>
        s.parentId === item.parentId &&
        s.container.kind === item.container.kind &&
        s.container.key === item.container.key &&
        s.status !== 'archived' &&
        (showDone || s.status !== 'done')
    )
    .sort((a, b) => a.order - b.order);
  const myIdx = siblingList.findIndex((s) => s.id === item.id);
  const canIndent = myIdx > 0 && !siblingList[myIdx - 1]?.calendar;
  const canOutdent = item.parentId !== null;
  const canMoveUp = myIdx > 0;
  const canMoveDown = myIdx !== -1 && myIdx < siblingList.length - 1;

  const isCalendar = Boolean(item.calendar);

  // Build ancestor chain
  const ancestors: JournalItem[] = [];
  let cursor = item.parentId
    ? allItems.find((i) => i.id === item.parentId) ?? null
    : null;
  while (cursor) {
    ancestors.unshift(cursor);
    cursor = cursor.parentId
      ? allItems.find((i) => i.id === cursor!.parentId) ?? null
      : null;
  }

  const subItems = allItems
    .filter(
      (c) =>
        c.parentId === item.id &&
        c.status !== 'archived' &&
        (showDone || c.status !== 'done')
    )
    .sort((a, b) => a.order - b.order);

  return (
    <div className="zoom-view">
      <div className="zoom-nav">
        <button type="button" className="btn-sm" onClick={onBack}>
          ‹ Back
        </button>
        <div className="breadcrumbs">
          <span className="crumb-container">
            {containerDisplayLabel(item.container)}
          </span>
          {ancestors.map((anc) => (
            <React.Fragment key={anc.id}>
              <span className="crumb-sep">/</span>
              <button
                type="button"
                className="crumb-link"
                onClick={() => onZoom(anc.id)}
              >
                {anc.title}
              </button>
            </React.Fragment>
          ))}
        </div>
      </div>

      <div className="zoom-card">
        {isCalendar ? (
          <h2 className="zoom-title">
            {item.title}{' '}
            {item.calendarUrl && (
              <a
                href={item.calendarUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-link"
              >
                📅 Open in Calendar
              </a>
            )}
          </h2>
        ) : (
          <input
            type="text"
            className="zoom-title-input"
            value={title}
            onFocus={() => setEditingTitle(true)}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                e.preventDefault();
                if (e.shiftKey && canOutdent) onOutdent(item.id);
                else if (!e.shiftKey && canIndent) onIndent(item.id);
                return;
              }
              if (e.key === 'Enter' && e.shiftKey) {
                e.preventDefault();
                const cleaned = title.replace(/\r?\n/g, ' ').trim();
                if (cleaned && cleaned !== item.title) {
                  onEditContent(item.id, { title: cleaned });
                }
                setEditingTitle(false);
                setEditingDetails(true);
                return;
              }
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
              if (e.key === 'Escape') {
                setTitle(item.title);
                e.currentTarget.blur();
              }
            }}
            onBlur={() => {
              const cleaned = title.replace(/\r?\n/g, ' ').trim();
              if (cleaned && cleaned !== item.title) {
                onEditContent(item.id, { title: cleaned });
              }
              setEditingTitle(false);
            }}
          />
        )}

        <div className="zoom-meta-row">
          <span className="status-pill">{item.status}</span>
          {item.container.kind === 'day' && !isCalendar && (
            <div className="time-editor">
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                onBlur={() =>
                  onEditContent(item.id, { time: time || undefined })
                }
              />
              {time && (
                <button
                  type="button"
                  className="btn-sm btn-ghost"
                  onClick={() => {
                    setTime('');
                    onEditContent(item.id, { time: undefined });
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          )}
          {!isCalendar && (
            <div className="zoom-quick-actions">
              <button
                type="button"
                className="btn-sm"
                onClick={() =>
                  onSetStatus(item.id, item.status === 'done' ? 'open' : 'done')
                }
              >
                {item.status === 'done' ? 'Reopen' : '✓ Done'}
              </button>
              <button
                type="button"
                className="btn-sm"
                onClick={() => setMoveOpen((v) => !v)}
              >
                → Move…
              </button>
              <button
                type="button"
                className="btn-sm"
                onClick={() => onDuplicate(item.id, true)}
              >
                Duplicate
              </button>
              <button
                type="button"
                className="btn-sm"
                onClick={() =>
                  onSetStatus(
                    item.id,
                    item.status === 'archived' ? 'open' : 'archived'
                  )
                }
              >
                {item.status === 'archived' ? 'Unarchive' : 'Archive'}
              </button>
              <button
                type="button"
                className="btn-sm danger-btn"
                onClick={() => {
                  if (!confirmDelete) {
                    setConfirmDelete(true);
                  } else {
                    onDelete(item.id);
                    onBack();
                  }
                }}
              >
                {confirmDelete ? 'Confirm delete?' : 'Delete'}
              </button>
            </div>
          )}
        </div>

        {moveOpen && !isCalendar && (
          <MoveForm
            itemId={item.id}
            currentContainer={item.container}
            currentParentId={item.parentId}
            allItems={allItems}
            todayStr={todayStr}
            onMove={(target, targetParentId) => {
              onMove(item.id, target, targetParentId ?? null);
              setMoveOpen(false);
            }}
            onCancel={() => setMoveOpen(false)}
          />
        )}

        {editingDetails && !isCalendar ? (
          <div className="zoom-details-block">
            <AutoGrowTextarea
              className="zoom-details-editor"
              rows={2}
              autoFocus
              placeholder="Add details..."
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onBlur={() => {
                if (body.trim() !== item.body) {
                  onEditContent(item.id, { body });
                }
                setEditingDetails(false);
              }}
            />
          </div>
        ) : body.trim() ? (
          <div className="zoom-details-block">
            <div
              className={`zoom-details-text ${detailsExpanded ? 'expanded' : 'clamped'} ${!isCalendar ? 'editable' : ''}`}
              onClick={() => {
                if (!isCalendar) setEditingDetails(true);
              }}
              title={!isCalendar ? 'Click to edit details' : undefined}
            >
              {body}
            </div>
            {(body.split('\n').length > 4 || body.length > 220) && (
              <button
                type="button"
                className="show-more-link"
                onClick={() => setDetailsExpanded((v) => !v)}
              >
                {detailsExpanded ? 'show less' : 'show more'}
              </button>
            )}
          </div>
        ) : (
          !isCalendar && (
            <button
              type="button"
              className="btn-sm btn-ghost add-details-btn"
              onClick={() => setEditingDetails(true)}
            >
              + Add details
            </button>
          )
        )}

        {(editingTitle || editingDetails) && !isCalendar && (
          <div style={{ marginBottom: '10px' }}>
            <EditToolbar
              canOutdent={canOutdent}
              canIndent={canIndent}
              canMoveUp={canMoveUp}
              canMoveDown={canMoveDown}
              onOutdent={() => onOutdent(item.id)}
              onIndent={() => onIndent(item.id)}
              onMoveUp={() => onReorder(item.id, 'up')}
              onMoveDown={() => onReorder(item.id, 'down')}
            />
          </div>
        )}

        <div className="zoom-subitems">
          {subItems.map((sub) => (
            <OutlineRow
              key={sub.id}
              item={sub}
              allItems={allItems}
              showDone={showDone}
              todayStr={todayStr}
              onZoom={onZoom}
              onToggleCollapse={onToggleCollapse}
              onEditTitle={(id, t) => onEditContent(id, { title: t })}
              onEditDetails={(id, b) => onEditContent(id, { body: b })}
              onSetStatus={onSetStatus}
              onAddSubItem={onAddSubItem}
              onReorder={onReorder}
              onIndent={onIndent}
              onOutdent={onOutdent}
              onMove={onMove}
              onDuplicate={(id) => onDuplicate(id, false)}
              onDelete={onDelete}
              dragState={dragState}
              onStartDrag={onStartDrag}
              focusTitleId={focusTitleId}
              onClearFocusTitle={onClearFocusTitle}
            />
          ))}

          {!isCalendar &&
            (addingSub ? (
              <InlineCreateInput
                placeholder="Sub-item title..."
                canIndent={subItems.length > 0 && !subItems[subItems.length - 1]?.calendar}
                canOutdent={true}
                canMoveUp={subItems.length > 0}
                onSubmit={(t, b, action, keepOpen) => {
                  onAddSubItem(item.id, t, b, action);
                  if (!keepOpen) setAddingSub(false);
                }}
                onCancel={() => setAddingSub(false)}
              />
            ) : (
              <button
                type="button"
                className="add-plus-btn"
                onClick={() => setAddingSub(true)}
              >
                +
              </button>
            ))}
        </div>

        <div className="zoom-history">
          <button
            type="button"
            className="history-toggle"
            onClick={() => setHistoryOpen((v) => !v)}
          >
            {historyOpen ? '▾' : '▸'} History ({item.history.length})
          </button>
          {historyOpen && (
            <ul className="history-list">
              {item.history.map((h, i) => (
                <li key={i}>
                  {h.action} · {h.timestamp} · {h.from} → {h.to}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
