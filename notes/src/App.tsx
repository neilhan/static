import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createExecutorFromItems } from './ai/gemini';
import { ChatBubble } from './components/ChatBubble';
import { InlineCreateAction, InlineCreateInput } from './components/InlineCreateInput';
import { DragHoverState, OutlineRow } from './components/OutlineRow';
import { QuickAddModal } from './components/QuickAddModal';
import { SettingsModal } from './components/SettingsModal';
import { ZoomView } from './components/ZoomView';
import { reconcileCalendarEvents } from './core/calendar';
import { resolveConflictItem } from './core/merge';
import { scoreItemSearch, tokenizeQuery } from './core/search';
import {
  addMonthsClamped,
  containerDisplayLabel,
  containerToEndDate,
  containerToSortDate,
  formatDateWithWeekday,
  hasInactiveAncestor,
} from './core/tree';
import {
  AppSettings,
  ContainerRef,
  ItemStatus,
  JournalItem,
  SyncMeta,
} from './core/types';
import {
  addDays,
  createJournalItem,
  createJournalTree,
  deleteJournalSubtree,
  dropJournalItem,
  DropPosition,
  duplicateJournalItem,
  getTodayDateStr,
  indentItem,
  moveJournalItem,
  outdentItem,
  reorderItemInSiblings,
  setItemStatus,
  toggleItemCollapsed,
  updateItemContent,
} from './state/journalActions';
import {
  addPendingDeletes,
  clearPendingDeletes,
  DEFAULT_SETTINGS,
  loadAllItems,
  loadPendingDeletes,
  loadSettings,
  loadSyncMeta,
  replaceAllItems,
  saveSettings,
  saveSyncMeta,
} from './storage/db';
import { fetchPrimaryCalendarEvents, requestCalendarToken } from './sync/gcal';
import { pullFromGitHub, pushToGitHub } from './sync/github';

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const todayStr = getTodayDateStr(settings.timeZone);

  const [items, setItems] = useState<JournalItem[]>([]);
  const [pendingDeletes, setPendingDeletes] = useState<string[]>([]);
  const [meta, setMeta] = useState<SyncMeta>({
    lastCommitSha: null,
    lastTreeSha: null,
    lastPulledAt: null,
    lastPushedAt: null,
    conflicts: [],
    showDone: true,
  });
  const [loaded, setLoaded] = useState(false);

  const [selectedDay, setSelectedDay] = useState(todayStr);
  const [zoomStack, setZoomStack] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [overdueOpen, setOverdueOpen] = useState(false);
  const [sessionDoneOverdueIds, setSessionDoneOverdueIds] = useState<Set<string>>(
    () => new Set()
  );
  const [dayOpen, setDayOpen] = useState(true);
  const [upcomingOpen, setUpcomingOpen] = useState(true);
  const [expandedBuckets, setExpandedBuckets] = useState<Record<string, boolean>>({});
  const [notesOpen, setNotesOpen] = useState(true);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  const [addingFor, setAddingFor] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const [focusTitleId, setFocusTitleId] = useState<string | null>(null);
  const [dragState, setDragState] = useState<DragHoverState | null>(null);
  const dragStateRef = useRef<DragHoverState | null>(null);
  dragStateRef.current = dragState;
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const itemsRef = useRef<JournalItem[]>(items);
  itemsRef.current = items;
  const mutationEpochRef = useRef<number>(0);
  const dbWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const undoStackRef = useRef<
    Array<{ items: JournalItem[]; pendingDeletes: string[] }>
  >([]);
  const pendingDeletesRef = useRef<string[]>(pendingDeletes);
  pendingDeletesRef.current = pendingDeletes;
  const metaRef = useRef<SyncMeta>(meta);
  metaRef.current = meta;
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;
  const syncingRef = useRef<boolean>(false);
  const autoPushTimerRef = useRef<number | null>(null);
  const aiSnapshotRef = useRef<{ items: JournalItem[]; deletes: string[] } | null>(
    null
  );
  const datedSectionRef = useRef<HTMLElement | null>(null);
  const notesSectionRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (settingsOpen || quickAddOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      searchInputRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, quickAddOpen]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    void (async () => {
      const [dbItems, dbDeletes, dbMeta] = await Promise.all([
        loadAllItems(),
        loadPendingDeletes(),
        loadSyncMeta(),
      ]);
      setItems(dbItems);
      setPendingDeletes(dbDeletes);
      setMeta(dbMeta);
      setLoaded(true);
    })();
  }, []);

  const persistItems = useCallback(
    async (
      nextItems: JournalItem[],
      newDeletes: string[] = [],
      recordUndo = true
    ) => {
      if (recordUndo && nextItems !== itemsRef.current) {
        mutationEpochRef.current += 1;
        undoStackRef.current = [
          ...undoStackRef.current.slice(-19),
          {
            items: itemsRef.current,
            pendingDeletes: [...pendingDeletesRef.current],
          },
        ];
        setUndoCount(undoStackRef.current.length);
      }
      setItems(nextItems);
      itemsRef.current = nextItems;
      if (newDeletes.length > 0) {
        setPendingDeletes((prev) => {
          const next = Array.from(new Set([...prev, ...newDeletes]));
          pendingDeletesRef.current = next;
          return next;
        });
      }
      dbWriteQueueRef.current = dbWriteQueueRef.current
        .then(async () => {
          await replaceAllItems(nextItems);
          if (newDeletes.length > 0) {
            await addPendingDeletes(newDeletes);
          }
        })
        .catch(() => {});
      await dbWriteQueueRef.current;
    },
    []
  );

  const handleUndo = useCallback(async () => {
    const entry = undoStackRef.current.pop();
    if (!entry) return;
    setUndoCount(undoStackRef.current.length);
    setItems(entry.items);
    itemsRef.current = entry.items;
    await replaceAllItems(entry.items);
    await clearPendingDeletes();
    if (entry.pendingDeletes.length > 0) {
      await addPendingDeletes(entry.pendingDeletes);
    }
    setPendingDeletes(entry.pendingDeletes);
    pendingDeletesRef.current = entry.pendingDeletes;
    const validIds = new Set(entry.items.map((i) => i.id));
    setZoomStack((stack) => stack.filter((id) => validIds.has(id)));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (undoStackRef.current.length === 0) return;
        e.preventDefault();
        void handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo]);

  const updateMeta = useCallback(async (nextMeta: SyncMeta) => {
    setMeta(nextMeta);
    await saveSyncMeta(nextMeta);
  }, []);

  const handleCreate = (
    container: ContainerRef,
    title: string,
    parentId: string | null = null,
    body?: string,
    time?: string,
    action?: InlineCreateAction
  ) => {
    const res = createJournalItem(itemsRef.current, {
      title,
      body,
      container,
      parentId,
      time,
    });
    let nextItems = res.items;
    let deletedPaths: string[] = [];

    if (action === 'indent') {
      const indented = indentItem(nextItems, res.created.id);
      nextItems = indented.items;
      deletedPaths = indented.deletedPaths;
      setFocusTitleId(res.created.id);
    } else if (action === 'outdent') {
      const outdented = outdentItem(nextItems, res.created.id);
      nextItems = outdented.items;
      deletedPaths = outdented.deletedPaths;
      setFocusTitleId(res.created.id);
    } else if (action === 'up') {
      nextItems = reorderItemInSiblings(nextItems, res.created.id, 'up');
      setFocusTitleId(res.created.id);
    }

    void persistItems(nextItems, deletedPaths);
    return res.created;
  };

  const handleEditContent = (
    id: string,
    patch: { title?: string; body?: string; time?: string | undefined }
  ) => {
    void persistItems(updateItemContent(itemsRef.current, id, patch));
  };

  const handleToggleCollapse = (id: string) => {
    void persistItems(toggleItemCollapsed(itemsRef.current, id));
  };

  const handleSetStatus = (id: string, status: ItemStatus) => {
    void persistItems(setItemStatus(itemsRef.current, id, status));
  };

  const handleMove = (
    id: string,
    target: ContainerRef,
    targetParentId: string | null = null
  ) => {
    const { items: nextItems, deletedPaths } = moveJournalItem(
      itemsRef.current,
      id,
      target,
      targetParentId
    );
    void persistItems(nextItems, deletedPaths);
  };

  const handleReorder = (id: string, direction: 'up' | 'down') => {
    setFocusTitleId(id);
    void persistItems(reorderItemInSiblings(itemsRef.current, id, direction));
  };

  const handleIndent = (id: string) => {
    const { items: nextItems, deletedPaths } = indentItem(itemsRef.current, id);
    if (nextItems !== itemsRef.current) {
      setFocusTitleId(id);
      void persistItems(nextItems, deletedPaths);
    }
  };

  const handleOutdent = (id: string) => {
    const { items: nextItems, deletedPaths } = outdentItem(itemsRef.current, id);
    if (nextItems !== itemsRef.current) {
      setFocusTitleId(id);
      void persistItems(nextItems, deletedPaths);
    }
  };

  const handleDuplicate = (id: string, zoomToCopy = false) => {
    const { items: nextItems, created } = duplicateJournalItem(
      itemsRef.current,
      id,
      settingsRef.current.timeZone
    );
    if (!created) return;
    void persistItems(nextItems);
    if (zoomToCopy) {
      setZoomStack((prev) =>
        prev.length > 0 ? [...prev.slice(0, -1), created.id] : [created.id]
      );
    }
  };

  const handleDropItem = useCallback(
    (draggedId: string, targetId: string, position: DropPosition) => {
      const { items: nextItems, deletedPaths } = dropJournalItem(
        itemsRef.current,
        draggedId,
        targetId,
        position
      );
      if (nextItems !== itemsRef.current) {
        void persistItems(nextItems, deletedPaths);
      }
    },
    [persistItems]
  );

  useEffect(() => {
    if (!dragState) return;
    const onPointerMove = (e: PointerEvent) => {
      const el = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>('[data-item-id]');
      const overId = el?.dataset.itemId ?? null;
      if (!el || !overId || overId === dragStateRef.current?.draggedId) {
        setDragState((prev) =>
          prev ? { ...prev, overId: null, position: null } : null
        );
        return;
      }
      const rect = el.getBoundingClientRect();
      const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
      const isCal = el.dataset.isCalendar === 'true';
      let position: DropPosition;
      if (ratio < 0.28) position = 'before';
      else if (ratio > 0.72) position = 'after';
      else position = isCal ? 'after' : 'inside';

      setDragState((prev) =>
        prev && (prev.overId !== overId || prev.position !== position)
          ? { ...prev, overId, position }
          : prev
      );
    };
    const onPointerUp = () => {
      const current = dragStateRef.current;
      setDragState(null);
      if (current?.overId && current.position) {
        handleDropItem(current.draggedId, current.overId, current.position);
      }
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [Boolean(dragState), handleDropItem]);

  const handleDelete = (id: string) => {
    const { items: nextItems, deletedPaths } = deleteJournalSubtree(
      itemsRef.current,
      id
    );
    void persistItems(nextItems, deletedPaths);
    setZoomStack((stack) => stack.filter((z) => z !== id));
  };

  const runCalendarSync = async (
    currentItems: JournalItem[],
    allowPopup = false
  ): Promise<{ items: JournalItem[]; deletedPaths: string[] }> => {
    if (!settingsRef.current.googleClientId.trim()) {
      return { items: currentItems, deletedPaths: [] };
    }
    try {
      const token = await requestCalendarToken(
        settingsRef.current.googleClientId,
        allowPopup
      );
      const events = await fetchPrimaryCalendarEvents(
        token,
        todayStr,
        settingsRef.current.timeZone
      );
      const res = reconcileCalendarEvents(currentItems, events, todayStr);
      const deletedSet = new Set(res.deletedIds);
      const upsertedMap = new Map(res.upserted.map((u) => [u.id, u]));
      const merged = currentItems
        .filter((i) => !deletedSet.has(i.id))
        .map((i) => upsertedMap.get(i.id) ?? i);
      for (const u of res.upserted) {
        if (!currentItems.some((i) => i.id === u.id)) {
          merged.push(u);
        }
      }
      return { items: merged, deletedPaths: res.deletedPaths };
    } catch {
      // Calendar failure never blocks pull or push
      return { items: currentItems, deletedPaths: [] };
    }
  };

  const handleSmartSync = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine) return;
    const s = settingsRef.current;
    const hasGh = hasGitHubConfig(s);
    const hasCal = Boolean(s.googleClientId.trim());
    if (!hasGh && !hasCal) {
      setSyncStatus('Configure GitHub or Calendar in Settings');
      return;
    }

    syncingRef.current = true;
    setSyncing(true);
    setSyncStatus('Syncing…');

    try {
      // Request Calendar token first inside user gesture so browser doesn't block popup
      let calToken: string | null = null;
      let calErr: string | null = null;
      if (hasCal) {
        try {
          calToken = await requestCalendarToken(s.googleClientId, true);
        } catch (err) {
          calErr = err instanceof Error ? err.message : 'Calendar auth failed';
        }
      }

      const syncEpoch = mutationEpochRef.current;
      let currentItems = itemsRef.current;
      let currentMeta = metaRef.current;
      let allDeletes = [...pendingDeletesRef.current];
      let pulledCount = 0;
      let calCount = 0;
      let pushedCount = 0;
      let deletedCount = 0;

      if (hasGh) {
        const pulled = await pullFromGitHub(s, currentItems, currentMeta);
        currentItems = pulled.items;
        currentMeta = pulled.meta;
        pulledCount = pulled.downloadedCount;
      }

      if (calToken) {
        try {
          const events = await fetchPrimaryCalendarEvents(
            calToken,
            todayStr,
            s.timeZone
          );
          const res = reconcileCalendarEvents(currentItems, events, todayStr);
          const deletedSet = new Set(res.deletedIds);
          const upsertedMap = new Map(res.upserted.map((u) => [u.id, u]));
          const merged = currentItems
            .filter((i) => !deletedSet.has(i.id))
            .map((i) => upsertedMap.get(i.id) ?? i);
          for (const u of res.upserted) {
            if (!currentItems.some((i) => i.id === u.id)) {
              merged.push(u);
            }
          }
          currentItems = merged;
          allDeletes = Array.from(new Set([...allDeletes, ...res.deletedPaths]));
          calCount = res.upserted.length + res.deletedIds.length;
        } catch (err) {
          calErr = err instanceof Error ? err.message : 'Calendar sync failed';
        }
      }

      if (mutationEpochRef.current !== syncEpoch) {
        setSyncStatus('Local edits in progress — sync skipped');
        return;
      }

      await persistItems(currentItems, allDeletes, false);
      await updateMeta(currentMeta);

      const hasDirty =
        currentItems.some((i) => i.dirty) || allDeletes.length > 0;

      if (hasGh && hasDirty) {
        if (currentMeta.conflicts.length > 0) {
          setSyncStatus(
            `Pulled · resolve ${currentMeta.conflicts.length} conflict(s) before pushing`
          );
          return;
        }
        const pushEpoch = mutationEpochRef.current;
        const snapshotUpdatedAt = new Map(
          currentItems.map((i) => [i.id, i.updatedAt])
        );
        const pushed = await pushToGitHub(s, currentItems, allDeletes, currentMeta);
        const pushedById = new Map(pushed.items.map((i) => [i.id, i]));

        const finalItems =
          mutationEpochRef.current === pushEpoch
            ? pushed.items
            : itemsRef.current.map((live) => {
                const p = pushedById.get(live.id);
                if (!p) return live;
                const unchangedDuringPush =
                  snapshotUpdatedAt.get(live.id) === live.updatedAt;
                return unchangedDuringPush
                  ? { ...live, dirty: false, remoteSha: p.remoteSha }
                  : { ...live, remoteSha: p.remoteSha };
              });

        await replaceAllItems(finalItems);
        setItems(finalItems);
        itemsRef.current = finalItems;

        const pushedDeleteSet = new Set(allDeletes);
        const remainingDeletes =
          mutationEpochRef.current === pushEpoch
            ? []
            : pendingDeletesRef.current.filter((p) => !pushedDeleteSet.has(p));
        await clearPendingDeletes();
        if (remainingDeletes.length > 0) {
          await addPendingDeletes(remainingDeletes);
        }
        setPendingDeletes(remainingDeletes);
        pendingDeletesRef.current = remainingDeletes;

        await updateMeta(pushed.meta);
        pushedCount = pushed.pushedCount;
        deletedCount = pushed.deletedCount;
      }

      const parts: string[] = [];
      if (pulledCount > 0) parts.push(`${pulledCount} pulled`);
      if (calCount > 0) parts.push(`${calCount} calendar`);
      if (pushedCount > 0) parts.push(`${pushedCount} pushed`);
      if (deletedCount > 0) parts.push(`${deletedCount} deleted`);
      if (calErr) parts.push(`cal: ${calErr}`);

      setSyncStatus(parts.length > 0 ? `Synced · ${parts.join(', ')}` : 'Up to date');
    } catch (err) {
      setSyncStatus(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [persistItems, updateMeta, todayStr]);

  const hasGitHubConfig = (s: AppSettings): boolean =>
    Boolean(s.githubOwner.trim() && s.githubRepo.trim() && s.githubPat.trim());

  const handlePull = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine) return;
    syncingRef.current = true;
    setSyncing(true);
    setSyncStatus('Pulling from GitHub…');
    try {
      const pullEpoch = mutationEpochRef.current;
      const pulled = await pullFromGitHub(
        settingsRef.current,
        itemsRef.current,
        metaRef.current
      );
      if (mutationEpochRef.current !== pullEpoch) {
        setSyncStatus('Local edits in progress — pull skipped');
        return;
      }
      const cal = await runCalendarSync(pulled.items);
      if (mutationEpochRef.current !== pullEpoch) {
        setSyncStatus('Local edits in progress — pull skipped');
        return;
      }
      await persistItems(cal.items, cal.deletedPaths, false);
      await updateMeta(pulled.meta);
      setSyncStatus(`Pulled (${pulled.downloadedCount} updated)`);
    } catch (err) {
      setSyncStatus(err instanceof Error ? err.message : 'Pull failed');
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [persistItems, updateMeta]);

  const handlePush = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine) return;
    syncingRef.current = true;
    setSyncing(true);
    setSyncStatus('Pushing to GitHub…');
    try {
      const pushEpoch = mutationEpochRef.current;
      const cal = await runCalendarSync(itemsRef.current);
      const snapshotUpdatedAt = new Map(
        cal.items.map((i) => [i.id, i.updatedAt])
      );
      const allDeletes = Array.from(
        new Set([...pendingDeletesRef.current, ...cal.deletedPaths])
      );
      const pushed = await pushToGitHub(
        settingsRef.current,
        cal.items,
        allDeletes,
        metaRef.current
      );
      const pushedById = new Map(pushed.items.map((i) => [i.id, i]));
      const finalItems =
        mutationEpochRef.current === pushEpoch
          ? pushed.items
          : itemsRef.current.map((live) => {
              const p = pushedById.get(live.id);
              if (!p) return live;
              const unchangedDuringPush =
                snapshotUpdatedAt.get(live.id) === live.updatedAt;
              return unchangedDuringPush
                ? { ...live, dirty: false, remoteSha: p.remoteSha }
                : { ...live, remoteSha: p.remoteSha };
            });

      await replaceAllItems(finalItems);
      setItems(finalItems);
      itemsRef.current = finalItems;

      const pushedDeleteSet = new Set(allDeletes);
      const remainingDeletes =
        mutationEpochRef.current === pushEpoch
          ? []
          : pendingDeletesRef.current.filter((p) => !pushedDeleteSet.has(p));
      await clearPendingDeletes();
      if (remainingDeletes.length > 0) {
        await addPendingDeletes(remainingDeletes);
      }
      setPendingDeletes(remainingDeletes);
      pendingDeletesRef.current = remainingDeletes;

      await updateMeta(pushed.meta);
      setSyncStatus(
        pushed.pushedCount === 0 && pushed.deletedCount === 0
          ? 'Already up to date'
          : `Pushed ${pushed.pushedCount} updated, ${pushed.deletedCount} deleted`
      );
    } catch (err) {
      setSyncStatus(err instanceof Error ? err.message : 'Push failed');
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [updateMeta]);

  const AUTO_PULL_MS = 15 * 60 * 1000;
  const AUTO_PUSH_DEBOUNCE_MS = 5 * 1000;

  const maybeAutoPull = useCallback(async () => {
    const s = settingsRef.current;
    if (!loaded || !s.autoSync || !hasGitHubConfig(s) || !navigator.onLine) return;
    if (syncingRef.current) return;
    const lastPulled = metaRef.current.lastPulledAt
      ? Date.parse(metaRef.current.lastPulledAt)
      : 0;
    if (Date.now() - lastPulled < AUTO_PULL_MS) return;
    await handlePull();
  }, [loaded, handlePull]);

  const maybeAutoPushNow = useCallback(async () => {
    const s = settingsRef.current;
    if (!loaded || !s.autoSync || !hasGitHubConfig(s) || !navigator.onLine) return;
    if (syncingRef.current || metaRef.current.conflicts.length > 0) return;
    const hasDirty =
      itemsRef.current.some((i) => i.dirty) || pendingDeletesRef.current.length > 0;
    if (!hasDirty) return;
    await handlePush();
  }, [loaded, handlePush]);

  const dirtyCount = useMemo(
    () => items.filter((i) => i.dirty).length + pendingDeletes.length,
    [items, pendingDeletes]
  );

  // Auto-pull & push unsynced on load, foreground, reconnect, and every 15 minutes
  useEffect(() => {
    if (!loaded) return;
    const syncOnActivate = () => {
      void (async () => {
        await maybeAutoPull();
        await maybeAutoPushNow();
      })();
    };
    syncOnActivate();

    const flushPushOnLeave = () => {
      if (autoPushTimerRef.current !== null) {
        window.clearTimeout(autoPushTimerRef.current);
        autoPushTimerRef.current = null;
      }
      void maybeAutoPushNow();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncOnActivate();
      } else if (document.visibilityState === 'hidden') {
        flushPushOnLeave();
      }
    };

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void maybeAutoPull();
      }
    }, AUTO_PULL_MS);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flushPushOnLeave);
    window.addEventListener('online', syncOnActivate);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flushPushOnLeave);
      window.removeEventListener('online', syncOnActivate);
    };
  }, [loaded, maybeAutoPull, maybeAutoPushNow]);

  // Debounced auto-push 5s after edits
  useEffect(() => {
    if (autoPushTimerRef.current !== null) {
      window.clearTimeout(autoPushTimerRef.current);
      autoPushTimerRef.current = null;
    }
    if (
      !loaded ||
      !isOnline ||
      !settings.autoSync ||
      !hasGitHubConfig(settings) ||
      dirtyCount === 0 ||
      meta.conflicts.length > 0
    ) {
      return;
    }

    autoPushTimerRef.current = window.setTimeout(() => {
      autoPushTimerRef.current = null;
      void maybeAutoPushNow();
    }, AUTO_PUSH_DEBOUNCE_MS);

    return () => {
      if (autoPushTimerRef.current !== null) {
        window.clearTimeout(autoPushTimerRef.current);
        autoPushTimerRef.current = null;
      }
    };
  }, [loaded, isOnline, settings, dirtyCount, meta.conflicts.length, maybeAutoPushNow]);

  const tomorrowStr = useMemo(() => addDays(todayStr, 1), [todayStr]);

  const overdueItems = useMemo(() => {
    const byId = new Map(items.map((i) => [i.id, i]));
    return items
      .filter(
        (i) =>
          i.status === 'open' &&
          !i.calendar &&
          i.container.kind !== 'notes' &&
          containerToEndDate(i.container) < todayStr &&
          !hasInactiveAncestor(i, byId)
      )
      .sort((a, b) =>
        containerToSortDate(b.container).localeCompare(
          containerToSortDate(a.container)
        )
      );
  }, [items, todayStr]);

  const { overdueRootIds, openOverdueRootIds, overdueContainers } = useMemo(() => {
    const byId = new Map(items.map((i) => [i.id, i]));
    const openRoots = new Set<string>();
    const rootIds = new Set<string>();
    const containerMap = new Map<string, ContainerRef>();

    const findRoot = (item: JournalItem): JournalItem | undefined => {
      let cur: JournalItem | undefined = item;
      let guard = 0;
      while (cur && cur.parentId && guard < 12) {
        const parent = byId.get(cur.parentId);
        if (!parent || parent.status === 'archived') break;
        cur = parent;
        guard += 1;
      }
      return cur && !cur.calendar ? cur : undefined;
    };

    for (const o of overdueItems) {
      const root = findRoot(o);
      if (root) {
        openRoots.add(root.id);
        rootIds.add(root.id);
        containerMap.set(`${root.container.kind}:${root.container.key}`, root.container);
      }
    }

    if (overdueOpen && sessionDoneOverdueIds.size > 0) {
      for (const i of items) {
        if (
          sessionDoneOverdueIds.has(i.id) &&
          i.status === 'done' &&
          !i.calendar &&
          i.container.kind !== 'notes' &&
          containerToEndDate(i.container) < todayStr
        ) {
          const root = findRoot(i);
          if (root) {
            rootIds.add(root.id);
            containerMap.set(
              `${root.container.kind}:${root.container.key}`,
              root.container
            );
          }
        }
      }
    }

    const containers = Array.from(containerMap.values()).sort((a, b) =>
      containerToSortDate(b).localeCompare(containerToSortDate(a))
    );
    return {
      overdueRootIds: rootIds,
      openOverdueRootIds: openRoots,
      overdueContainers: containers,
    };
  }, [items, overdueItems, overdueOpen, sessionDoneOverdueIds, todayStr]);

  const handleOverdueSetStatus = (id: string, status: ItemStatus) => {
    handleSetStatus(id, status);
    setSessionDoneOverdueIds((prev) => {
      const next = new Set(prev);
      if (status === 'done') next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const moveIdsToToday = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      let next = itemsRef.current;
      const allDeleted: string[] = [];
      for (const id of ids) {
        const moved = moveJournalItem(next, id, { kind: 'day', key: todayStr }, null);
        next = moved.items;
        allDeleted.push(...moved.deletedPaths);
      }
      void persistItems(next, allDeleted);
    },
    [todayStr, persistItems]
  );

  const archivedItems = useMemo(
    () => items.filter((i) => i.status === 'archived'),
    [items]
  );

  const searchResults = useMemo(() => {
    const q = searchQuery.trim();
    if (q.length < 2) return [];
    const tokens = tokenizeQuery(q);
    if (tokens.length === 0) return [];
    const scored: Array<{ item: JournalItem; score: number }> = [];
    for (const item of items) {
      if (item.status === 'archived') continue;
      const score = scoreItemSearch(item, tokens, {
        includeBody: true,
        fullQuery: q,
      });
      if (score !== null) {
        scored.push({ item, score });
      }
    }
    scored.sort(
      (a, b) =>
        a.score - b.score ||
        containerToSortDate(b.item.container).localeCompare(
          containerToSortDate(a.item.container)
        )
    );
    return scored.map((s) => s.item);
  }, [items, searchQuery]);

  const upcomingContainers = useMemo(() => {
    const map = new Map<string, ContainerRef>();
    for (const item of items) {
      if (item.status === 'archived' || item.parentId) continue;
      if (!meta.showDone && item.status === 'done') continue;
      if (item.container.kind === 'notes') continue;
      const include =
        item.container.kind === 'day'
          ? item.container.key > selectedDay
          : containerToEndDate(item.container) >= selectedDay;
      if (include) {
        const key = `${item.container.kind}:${item.container.key}`;
        map.set(key, item.container);
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      containerToSortDate(a).localeCompare(containerToSortDate(b))
    );
  }, [items, selectedDay, meta.showDone]);

  const upcomingGrouped = useMemo(() => {
    const openMonthCutoff = addMonthsClamped(todayStr, 1).slice(0, 7);
    const currentYear = todayStr.slice(0, 4);

    const nearContainers: ContainerRef[] = [];
    const thisYearMonths = new Map<string, ContainerRef[]>();
    const futureYears = new Map<string, Map<string, ContainerRef[]>>();

    for (const c of upcomingContainers) {
      const sortDate = containerToSortDate(c);
      const month = sortDate.slice(0, 7);
      const year = sortDate.slice(0, 4);
      if (month <= openMonthCutoff) {
        nearContainers.push(c);
        continue;
      }
      if (year === currentYear) {
        const list = thisYearMonths.get(month) ?? [];
        list.push(c);
        thisYearMonths.set(month, list);
      } else {
        let yearMap = futureYears.get(year);
        if (!yearMap) {
          yearMap = new Map();
          futureYears.set(year, yearMap);
        }
        const list = yearMap.get(month) ?? [];
        list.push(c);
        yearMap.set(month, list);
      }
    }

    return { nearContainers, thisYearMonths, futureYears };
  }, [upcomingContainers, todayStr]);

  const toggleBucket = (key: string) =>
    setExpandedBuckets((prev) => ({ ...prev, [key]: !prev[key] }));

  const renderContainerGroup = (container: ContainerRef) => {
    const groupItems = items
      .filter(
        (i) =>
          i.container.kind === container.kind &&
          i.container.key === container.key &&
          !i.parentId &&
          i.status !== 'archived' &&
          (meta.showDone || i.status !== 'done')
      )
      .sort((a, b) => a.order - b.order);

    const groupKey = `${container.kind}:${container.key}`;

    return (
      <div key={groupKey} className="group-section">
        <div className="group-header">
          <h2 className="group-title-row">
            <span>{containerDisplayLabel(container)}</span>
            {container.kind === 'day' && container.key === tomorrowStr && (
              <span className="rel-day-badge">Tomorrow</span>
            )}
          </h2>
          <div className="bulk-actions">
            {container.kind === 'day' && (
              <button
                type="button"
                className="btn-sm btn-ghost"
                onClick={() => setSelectedDay(container.key)}
              >
                Open day
              </button>
            )}
            <button
              type="button"
              className="btn-sm btn-ghost"
              aria-label={`Add item to ${containerDisplayLabel(container)}`}
              title="Add item"
              onClick={() => {
                setAddingFor(groupKey);
              }}
            >
              +
            </button>
          </div>
        </div>
        {groupItems.map((item) => (
          <OutlineRow
            key={item.id}
            item={item}
            allItems={items}
            showDone={meta.showDone}
            todayStr={todayStr}
            onZoom={(id) => setZoomStack([id])}
            onToggleCollapse={handleToggleCollapse}
            onEditTitle={(id, t) => handleEditContent(id, { title: t })}
            onEditDetails={(id, b) => handleEditContent(id, { body: b })}
            onSetStatus={handleSetStatus}
            onAddSubItem={(pid, t, b, action) =>
              handleCreate(container, t, pid, b, undefined, action)
            }
            onReorder={handleReorder}
            onIndent={handleIndent}
            onOutdent={handleOutdent}
            onMove={handleMove}
            onDuplicate={handleDuplicate}
            onDelete={handleDelete}
            dragState={dragState}
            onStartDrag={(id) =>
              setDragState({ draggedId: id, overId: null, position: null })
            }
            focusTitleId={focusTitleId}
            onClearFocusTitle={() => setFocusTitleId(null)}
          />
        ))}
        {addingFor === groupKey && (
          <InlineCreateInput
            placeholder={`New item in ${containerDisplayLabel(container)}…`}
            canIndent={groupItems.length > 0 && !groupItems[groupItems.length - 1]?.calendar}
            canMoveUp={groupItems.length > 0}
            onSubmit={(t, b, action, keepOpen) => {
              handleCreate(container, t, null, b, undefined, action);
              if (!keepOpen) setAddingFor(null);
            }}
            onCancel={() => setAddingFor(null)}
          />
        )}
      </div>
    );
  };

  const notesRoots = useMemo(
    () =>
      items
        .filter(
          (i) =>
            i.container.kind === 'notes' &&
            !i.parentId &&
            i.status !== 'archived' &&
            (meta.showDone || i.status !== 'done')
        )
        .sort((a, b) => a.order - b.order),
    [items, meta.showDone]
  );

  const dayRoots = useMemo(
    () =>
      items
        .filter(
          (i) =>
            i.container.kind === 'day' &&
            i.container.key === selectedDay &&
            !i.parentId &&
            i.status !== 'archived' &&
            (meta.showDone || i.status !== 'done')
        )
        .sort((a, b) => a.order - b.order),
    [items, selectedDay, meta.showDone]
  );

  const activeZoomId = zoomStack[zoomStack.length - 1] ?? null;
  const activeZoomItem = activeZoomId
    ? items.find((i) => i.id === activeZoomId) ?? null
    : null;

  const geminiExecutor = useMemo(
    () =>
      createExecutorFromItems(() => itemsRef.current, todayStr, {
        create: ({ title, body, containerKind, containerKey, parentId, time }) =>
          handleCreate(
            { kind: containerKind, key: containerKey },
            title,
            parentId ?? null,
            body,
            time
          ),
        createTree: ({ containerKind, containerKey, parentId, nodes }) => {
          const res = createJournalTree(itemsRef.current, {
            container: { kind: containerKind, key: containerKey },
            parentId: parentId ?? null,
            nodes,
          });
          if (res.created.length > 0) {
            void persistItems(res.items);
          }
          return res.created;
        },
        update: ({ id, title, body, time }) => {
          handleEditContent(id, { title, body, time });
          return itemsRef.current.find((i) => i.id === id) ?? null;
        },
        move: ({ id, containerKind, containerKey, parentId }) => {
          handleMove(
            id,
            { kind: containerKind, key: containerKey },
            parentId ?? null
          );
          return itemsRef.current.find((i) => i.id === id) ?? null;
        },
        setStatus: ({ id, status }) => {
          handleSetStatus(id, status);
          return itemsRef.current.find((i) => i.id === id) ?? null;
        },
        remove: (id) => {
          const exists = itemsRef.current.some((i) => i.id === id);
          if (exists) handleDelete(id);
          return exists;
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [todayStr]
  );

  if (!loaded) {
    return <div className="app-shell">Loading…</div>;
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-row">
          <h1>Daily Notes</h1>
          <span className={`status-badge ${isOnline ? 'online' : 'offline'}`}>
            {isOnline ? 'Online' : 'Offline'}
            {dirtyCount > 0 ? ` · ${dirtyCount} unsynced` : ''}
          </span>
        </div>

        <div className="top-controls">
          <input
            ref={searchInputRef}
            type="search"
            className="search-input"
            placeholder="Search (2+ chars)…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <button
            type="button"
            className={`btn-sm ${meta.showDone ? 'active-pill' : ''}`}
            onClick={() => void updateMeta({ ...meta, showDone: !meta.showDone })}
          >
            ✓ Done
          </button>
          <button
            type="button"
            className="btn-sm"
            onClick={() => setSettingsOpen(true)}
          >
            Settings
          </button>
        </div>
      </header>

      {!settings.githubPat && items.length === 0 && (
        <div className="setup-banner">
          <span>Connect your GitHub PAT in Settings to pull your journal, or start adding notes offline.</span>
          <button type="button" className="btn-sm" onClick={() => setSettingsOpen(true)}>
            Open Settings
          </button>
        </div>
      )}

      {meta.conflicts.length > 0 && (
        <div className="conflict-list">
          {meta.conflicts.map((c) => {
            const localItem = items.find((i) => i.id === c.id);
            const remoteItem = c.remoteItem;
            const subItemCount = items.filter(
              (i) => i.parentId === c.id && i.status !== 'archived'
            ).length;
            const titleDiff =
              Boolean(localItem && remoteItem && localItem.title !== remoteItem.title);
            const bodyDiff =
              Boolean(localItem && remoteItem && localItem.body !== remoteItem.body);
            const statusDiff =
              Boolean(localItem && remoteItem && localItem.status !== remoteItem.status);
            const containerDiff = Boolean(
              localItem &&
                remoteItem &&
                (localItem.container.kind !== remoteItem.container.kind ||
                  localItem.container.key !== remoteItem.container.key)
            );
            const timeDiff = Boolean(
              localItem && remoteItem && (localItem.time ?? '') !== (remoteItem.time ?? '')
            );

            return (
              <div key={c.id} className="conflict-card">
                <div className="conflict-card-header">
                  <div>
                    <strong>Conflict:</strong> {localItem?.title ?? c.title}
                    {subItemCount > 0 && (
                      <span className="conflict-sub-note">
                        {' '}
                        · {subItemCount} sub-item{subItemCount === 1 ? '' : 's'} preserved
                      </span>
                    )}
                  </div>
                  <div className="bulk-actions">
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => {
                        const resolved = resolveConflictItem(
                          itemsRef.current,
                          c,
                          'local'
                        );
                        void persistItems(resolved.items, resolved.deletedPaths);
                        void updateMeta({
                          ...meta,
                          conflicts: meta.conflicts.filter((x) => x.id !== c.id),
                        });
                      }}
                    >
                      Keep Local
                    </button>
                    {remoteItem && (
                      <button
                        type="button"
                        className="btn-sm btn-primary"
                        onClick={() => {
                          const resolved = resolveConflictItem(
                            itemsRef.current,
                            c,
                            'remote'
                          );
                          void persistItems(resolved.items, resolved.deletedPaths);
                          void updateMeta({
                            ...meta,
                            conflicts: meta.conflicts.filter((x) => x.id !== c.id),
                          });
                        }}
                      >
                        Use Remote
                      </button>
                    )}
                  </div>
                </div>

                <div className="conflict-diff-grid">
                  <div className="conflict-side">
                    <div className="conflict-side-label">Local (this device)</div>
                    {localItem ? (
                      <>
                        <div className={`conflict-field ${titleDiff ? 'conflict-changed' : ''}`}>
                          <span className="conflict-field-key">Title:</span> {localItem.title}
                        </div>
                        <div className="conflict-meta-line">
                          <span className={containerDiff ? 'conflict-changed' : ''}>
                            {containerDisplayLabel(localItem.container)}
                          </span>
                          {' · '}
                          <span className={statusDiff ? 'conflict-changed' : ''}>
                            {localItem.status}
                          </span>
                          {(localItem.time || timeDiff) && (
                            <>
                              {' · '}
                              <span className={timeDiff ? 'conflict-changed' : ''}>
                                {localItem.time || 'no time'}
                              </span>
                            </>
                          )}
                        </div>
                        <div className={`conflict-body ${bodyDiff ? 'conflict-changed' : ''}`}>
                          {localItem.body || <span className="muted-text">(no details)</span>}
                        </div>
                      </>
                    ) : (
                      <div className="muted-text">(deleted locally)</div>
                    )}
                  </div>

                  <div className="conflict-side">
                    <div className="conflict-side-label">Remote (GitHub)</div>
                    {remoteItem ? (
                      <>
                        <div className={`conflict-field ${titleDiff ? 'conflict-changed' : ''}`}>
                          <span className="conflict-field-key">Title:</span> {remoteItem.title}
                        </div>
                        <div className="conflict-meta-line">
                          <span className={containerDiff ? 'conflict-changed' : ''}>
                            {containerDisplayLabel(remoteItem.container)}
                          </span>
                          {' · '}
                          <span className={statusDiff ? 'conflict-changed' : ''}>
                            {remoteItem.status}
                          </span>
                          {(remoteItem.time || timeDiff) && (
                            <>
                              {' · '}
                              <span className={timeDiff ? 'conflict-changed' : ''}>
                                {remoteItem.time || 'no time'}
                              </span>
                            </>
                          )}
                        </div>
                        <div className={`conflict-body ${bodyDiff ? 'conflict-changed' : ''}`}>
                          {remoteItem.body || <span className="muted-text">(no details)</span>}
                        </div>
                      </>
                    ) : (
                      <div className="muted-text">(no remote snapshot available)</div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {activeZoomItem ? (
        <ZoomView
          item={activeZoomItem}
          allItems={items}
          showDone={meta.showDone}
          todayStr={todayStr}
          onBack={() => setZoomStack((s) => s.slice(0, -1))}
          onZoom={(id) => setZoomStack((s) => [...s, id])}
          onToggleCollapse={handleToggleCollapse}
          onEditContent={handleEditContent}
          onSetStatus={handleSetStatus}
          onAddSubItem={(parentId, title, body, action) => {
            const parent = items.find((i) => i.id === parentId);
            if (parent) {
              handleCreate(parent.container, title, parentId, body, undefined, action);
            }
          }}
          onReorder={handleReorder}
          onIndent={handleIndent}
          onOutdent={handleOutdent}
          onMove={handleMove}
          onDuplicate={handleDuplicate}
          onDelete={handleDelete}
          dragState={dragState}
          onStartDrag={(id) =>
            setDragState({ draggedId: id, overId: null, position: null })
          }
          focusTitleId={focusTitleId}
          onClearFocusTitle={() => setFocusTitleId(null)}
        />
      ) : searchQuery.trim().length >= 2 ? (
        <section className="search-results">
          <h2>Search results ({searchResults.length})</h2>
          {searchResults.map((res) => (
            <button
              key={res.id}
              type="button"
              className="search-card"
              onClick={() => {
                setSearchQuery('');
                setZoomStack([res.id]);
              }}
            >
              <span className="search-card-title">{res.title}</span>
              <span className="search-card-meta">
                {containerDisplayLabel(res.container)} · {res.status}
              </span>
            </button>
          ))}
        </section>
      ) : (
        <main className="main-list">
          {(overdueItems.length > 0 ||
            (overdueOpen && overdueContainers.length > 0)) && (
            <section className="overdue-section">
              <div className="section-header-row overdue-section-header">
                <button
                  type="button"
                  className="collapse-header overdue-collapse-header"
                  onClick={() => {
                    setOverdueOpen((prev) => {
                      if (prev) setSessionDoneOverdueIds(new Set());
                      return !prev;
                    });
                  }}
                >
                  {overdueOpen ? '▾' : '▸'} Overdue ({overdueItems.length})
                </button>
                {overdueOpen && overdueItems.length > 0 && (
                  <div className="bulk-actions">
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => moveIdsToToday(Array.from(openOverdueRootIds))}
                    >
                      Move all → Today
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => {
                        let next = itemsRef.current;
                        const doneIds = new Set(sessionDoneOverdueIds);
                        for (const o of overdueItems) {
                          next = setItemStatus(next, o.id, 'done');
                          doneIds.add(o.id);
                        }
                        setSessionDoneOverdueIds(doneIds);
                        void persistItems(next);
                      }}
                    >
                      Mark all done
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => {
                        let next = itemsRef.current;
                        for (const o of overdueItems) {
                          next = setItemStatus(next, o.id, 'archived');
                        }
                        void persistItems(next);
                      }}
                    >
                      Archive all
                    </button>
                  </div>
                )}
              </div>

              {overdueOpen &&
                overdueContainers.map((container) => {
                  const groupKey = `overdue:${container.kind}:${container.key}`;
                  const groupItems = items
                    .filter(
                      (i) =>
                        i.container.kind === container.kind &&
                        i.container.key === container.key &&
                        !i.parentId &&
                        overdueRootIds.has(i.id)
                    )
                    .sort((a, b) => a.order - b.order);

                  return (
                    <div key={groupKey} className="overdue-group">
                      <div className="group-header">
                        <h2 className="overdue-group-title">
                          {containerDisplayLabel(container)}
                        </h2>
                        <div className="bulk-actions">
                          {groupItems.some((g) => openOverdueRootIds.has(g.id)) && (
                            <button
                              type="button"
                              className="btn-sm btn-ghost"
                              onClick={() =>
                                moveIdsToToday(
                                  groupItems
                                    .filter((g) => openOverdueRootIds.has(g.id))
                                    .map((g) => g.id)
                                )
                              }
                            >
                              → Today
                            </button>
                          )}
                          {container.kind === 'day' && (
                            <button
                              type="button"
                              className="btn-sm btn-ghost"
                              onClick={() => setSelectedDay(container.key)}
                            >
                              Open day
                            </button>
                          )}
                        </div>
                      </div>
                      {groupItems.map((item) => (
                        <OutlineRow
                          key={item.id}
                          item={item}
                          allItems={items}
                          showDone={false}
                          visibleDoneIds={sessionDoneOverdueIds}
                          todayStr={todayStr}
                          onZoom={(id) => setZoomStack([id])}
                          onToggleCollapse={handleToggleCollapse}
                          onEditTitle={(id, t) => handleEditContent(id, { title: t })}
                          onEditDetails={(id, b) => handleEditContent(id, { body: b })}
                          onSetStatus={handleOverdueSetStatus}
                          onAddSubItem={(pid, t, b, action) =>
                            handleCreate(container, t, pid, b, undefined, action)
                          }
                          onReorder={handleReorder}
                          onIndent={handleIndent}
                          onOutdent={handleOutdent}
                          onMove={handleMove}
                          onDuplicate={handleDuplicate}
                          onDelete={handleDelete}
                          dragState={dragState}
                          onStartDrag={(id) =>
                            setDragState({ draggedId: id, overId: null, position: null })
                          }
                          focusTitleId={focusTitleId}
                          onClearFocusTitle={() => setFocusTitleId(null)}
                        />
                      ))}
                    </div>
                  );
                })}
            </section>
          )}

          <section
            ref={datedSectionRef}
            className={`day-section ${
              selectedDay === todayStr ? 'is-today' : 'is-other-day'
            }`}
          >
            <div className="section-header-row day-header-row">
              <button
                type="button"
                className="collapse-header day-collapse-header"
                onClick={() => setDayOpen((v) => !v)}
              >
                {dayOpen ? '▾' : '▸'} {selectedDay === todayStr ? `Today · ${formatDateWithWeekday(selectedDay)}` : formatDateWithWeekday(selectedDay)} ({dayRoots.length})
              </button>
              <div className="day-nav">
                <button
                  type="button"
                  className="btn-sm"
                  aria-label="Previous day"
                  onClick={() => setSelectedDay(addDays(selectedDay, -1))}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className={`btn-sm ${selectedDay !== todayStr ? 'btn-primary' : ''}`}
                  onClick={() => setSelectedDay(todayStr)}
                >
                  Today
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  aria-label="Next day"
                  onClick={() => setSelectedDay(addDays(selectedDay, 1))}
                >
                  ›
                </button>
                <input
                  type="date"
                  value={selectedDay}
                  onChange={(e) => e.target.value && setSelectedDay(e.target.value)}
                />
              </div>
            </div>
            {dayOpen && (
              <>

                {dayRoots.map((item) => (
                  <OutlineRow
                    key={item.id}
                    item={item}
                    allItems={items}
                    showDone={meta.showDone}
                    todayStr={todayStr}
                    onZoom={(id) => setZoomStack([id])}
                    onToggleCollapse={handleToggleCollapse}
                    onEditTitle={(id, t) => handleEditContent(id, { title: t })}
                    onEditDetails={(id, b) => handleEditContent(id, { body: b })}
                    onSetStatus={handleSetStatus}
                    onAddSubItem={(pid, t, b, action) =>
                      handleCreate({ kind: 'day', key: selectedDay }, t, pid, b, undefined, action)
                    }
                    onReorder={handleReorder}
                    onIndent={handleIndent}
                    onOutdent={handleOutdent}
                    onMove={handleMove}
                    onDuplicate={handleDuplicate}
                    onDelete={handleDelete}
                    dragState={dragState}
                    onStartDrag={(id) =>
                      setDragState({ draggedId: id, overId: null, position: null })
                    }
                    focusTitleId={focusTitleId}
                    onClearFocusTitle={() => setFocusTitleId(null)}
                  />
                ))}

                {addingFor === 'day' ? (
                  <InlineCreateInput
                    placeholder="New item…"
                    canIndent={dayRoots.length > 0 && !dayRoots[dayRoots.length - 1]?.calendar}
                    canMoveUp={dayRoots.length > 0}
                    onSubmit={(t, b, action, keepOpen) => {
                      handleCreate({ kind: 'day', key: selectedDay }, t, null, b, undefined, action);
                      if (!keepOpen) setAddingFor(null);
                    }}
                    onCancel={() => setAddingFor(null)}
                  />
                ) : (
                  <button
                    type="button"
                    className="add-plus-btn"
                    onClick={() => setAddingFor('day')}
                  >
                    +
                  </button>
                )}
              </>
            )}
          </section>

          {upcomingContainers.length > 0 && (
            <section className="group-section upcoming-section">
              <div className="section-header-row">
                <button
                  type="button"
                  className="collapse-header"
                  onClick={() => setUpcomingOpen((v) => !v)}
                >
                  {upcomingOpen ? '▾' : '▸'} Upcoming ({upcomingContainers.length})
                </button>
              </div>
              {upcomingOpen && (
                <>
                  {upcomingGrouped.nearContainers.map(renderContainerGroup)}

                  {Array.from(upcomingGrouped.thisYearMonths.entries()).map(
                    ([month, containers]) => {
                      const open = Boolean(expandedBuckets[month]);
                      return (
                        <div key={month} className="bucket-group">
                          <button
                            type="button"
                            className="collapse-header"
                            onClick={() => toggleBucket(month)}
                          >
                            {open ? '▾' : '▸'} {month} ({containers.length})
                          </button>
                          {open && (
                            <div className="bucket-children">
                              {containers.map(renderContainerGroup)}
                            </div>
                          )}
                        </div>
                      );
                    }
                  )}

                  {Array.from(upcomingGrouped.futureYears.entries()).map(
                    ([year, monthMap]) => {
                      const yearOpen = Boolean(expandedBuckets[year]);
                      const totalGroups = Array.from(monthMap.values()).reduce(
                        (s, arr) => s + arr.length,
                        0
                      );
                      return (
                        <div key={year} className="bucket-group">
                          <button
                            type="button"
                            className="collapse-header"
                            onClick={() => toggleBucket(year)}
                          >
                            {yearOpen ? '▾' : '▸'} {year} ({totalGroups})
                          </button>
                          {yearOpen && (
                            <div className="bucket-children">
                              {Array.from(monthMap.entries()).map(
                                ([month, containers]) => {
                                  const monthOpen = Boolean(
                                    expandedBuckets[month]
                                  );
                                  return (
                                    <div key={month} className="bucket-group">
                                      <button
                                        type="button"
                                        className="collapse-header"
                                        onClick={() => toggleBucket(month)}
                                      >
                                        {monthOpen ? '▾' : '▸'} {month} (
                                        {containers.length})
                                      </button>
                                      {monthOpen && (
                                        <div className="bucket-children">
                                          {containers.map(renderContainerGroup)}
                                        </div>
                                      )}
                                    </div>
                                  );
                                }
                              )}
                            </div>
                          )}
                        </div>
                      );
                    }
                  )}
                </>
              )}
            </section>
          )}

          <section ref={notesSectionRef} className="group-section">
            <div className="section-header-row">
              <button
                type="button"
                className="collapse-header"
                onClick={() => setNotesOpen((v) => !v)}
              >
                {notesOpen ? '▾' : '▸'} Notes ({notesRoots.length})
              </button>
            </div>
            {notesOpen && (
              <>
                {notesRoots.map((item) => (
                  <OutlineRow
                    key={item.id}
                    item={item}
                    allItems={items}
                    showDone={meta.showDone}
                    todayStr={todayStr}
                    onZoom={(id) => setZoomStack([id])}
                    onToggleCollapse={handleToggleCollapse}
                    onEditTitle={(id, t) => handleEditContent(id, { title: t })}
                    onEditDetails={(id, b) => handleEditContent(id, { body: b })}
                    onSetStatus={handleSetStatus}
                    onAddSubItem={(pid, t, b, action) =>
                      handleCreate({ kind: 'notes', key: 'notes' }, t, pid, b, undefined, action)
                    }
                    onReorder={handleReorder}
                    onIndent={handleIndent}
                    onOutdent={handleOutdent}
                    onMove={handleMove}
                    onDuplicate={handleDuplicate}
                    onDelete={handleDelete}
                    dragState={dragState}
                    onStartDrag={(id) =>
                      setDragState({ draggedId: id, overId: null, position: null })
                    }
                    focusTitleId={focusTitleId}
                    onClearFocusTitle={() => setFocusTitleId(null)}
                  />
                ))}
                {addingFor === 'notes' ? (
                  <InlineCreateInput
                    placeholder="New note…"
                    canIndent={notesRoots.length > 0 && !notesRoots[notesRoots.length - 1]?.calendar}
                    canMoveUp={notesRoots.length > 0}
                    onSubmit={(t, b, action, keepOpen) => {
                      handleCreate({ kind: 'notes', key: 'notes' }, t, null, b, undefined, action);
                      if (!keepOpen) setAddingFor(null);
                    }}
                    onCancel={() => setAddingFor(null)}
                  />
                ) : (
                  <button
                    type="button"
                    className="add-plus-btn"
                    onClick={() => setAddingFor('notes')}
                  >
                    +
                  </button>
                )}
              </>
            )}
          </section>

          {archivedItems.length > 0 && (
            <section className="archived-section">
              <button
                type="button"
                className="collapse-header"
                onClick={() => setArchivedOpen((v) => !v)}
              >
                {archivedOpen ? '▾' : '▸'} Archived ({archivedItems.length})
              </button>
              {archivedOpen &&
                archivedItems.map((item) => (
                  <div key={item.id} className="overdue-row">
                    <button
                      type="button"
                      className="overdue-title"
                      onClick={() => setZoomStack([item.id])}
                    >
                      {item.title}
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => handleSetStatus(item.id, 'open')}
                    >
                      Unarchive
                    </button>
                  </div>
                ))}
            </section>
          )}
        </main>
      )}

      <footer className="sync-bar">
        <div className="sync-actions">
          <span className="sync-status-text">
            {syncing
              ? 'Syncing…'
              : syncStatus ||
                (meta.lastPulledAt
                  ? `Last sync ${new Date(meta.lastPulledAt).toLocaleTimeString()}`
                  : 'Not synced yet')}
          </span>
        </div>
      </footer>

      <nav className="jump-dock" aria-label="Quick jump navigation">
          <button
            type="button"
            className="jump-dock-btn jump-dock-icon"
            aria-label="Scroll to top"
            title="Top"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          >
            <svg
              className="dock-svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="12" y1="19" x2="12" y2="5" />
              <polyline points="5 12 12 5 19 12" />
            </svg>
          </button>
          <button
            type="button"
            className="jump-dock-btn"
            title="Jump to Today"
            onClick={() => {
              if (zoomStack.length > 0) setZoomStack([]);
              if (searchQuery) setSearchQuery('');
              setDayOpen(true);
              setTimeout(() => {
                datedSectionRef.current?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'start',
                });
              }, 0);
            }}
          >
            Today
          </button>
          <button
            type="button"
            className="jump-dock-btn"
            title="Jump to Notes"
            onClick={() => {
              if (zoomStack.length > 0) setZoomStack([]);
              if (searchQuery) setSearchQuery('');
              setNotesOpen(true);
              setTimeout(() => {
                notesSectionRef.current?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'start',
                });
              }, 0);
            }}
          >
            Notes
          </button>
          <button
            type="button"
            className="jump-dock-btn jump-dock-icon"
            aria-label="Scroll to bottom"
            title="Bottom"
            onClick={() =>
              window.scrollTo({
                top: document.documentElement.scrollHeight,
                behavior: 'smooth',
              })
            }
          >
            <svg
              className="dock-svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="12" y1="5" x2="12" y2="19" />
              <polyline points="19 12 12 19 5 12" />
            </svg>
          </button>
          <button
            type="button"
            className="jump-dock-btn jump-dock-icon"
            aria-label="Find"
            title="Find (/)"
            onClick={() => {
              if (zoomStack.length > 0) setZoomStack([]);
              setTimeout(() => {
                searchInputRef.current?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'center',
                });
                searchInputRef.current?.focus();
              }, 0);
            }}
          >
            <svg
              className="dock-svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7.5" />
              <line x1="20" y1="20" x2="16.4" y2="16.4" />
            </svg>
          </button>
          <button
            type="button"
            className={`jump-dock-btn jump-dock-icon jump-dock-sync ${
              syncing ? 'is-syncing' : ''
            }`}
            disabled={syncing || !isOnline}
            aria-label={
              syncing
                ? 'Syncing'
                : dirtyCount > 0
                  ? `Sync (${dirtyCount} unsynced)`
                  : 'Sync'
            }
            title={
              syncing
                ? 'Syncing…'
                : dirtyCount > 0
                  ? `Sync (${dirtyCount} unsynced)`
                  : 'Sync'
            }
            onClick={() => void handleSmartSync()}
          >
            <svg
              className="dock-svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
              <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
              <path d="M16 16h5v5" />
            </svg>
            {dirtyCount > 0 && !syncing && <span className="sync-dirty-dot" />}
          </button>
          <button
            type="button"
            className="jump-dock-btn jump-dock-add"
            aria-label="Quick add item"
            title="Quick add"
            onClick={() => setQuickAddOpen(true)}
          >
            <svg
              className="dock-svg"
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <line x1="8" y1="3" x2="8" y2="13" />
              <line x1="3" y1="8" x2="13" y2="8" />
            </svg>
          </button>
        </nav>

      {undoCount > 0 && (
        <button
          type="button"
          className="undo-fab"
          onClick={() => void handleUndo()}
          title="Undo last edit (Ctrl/Cmd+Z)"
        >
          ↶ Undo
        </button>
      )}

      <ChatBubble
        apiKey={settings.geminiApiKey}
        model={settings.geminiModel || DEFAULT_SETTINGS.geminiModel}
        todayStr={todayStr}
        isOnline={isOnline}
        executor={geminiExecutor}
        onSnapshotBeforeMutate={() => {
          aiSnapshotRef.current = {
            items: itemsRef.current,
            deletes: pendingDeletes,
          };
        }}
        onUndoLastAi={() => {
          if (!aiSnapshotRef.current) return;
          void replaceAllItems(aiSnapshotRef.current.items);
          setItems(aiSnapshotRef.current.items);
          itemsRef.current = aiSnapshotRef.current.items;
          aiSnapshotRef.current = null;
        }}
        canUndo={aiSnapshotRef.current !== null}
      />

      {quickAddOpen && (
        <QuickAddModal
          todayStr={todayStr}
          selectedDay={selectedDay}
          onAdd={({ title, body, container, time }) => {
            handleCreate(container, title, null, body, time);
          }}
          onImportTree={({ container, nodes }) => {
            const res = createJournalTree(itemsRef.current, {
              container,
              parentId: null,
              nodes,
            });
            if (res.created.length > 0) {
              void persistItems(res.items);
            }
          }}
          onClose={() => setQuickAddOpen(false)}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onSave={(next) => {
            setSettings(next);
            saveSettings(next);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
