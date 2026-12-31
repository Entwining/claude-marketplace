import type {
  EngineInterface,
  ModelApiError,
  ModelCompleteRequest,
  ModelCompleteResult,
  ModelTextBlock,
  ModelUsage,
  ToolJudgeInput,
} from 'claude-code';

import { recentCalls, type ToolCall } from './calls.ts';
import type { FactRequest } from './facts.ts';
import { REVIEW_SYSTEM } from './policy.ts';
import { parseVerdict, type Reply } from './verdict.ts';
import { clip, keptMessages, userMessages, type UserMessages } from './messages.ts';

export type ReviewCase = {
  tool: string;
  input: unknown;
  messages: UserMessages;
  replyTo?: string;
  brief?: string;
  toolCalls?: readonly ToolCall[];
  cwd?: string;
  facts?: unknown;
};

export type Verdict = {
  verdict: 'allow' | 'review';
  reason: string;
  isAnswered: boolean;
  failure?: string;
  retried?: string[];
  checks?: readonly FactRequest[];
  facts?: unknown;
  usage: Array<ModelUsage & { model?: string }>;
};

export type ReviewHost = {
  complete: (
    request: Pick<ModelCompleteRequest, 'system' | 'prompt' | 'timeoutMs'>,
  ) => Promise<ModelCompleteResult>;
  gather: (requests: readonly FactRequest[]) => Promise<unknown>;
  now: () => Promise<number>;
  sleep: (ms: number) => Promise<void>;
};

const BRIEF_CHARS = 8000;
const REVIEW_TIMEOUT_MS = 90_000;
const CALL_TIMEOUT_MS = 45_000;
// Unlike model calls, both retry waits count against the hook's ten seconds.
const RETRY_DELAY_MS = 2000;
const TRANSIENT = new Set<ModelApiError>(['rate_limit', 'overloaded', 'server_error']);

// Some providers cache the system prompt only with a matching prompt prefix.
export function reviewPrompt(call: ReviewCase): ModelTextBlock[] {
  const words = {
    user_messages: keptMessages(call.messages),
    assistant_message_before_last_user_reply: call.replyTo,
  };
  const document = JSON.stringify(
    {
      ...words,
      ...(call.brief === undefined ? {} : { subagent_brief: clip(call.brief, BRIEF_CHARS) }),
      recent_tool_calls: call.toolCalls,
      cwd: call.cwd,
      tool: call.tool,
      input: call.input,
      facts: call.facts,
    },
    null,
    2,
  );
  const head = JSON.stringify(words, null, 2).slice(0, -2);
  return [{ text: head, cache: true }, { text: document.slice(head.length) }];
}

type Run = { deadline: number; usage: Verdict['usage']; retried: string[] };

async function ask(
  host: ReviewHost,
  call: ReviewCase,
  run: Run,
): Promise<Reply | { failure: string }> {
  const prompt = reviewPrompt(call);
  for (let retry = false; ; retry = true) {
    const startedAt = await host.now();
    const timeoutMs = Math.min(run.deadline - startedAt, CALL_TIMEOUT_MS);
    if (timeoutMs <= 0) return { failure: 'timeout' };
    let result: ModelCompleteResult;
    try {
      result = await host.complete({
        system: [{ text: REVIEW_SYSTEM, cache: true }],
        prompt,
        timeoutMs,
      });
    } catch (error) {
      return { failure: String(error) };
    }
    run.usage.push(
      'model' in result && typeof result.model === 'string'
        ? { ...result.usage, model: result.model }
        : result.usage,
    );
    if (result.isAnswered) return parseVerdict(result.text);

    // The engine reports both cancellation and timeout as aborted.
    const timedOut = result.reason === 'aborted' && (await host.now()) - startedAt >= timeoutMs;
    const failure =
      result.reason === 'api-error'
        ? `api-error ${result.error} (${result.status})`
        : timedOut
          ? 'timeout'
          : result.reason;
    const retryable =
      timedOut ||
      result.reason === 'empty-reply' ||
      (result.reason === 'api-error' && TRANSIENT.has(result.error));
    if (retry || !retryable || (await host.now()) + RETRY_DELAY_MS >= run.deadline)
      return { failure };
    run.retried.push(failure);
    await host.sleep(RETRY_DELAY_MS);
  }
}

export async function review(call: ReviewCase, host: ReviewHost): Promise<Verdict> {
  const run: Run = { deadline: (await host.now()) + REVIEW_TIMEOUT_MS, usage: [], retried: [] };
  const spent = () => ({
    usage: run.usage,
    ...(run.retried.length > 0 ? { retried: run.retried } : {}),
  });

  const first = await ask(host, call, run);
  if ('failure' in first)
    return { verdict: 'review', reason: 'no reply', isAnswered: false, ...first, ...spent() };
  if (first.verdict !== 'check') return { ...first, isAnswered: true, ...spent() };

  const checks = first.check;
  let facts: unknown;
  try {
    facts = await host.gather(checks);
  } catch (error) {
    return {
      verdict: 'review',
      reason: `facts unavailable (${String(error)}): ${first.reason}`,
      isAnswered: true,
      checks,
      ...spent(),
    };
  }

  const second = await ask(host, { ...call, facts }, run);
  if ('failure' in second)
    return {
      verdict: 'review',
      reason: `no reply to the facts: ${first.reason}`,
      isAnswered: false,
      ...second,
      checks,
      facts,
      ...spent(),
    };
  return {
    verdict: second.verdict === 'allow' ? 'allow' : 'review',
    reason: second.verdict === 'check' ? `still unsure: ${second.reason}` : second.reason,
    isAnswered: true,
    checks,
    facts,
    ...spent(),
  };
}

async function loopOf($: EngineInterface, agentId: string | undefined) {
  const rows = await (agentId === undefined
    ? $.session.messages({ last: 4096 })
    : $.session.messages({ agentId }));
  return Array.isArray(rows) ? rows : undefined;
}

async function digest(fields: unknown[]): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(fields));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}

export async function reviewCase(
  $: EngineInterface,
  { tool, input, agentId }: ToolJudgeInput,
  rejected: ReadonlySet<string>,
  denied: ReadonlySet<string>,
) {
  const key = await digest([tool, input]);
  if (rejected.has(key)) return 'rerun' as const;
  const messages = await userMessages($);
  if (messages.turns.length === 0) return 'skipped' as const;
  // A subagent can have its own directory and receives its brief as a user row.
  const [rows, cwd] = await Promise.all([loopOf($, agentId), $.session.cwd()]);
  const brief = agentId === undefined ? undefined : rows?.find((row) => row.role === 'user')?.text;
  // New observations or a missing proposal must not reopen the same request.
  const promptDigest = await digest([
    key,
    cwd,
    brief === undefined ? undefined : clip(brief, BRIEF_CHARS),
    keptMessages(messages),
    messages.replyToId,
  ]);
  if (denied.has(promptDigest)) return 'repeated' as const;
  const recent = rows === undefined ? undefined : recentCalls(rows);
  const main = agentId !== undefined && messages.replyToId ? await loopOf($, undefined) : rows;
  const replyTo = messages.replyToId
    ? main?.find((row) => row.role === 'assistant' && row.uuid === messages.replyToId)?.text
    : undefined;
  return {
    key,
    promptDigest,
    toolUseIds: recent?.ids,
    call: { tool, input, messages, replyTo, brief, toolCalls: recent?.calls, cwd },
  };
}
