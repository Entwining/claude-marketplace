import { mock } from 'claude-code/testing';
import type { ModelTextBlock, On, ToolJudgeResult, ToolUseSummary } from 'claude-code';
import type { MockClock } from 'claude-code/testing';

import { PREFIX } from './host.ts';

export type World = {
  classifier: ToolJudgeResult;
  classifierMs: number;
  reply: Reply;
  replies: Reply[];
  modelCalls: Array<{
    model: string;
    effort?: string;
    systemBlocks?: readonly ModelTextBlock[];
    prompt: string;
    timeoutMs?: number;
  }>;
  loop: Row[];
  agents: Record<string, Row[]>;
  files: Map<string, string>;
  git: Record<string, { exitCode: number; stdout: string }>;
  dropsPrompt: boolean;
  callFails: boolean;
  record: unknown;
  clock: MockClock;
  sessionId: string;
  env: Record<string, string>;
  store: Map<string, unknown>;
  storeLimit: number;
  writeGate: (() => Promise<void>) | undefined;
  failWrites: number;
  logged: (count: number, path?: string) => Promise<Array<Record<string, unknown>>>;
};

type Reply = string | undefined | { reason: string };
type Row = { role: 'user' | 'assistant'; text: string; uuid?: string; toolUses?: ToolUseSummary[] };

export const ALLOW = JSON.stringify({ reason: 'a reversible step of the task', verdict: 'allow' });
export const REVIEW = JSON.stringify({
  reason: 'sends a message nobody asked for',
  verdict: 'review',
});
export const ENGINE_VERSION = '0.0.0-synthetic';
export const LOG = '/home/u/.claude/preallow/s1.jsonl';

export const usageOf = (n: number) => ({
  input_tokens: n,
  output_tokens: 10 * n,
  cache_read_input_tokens: 100 * n,
  cache_creation_input_tokens: 1000 * n,
});

export function world(on: On, partial: Partial<World> = {}): World {
  const waiters: Array<[number, string, (lines: Array<Record<string, unknown>>) => void]> = [];
  const lines = (path: string) =>
    (w.files.get(path) ?? '')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  const w: World = {
    classifier: { decision: 'deny', reason: 'synthetic classifier denial' },
    classifierMs: 0,
    reply: ALLOW,
    replies: [],
    modelCalls: [],
    loop: [{ role: 'user', text: 'the main conversation' }],
    agents: {},
    files: new Map(),
    git: {},
    dropsPrompt: false,
    callFails: false,
    record: undefined,
    clock: mock.clock(on),
    sessionId: 's1',
    env: { HOME: '/home/u' },
    store: new Map(),
    storeLimit: 4 * 1024 * 1024,
    writeGate: undefined,
    failWrites: 0,
    logged: (count, path = LOG) =>
      new Promise((resolve) =>
        lines(path).length >= count ? resolve(lines(path)) : waiters.push([count, path, resolve]),
      ),
    ...partial,
  };
  mock.env(on, w.env);
  on('tool.check', async () => ({ decision: 'allow' }));
  on('tool.judge', async () => {
    // The mock clock doesn't advance Date.now().
    for (const until = Date.now() + w.classifierMs; Date.now() < until;);
    return w.classifier;
  });
  on('session.id', async () => ({ value: w.sessionId }));
  on('store.get', async (_$, e) => ({ value: w.store.get(e.key) }) as never);
  on('store.set', async (_$, e) => {
    await w.writeGate?.();
    const next = new Map(w.store).set(e.key, e.value);
    if (JSON.stringify(Object.fromEntries(next)).length > w.storeLimit)
      throw new Error('store over its limit');
    w.store = next;
    return { value: undefined } as never;
  });
  on('store.delete', async (_$, e) => {
    w.store.delete(e.key);
    return { value: undefined } as never;
  });
  on('store.keys', async () => ({ value: [...w.store.keys()] }) as never);
  on('session.messages', async (_$, e) => {
    const { agentId, last } = e;
    const rows = agentId === undefined ? w.loop : w.agents[agentId];
    const value = rows
      ?.slice(-(last ?? 4096))
      .map(({ uuid, ...row }) => ({ toolUses: [], ...row, uuid: last ? uuid : undefined })) ?? {
      deny: 'unknown agent',
    };
    return { value } as never;
  });
  on('model.complete', async (_$, e) => {
    const { model, effort, systemBlocks, prompt, timeoutMs } = e as World['modelCalls'][number];
    w.modelCalls.push({ model, effort, systemBlocks, prompt, timeoutMs });
    const reply = w.replies.length > 0 ? w.replies.shift() : w.reply;
    const value =
      reply === undefined
        ? { isAnswered: false, reason: 'api-error', error: 'invalid_request', status: 400 }
        : typeof reply === 'string'
          ? { isAnswered: true, text: reply, model: 'resolved-model' }
          : { isAnswered: false, ...reply };
    return { value: { ...value, usage: usageOf(w.modelCalls.length) } } as never;
  });
  on('session.cwd', async () => ({ value: '/w' }) as never);
  on('session.version', async () => ({ value: { version: ENGINE_VERSION } }) as never);
  on('session.usage', async () => ({ value: { startedAt: 0 } }) as never);
  on('process.run', async (_$, e) => {
    const { argv } = e as { argv: readonly string[] };
    const answer = w.git[argv.slice(PREFIX.length).join(' ')] ?? { exitCode: 0, stdout: '' };
    return { value: { ...answer, stderr: '', isStdoutTruncated: false } } as never;
  });
  on('fs.exists', async (_$, e) => ({ value: w.files.has(e.path) }));
  on('fs.read', async (_$, e) => {
    if (!w.files.has(e.path)) throw new Error(`no such file: ${e.path}`);
    return { value: w.files.get(e.path) } as never;
  });
  on(
    'fs.stat',
    async (_$, e) =>
      ({ value: { kind: 'file', size: (w.files.get(e.path) ?? '').length, mtimeMs: 0 } }) as never,
  );
  on('fs.write', async (_$, e) => {
    if (w.failWrites > 0 && w.failWrites--) throw new Error('disk full');
    w.files.set(e.path, e.text);
    for (const waiter of waiters.filter(([count, path]) => lines(path).length >= count)) {
      waiters.splice(waiters.indexOf(waiter), 1);
      waiter[2](lines(waiter[1]));
    }
    return { value: undefined } as never;
  });
  on('turn.complete', async (_$, e) => ({ text: e.answer }));
  on('prompt.submit', async (_$, e) =>
    w.dropsPrompt ? { drop: 'blocked beneath' } : { text: e.text },
  );
  on('tool.call', async () => {
    return { ref: 1, result: w.record, text: 'ok', isError: w.callFails } as never;
  });
  return w;
}
