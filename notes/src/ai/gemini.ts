import { scoreItemSearch, tokenizeQuery } from '../core/search';
import {
  containerDisplayLabel,
  containerToEndDate,
  containerToSortDate,
  hasInactiveAncestor,
} from '../core/tree';
import { ContainerRef, ItemStatus, JournalItem } from '../core/types';

export type GeminiToolExecutor = {
  getContextSnapshot?: () => string;
  searchItems: (query: string) => JournalItem[];
  listDay: (date: string) => JournalItem[];
  listOverdue: () => JournalItem[];
  listNotes: () => JournalItem[];
  getItem: (id: string) => JournalItem | null;
  createItem: (args: {
    title: string;
    body?: string;
    containerKind: ContainerRef['kind'];
    containerKey: string;
    parentId?: string | null;
    time?: string;
  }) => JournalItem;
  createTree: (args: {
    containerKind: ContainerRef['kind'];
    containerKey: string;
    parentId?: string | null;
    nodes: Array<{
      key?: string;
      parentKey?: string;
      title: string;
      body?: string;
      time?: string;
    }>;
  }) => JournalItem[];
  updateItem: (args: {
    id: string;
    title?: string;
    body?: string;
    time?: string;
  }) => JournalItem | null;
  moveItem: (args: {
    id: string;
    containerKind: ContainerRef['kind'];
    containerKey: string;
    parentId?: string | null;
  }) => JournalItem | null;
  setStatus: (args: { id: string; status: ItemStatus }) => JournalItem | null;
  deleteItem: (id: string) => boolean;
};

type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }
  | { functionCall: { name: string; args: Record<string, unknown> } }
  | { functionResponse: { name: string; response: { result: unknown } } };

type GeminiContent = {
  role: 'user' | 'model';
  parts: GeminiPart[];
};

const TOOL_DECLARATIONS = [
  {
    name: 'search_items',
    description: 'Search journal items by title or body text.',
    parameters: {
      type: 'OBJECT',
      properties: { query: { type: 'STRING' } },
      required: ['query'],
    },
  },
  {
    name: 'list_day',
    description: 'List non-archived items for a given date (YYYY-MM-DD).',
    parameters: {
      type: 'OBJECT',
      properties: { date: { type: 'STRING' } },
      required: ['date'],
    },
  },
  {
    name: 'list_overdue',
    description: 'List past-dated open non-calendar items.',
  },
  {
    name: 'list_notes',
    description: 'List open/done items in the Notes container.',
  },
  {
    name: 'create_item',
    description:
      'Create a single journal item in a day, week, month, year, or notes container. Optionally set parentId to nest under an existing item.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING' },
        body: { type: 'STRING' },
        containerKind: { type: 'STRING', enum: ['day', 'week', 'month', 'year', 'notes'] },
        containerKey: { type: 'STRING' },
        parentId: { type: 'STRING' },
        time: { type: 'STRING' },
      },
      required: ['title', 'containerKind', 'containerKey'],
    },
  },
  {
    name: 'create_tree',
    description:
      'Create multiple items or a nested tree of items and sub-items in a single call. Provide nodes in parent-before-child order, giving parent nodes a short local "key" (e.g. "n1") and setting "parentKey" on child nodes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        containerKind: { type: 'STRING', enum: ['day', 'week', 'month', 'year', 'notes'] },
        containerKey: { type: 'STRING' },
        parentId: { type: 'STRING' },
        nodes: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              key: { type: 'STRING' },
              parentKey: { type: 'STRING' },
              title: { type: 'STRING' },
              body: { type: 'STRING' },
              time: { type: 'STRING' },
            },
            required: ['title'],
          },
        },
      },
      required: ['containerKind', 'containerKey', 'nodes'],
    },
  },
  {
    name: 'update_item',
    description: 'Update title, body, or time of an existing item by id.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'STRING' },
        title: { type: 'STRING' },
        body: { type: 'STRING' },
        time: { type: 'STRING' },
      },
      required: ['id'],
    },
  },
  {
    name: 'move_item',
    description:
      'Move an item (and its subtree) to another day/period/notes container, optionally nesting under parentId.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'STRING' },
        containerKind: { type: 'STRING', enum: ['day', 'week', 'month', 'year', 'notes'] },
        containerKey: { type: 'STRING' },
        parentId: { type: 'STRING' },
      },
      required: ['id', 'containerKind', 'containerKey'],
    },
  },
  {
    name: 'set_status',
    description: 'Mark an item open, done, or archived.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'STRING' },
        status: { type: 'STRING', enum: ['open', 'done', 'archived'] },
      },
      required: ['id', 'status'],
    },
  },
  {
    name: 'delete_item',
    description: 'Delete an item and its subtree by id.',
    parameters: {
      type: 'OBJECT',
      properties: { id: { type: 'STRING' } },
      required: ['id'],
    },
  },
];

const summarizeItem = (item: JournalItem) => ({
  id: item.id,
  title: item.title,
  status: item.status,
  container: item.container,
  time: item.time,
  body: item.body.slice(0, 300),
  isCalendar: Boolean(item.calendar),
});

const runTool = (
  name: string,
  args: Record<string, unknown>,
  exec: GeminiToolExecutor
): unknown => {
  switch (name) {
    case 'search_items':
      return exec.searchItems(String(args.query ?? '')).slice(0, 20).map(summarizeItem);
    case 'list_day':
      return exec.listDay(String(args.date ?? '')).map(summarizeItem);
    case 'list_overdue':
      return exec.listOverdue().map(summarizeItem);
    case 'list_notes':
      return exec.listNotes().map(summarizeItem);
    case 'create_item':
      return summarizeItem(
        exec.createItem({
          title: String(args.title ?? ''),
          body: args.body ? String(args.body) : undefined,
          containerKind: (args.containerKind as ContainerRef['kind']) ?? 'day',
          containerKey: String(args.containerKey ?? ''),
          parentId: args.parentId ? String(args.parentId) : null,
          time: args.time ? String(args.time) : undefined,
        })
      );
    case 'create_tree': {
      const rawNodes = Array.isArray(args.nodes) ? args.nodes : [];
      const nodes = rawNodes
        .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === 'object'))
        .map((n) => ({
          key: n.key !== undefined ? String(n.key) : undefined,
          parentKey: n.parentKey !== undefined ? String(n.parentKey) : undefined,
          title: String(n.title ?? ''),
          body: n.body !== undefined ? String(n.body) : undefined,
          time: n.time !== undefined ? String(n.time) : undefined,
        }));
      const created = exec.createTree({
        containerKind: (args.containerKind as ContainerRef['kind']) ?? 'notes',
        containerKey: String(args.containerKey ?? 'notes'),
        parentId: args.parentId ? String(args.parentId) : null,
        nodes,
      });
      return {
        createdCount: created.length,
        root: created[0] ? summarizeItem(created[0]) : null,
      };
    }
    case 'update_item': {
      const updated = exec.updateItem({
        id: String(args.id ?? ''),
        title: args.title !== undefined ? String(args.title) : undefined,
        body: args.body !== undefined ? String(args.body) : undefined,
        time: args.time !== undefined ? String(args.time) : undefined,
      });
      return updated ? summarizeItem(updated) : { error: 'Item not found' };
    }
    case 'move_item': {
      const moved = exec.moveItem({
        id: String(args.id ?? ''),
        containerKind: (args.containerKind as ContainerRef['kind']) ?? 'day',
        containerKey: String(args.containerKey ?? ''),
        parentId: args.parentId ? String(args.parentId) : null,
      });
      return moved ? summarizeItem(moved) : { error: 'Item not found' };
    }
    case 'set_status': {
      const updated = exec.setStatus({
        id: String(args.id ?? ''),
        status: (args.status as ItemStatus) ?? 'done',
      });
      return updated ? summarizeItem(updated) : { error: 'Item not found' };
    }
    case 'delete_item':
      return { deleted: exec.deleteItem(String(args.id ?? '')) };
    default:
      return { error: `Unknown tool: ${name}` };
  }
};

export const speakText = (text: string): void => {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    return;
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  const hasCjk = /[\u4e00-\u9fff]/.test(text);
  utterance.lang = hasCjk ? 'zh-CN' : 'en-US';
  window.speechSynthesis.speak(utterance);
};

export const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

export type ThinkingLevel = 'low' | 'medium' | 'high';

const DEEP_KEYWORDS_RE =
  /\b(plan|organize|summarize|prioritize|compare|schedule|analyze|review|suggest|recommend|why|how should)\b|整理|计划|总结|分析|安排|建议/i;

export const chooseThinkingLevel = (
  userText?: string,
  forceDeep = false
): ThinkingLevel => {
  if (forceDeep) return 'high';
  const text = (userText ?? '').trim();
  // Check only the first line / instruction so pasted note content doesn't trigger deep thinking
  const head = text.split('\n')[0] ?? text;
  if (DEEP_KEYWORDS_RE.test(head)) {
    return 'medium';
  }
  return 'low';
};

const FALLBACK_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const fetchWithTimeout = async (
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> => {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
};

const buildPayloadForModel = (
  modelName: string,
  thinkingLevel: ThinkingLevel,
  basePayload: Record<string, unknown>
): Record<string, unknown> => {
  if (modelName.startsWith('gemini-4-') || modelName.startsWith('gemini-3.8-')) {
    return {
      ...basePayload,
      generationConfig: {
        thinkingConfig: {
          thinkingLevel,
        },
      },
    };
  }
  return basePayload;
};

const generateContentWithRetry = async (
  apiKey: string,
  primaryModel: string,
  thinkingLevel: ThinkingLevel,
  payload: Record<string, unknown>
): Promise<Response> => {
  const candidates = Array.from(
    new Set([primaryModel, ...FALLBACK_MODELS])
  );

  let lastRes: Response | null = null;
  let lastError: unknown = null;

  for (let i = 0; i < candidates.length; i += 1) {
    const candidateModel = candidates[i];
    const effectiveThinking: ThinkingLevel = i === 0 ? thinkingLevel : 'low';
    const timeoutMs = i === 0 ? 45_000 : 30_000;
    const maxAttempts = i === 0 ? 2 : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (attempt > 0) await sleep(900);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
      try {
        const res = await fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(
              buildPayloadForModel(candidateModel, effectiveThinking, payload)
            ),
          },
          timeoutMs
        );
        if (res.ok) return res;
        if (i === 0 || res.status !== 404) {
          lastRes = res;
        }
        if (res.status === 404) {
          break; // try next fallback model immediately
        }
        if (res.status !== 503 && res.status !== 429) {
          if (i === 0) return res;
          break;
        }
      } catch (err) {
        lastError = err;
        // On timeout or Safari "Load failed", move to faster fallback model
        break;
      }
    }
  }

  if (lastRes) return lastRes;
  const msg =
    lastError instanceof Error && lastError.name === 'AbortError'
      ? 'Request timed out. Try again or switch to gemini-3.8-flash in Settings.'
      : lastError instanceof Error
        ? `${lastError.message} (try again or switch to gemini-3.8-flash in Settings)`
        : 'Network error calling Gemini API.';
  throw new Error(msg);
};

export const fetchAvailableGeminiModels = async (
  apiKey: string
): Promise<Array<{ id: string; label: string }>> => {
  if (!apiKey.trim()) {
    throw new Error('Enter your Gemini API key first.');
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey.trim())}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch models (${res.status})`);
  }
  const data = (await res.json()) as {
    models?: Array<{
      name?: string;
      displayName?: string;
      supportedGenerationMethods?: string[];
    }>;
  };
  return (data.models ?? [])
    .filter(
      (m) =>
        m.name?.startsWith('models/gemini-') &&
        m.supportedGenerationMethods?.includes('generateContent') &&
        !m.name.includes('embedding') &&
        !m.name.includes('tts') &&
        !m.name.includes('image')
    )
    .map((m) => {
      const id = m.name!.replace(/^models\//, '');
      return { id, label: m.displayName ? `${m.displayName} (${id})` : id };
    });
};

export const runGeminiTurn = async (params: {
  apiKey: string;
  model: string;
  todayStr: string;
  history: GeminiContent[];
  userText?: string;
  audioBlob?: Blob;
  forceDeep?: boolean;
  executor: GeminiToolExecutor;
}): Promise<{ replyText: string; mutated: boolean; nextHistory: GeminiContent[] }> => {
  const { apiKey, model, todayStr, executor } = params;
  if (!apiKey.trim()) {
    throw new Error('Gemini API key is required in Settings.');
  }

  const userParts: GeminiPart[] = [];
  if (params.audioBlob) {
    const base64 = await blobToBase64(params.audioBlob);
    userParts.push({
      inlineData: {
        mimeType: params.audioBlob.type || 'audio/mp4',
        data: base64,
      },
    });
  }
  if (params.userText?.trim()) {
    userParts.push({ text: params.userText.trim() });
  } else if (params.audioBlob) {
    userParts.push({
      text: 'Listen to the user voice message and answer or update their journal using tools.',
    });
  }

  const contents: GeminiContent[] = [
    ...params.history,
    { role: 'user', parts: userParts },
  ];

  const snapshot = executor.getContextSnapshot?.() ?? '';
  const systemInstruction = {
    parts: [
      {
        text: `You are Daily Notes assistant. Today is ${todayStr}.
The live journal snapshot below already lists Today, Overdue, Upcoming, and top-level Notes with their IDs.
- Answer directly from the snapshot without calling read tools unless you need item body details or older items not in the snapshot.
- Use IDs from the snapshot directly when calling update_item, move_item, set_status, or delete_item (no need to search first if the ID is already listed).
- When adding multiple items or a nested tree with sub-items, ALWAYS use create_tree in a single tool call (with short keys and parentKey references) instead of calling create_item repeatedly.
- Keep replies concise and natural. Never modify calendar items.${snapshot ? `\n\n${snapshot}` : ''}`,
      },
    ],
  };

  let mutated = false;
  const WRITE_TOOLS = new Set([
    'create_item',
    'create_tree',
    'update_item',
    'move_item',
    'set_status',
    'delete_item',
  ]);

  const thinkingLevel = chooseThinkingLevel(params.userText, params.forceDeep);

  for (let step = 0; step < 6; step += 1) {
    const res = await generateContentWithRetry(apiKey, model, thinkingLevel, {
      systemInstruction,
      contents,
      tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini API ${res.status}: ${errText || res.statusText}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: GeminiContent }>;
    };
    const modelContent = data.candidates?.[0]?.content;
    if (!modelContent) {
      throw new Error('Empty response from Gemini.');
    }

    contents.push(modelContent);
    const fnCalls = modelContent.parts.filter(
      (p): p is { functionCall: { name: string; args: Record<string, unknown> } } =>
        'functionCall' in p
    );

    if (fnCalls.length === 0) {
      const replyText = modelContent.parts
        .filter((p): p is { text: string } => 'text' in p)
        .map((p) => p.text)
        .join('\n')
        .trim();
      return {
        replyText: replyText || 'Done.',
        mutated,
        nextHistory: contents,
      };
    }

    const executed = fnCalls.map((call) => {
      if (WRITE_TOOLS.has(call.functionCall.name)) {
        mutated = true;
      }
      const result = runTool(call.functionCall.name, call.functionCall.args ?? {}, executor);
      return { name: call.functionCall.name, args: call.functionCall.args ?? {}, result };
    });

    const responseParts: GeminiPart[] = executed.map(({ name, result }) => ({
      functionResponse: {
        name,
        response: { result },
      },
    }));

    contents.push({ role: 'user', parts: responseParts });

    // Skip an extra confirmation round-trip when every tool call was a successful write
    const allCleanWrites =
      executed.length > 0 &&
      executed.every(
        ({ name, result }) =>
          WRITE_TOOLS.has(name) &&
          !(
            result &&
            typeof result === 'object' &&
            ('error' in result || ('deleted' in result && (result as { deleted: boolean }).deleted === false))
          )
      );

    if (allCleanWrites) {
      const modelInlineText = modelContent.parts
        .filter((p): p is { text: string } => 'text' in p)
        .map((p) => p.text)
        .join('\n')
        .trim();
      const summary = modelInlineText || formatWriteSummary(executed);
      contents.push({ role: 'model', parts: [{ text: summary }] });
      return {
        replyText: summary,
        mutated,
        nextHistory: contents,
      };
    }
  }

  return {
    replyText: 'Completed tool calls.',
    mutated,
    nextHistory: contents,
  };
};

const formatWriteSummary = (
  executed: Array<{ name: string; args: Record<string, unknown>; result: unknown }>
): string => {
  const lines: string[] = [];
  for (const { name, args, result } of executed) {
    const r = (result && typeof result === 'object' ? result : {}) as Record<string, unknown>;
    if (name === 'create_tree') {
      const count = Number(r.createdCount ?? 0);
      const root = r.root as { title?: string; container?: ContainerRef } | null | undefined;
      const where = root?.container ? containerDisplayLabel(root.container) : String(args.containerKey ?? 'Notes');
      lines.push(
        root?.title
          ? `Added ${count} item${count === 1 ? '' : 's'} under "${root.title}" in ${where}.`
          : `Added ${count} item${count === 1 ? '' : 's'} to ${where}.`
      );
    } else if (name === 'create_item') {
      const title = String(r.title ?? args.title ?? 'item');
      const container = r.container as ContainerRef | undefined;
      const where = container ? containerDisplayLabel(container) : String(args.containerKey ?? '');
      lines.push(`Added "${title}" to ${where}.`);
    } else if (name === 'update_item') {
      lines.push(`Updated "${String(r.title ?? 'item')}".`);
    } else if (name === 'move_item') {
      const container = r.container as ContainerRef | undefined;
      const where = container ? containerDisplayLabel(container) : String(args.containerKey ?? '');
      lines.push(`Moved "${String(r.title ?? 'item')}" to ${where}.`);
    } else if (name === 'set_status') {
      lines.push(`Marked "${String(r.title ?? 'item')}" as ${String(r.status ?? args.status ?? 'updated')}.`);
    } else if (name === 'delete_item') {
      lines.push('Deleted item.');
    }
  }
  return lines.join('\n') || 'Done.';
};

export const buildCompactContextSnapshot = (
  items: JournalItem[],
  todayStr: string
): string => {
  const byId = new Map(items.map((i) => [i.id, i]));
  const fmt = (i: JournalItem) =>
    `- [${i.id}] ${i.status === 'done' ? '[done] ' : ''}${i.time ? `${i.time} ` : ''}${i.title}${i.calendar ? ' (cal)' : ''}`;

  const todayList = items
    .filter(
      (i) =>
        i.status !== 'archived' &&
        i.container.kind === 'day' &&
        i.container.key === todayStr
    )
    .sort((a, b) => a.order - b.order)
    .slice(0, 30);

  const overdueList = items
    .filter(
      (i) =>
        i.status === 'open' &&
        !i.calendar &&
        i.container.kind !== 'notes' &&
        containerToEndDate(i.container) < todayStr &&
        !hasInactiveAncestor(i, byId)
    )
    .sort((a, b) =>
      containerToSortDate(b.container).localeCompare(containerToSortDate(a.container))
    )
    .slice(0, 25);

  const upcomingList = items
    .filter(
      (i) =>
        i.status !== 'archived' &&
        !i.parentId &&
        i.container.kind !== 'notes' &&
        (i.container.kind === 'day'
          ? i.container.key > todayStr
          : containerToEndDate(i.container) >= todayStr)
    )
    .sort((a, b) =>
      containerToSortDate(a.container).localeCompare(containerToSortDate(b.container))
    )
    .slice(0, 30);

  const notesList = items
    .filter(
      (i) => i.status !== 'archived' && !i.parentId && i.container.kind === 'notes'
    )
    .sort((a, b) => a.order - b.order)
    .slice(0, 40);

  const sections: string[] = [];
  sections.push(
    `TODAY (${todayStr}):\n${todayList.length ? todayList.map(fmt).join('\n') : '(none)'}`
  );
  if (overdueList.length > 0) {
    sections.push(
      `OVERDUE:\n${overdueList.map((i) => `- [${i.id}] (${i.container.key}) ${i.title}`).join('\n')}`
    );
  }
  if (upcomingList.length > 0) {
    sections.push(
      `UPCOMING:\n${upcomingList.map((i) => `- [${i.id}] (${i.container.key}) ${i.title}${i.calendar ? ' (cal)' : ''}`).join('\n')}`
    );
  }
  if (notesList.length > 0) {
    sections.push(
      `NOTES (top-level):\n${notesList.map((i) => `- [${i.id}] ${i.title}`).join('\n')}`
    );
  }

  return sections.join('\n\n');
};

export const createExecutorFromItems = (
  getItems: () => JournalItem[],
  todayStr: string,
  actions: {
    create: GeminiToolExecutor['createItem'];
    createTree: GeminiToolExecutor['createTree'];
    update: GeminiToolExecutor['updateItem'];
    move: GeminiToolExecutor['moveItem'];
    setStatus: GeminiToolExecutor['setStatus'];
    remove: GeminiToolExecutor['deleteItem'];
  }
): GeminiToolExecutor => ({
  getContextSnapshot: () => buildCompactContextSnapshot(getItems(), todayStr),
  searchItems: (query) => {
    const tokens = tokenizeQuery(query);
    if (tokens.length === 0) return [];
    const scored: Array<{ item: JournalItem; score: number }> = [];
    for (const item of getItems()) {
      if (item.status === 'archived') continue;
      const score = scoreItemSearch(item, tokens, {
        includeBody: true,
        fullQuery: query,
      });
      if (score !== null) scored.push({ item, score });
    }
    scored.sort((a, b) => a.score - b.score);
    return scored.map((s) => s.item);
  },
  listDay: (date) =>
    getItems()
      .filter((i) => i.status !== 'archived' && i.container.kind === 'day' && i.container.key === date)
      .sort((a, b) => a.order - b.order),
  listOverdue: () => {
    const all = getItems();
    const byId = new Map(all.map((i) => [i.id, i]));
    return all.filter(
      (i) =>
        i.status === 'open' &&
        !i.calendar &&
        i.container.kind !== 'notes' &&
        containerToEndDate(i.container) < todayStr &&
        !hasInactiveAncestor(i, byId)
    );
  },
  listNotes: () =>
    getItems()
      .filter((i) => i.status !== 'archived' && i.container.kind === 'notes')
      .sort((a, b) => a.order - b.order),
  getItem: (id) => getItems().find((i) => i.id === id) ?? null,
  createItem: actions.create,
  createTree: actions.createTree,
  updateItem: actions.update,
  moveItem: actions.move,
  setStatus: actions.setStatus,
  deleteItem: actions.remove,
});
