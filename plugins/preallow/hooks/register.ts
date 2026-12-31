import type { ModelEffort, Register, ToolJudgeResult } from 'claude-code';

import { review, reviewCase } from './review.ts';
import { gatherFacts } from './facts.ts';
import { record } from './log.ts';
import { ANSWER_PREFIX, remember } from './messages.ts';

// Require an ownership decision for every new verdict field.
const OWNS_VERDICT = {
  plugin: true,
} satisfies Record<Exclude<keyof ToolJudgeResult, 'decision' | 'reason'>, boolean>;

const ENGINE_REJECTION = 'Only the auto-mode classifier can allow';

export const register: Register = (on, options) => {
  const model = (options.model as string) || 'opus';
  const effort = (options.effort as ModelEffort) || 'high';

  const allowedCalls = new Map<string, { key: string; agentId?: string }>();
  const rejectedCalls = new Set<string>();
  const deniedCalls = new Set<string>();

  let previous: { session: string; uuid: string } | undefined;
  on('turn.complete', async ($, e, next) => {
    for (const [id, call] of allowedCalls) if (call.agentId === e.agentId) allowedCalls.delete(id);
    if (e.agentId !== undefined) return next(e);
    previous = undefined;
    if (e.reason === 'answer' && e.answer && JSON.stringify(e.answer).length <= 12_000) {
      const rows = await $.session.messages({ last: 1 });
      const row = Array.isArray(rows) ? rows.at(-1) : undefined;
      if (row?.role === 'assistant' && row.uuid && row.text === e.answer)
        previous = { session: await $.session.id(), uuid: row.uuid };
    }
    return next(e);
  });

  on('prompt.submit', async ($, e, next) => {
    const answer = previous;
    previous = undefined;
    const result = await next(e);
    if (
      (e.origin.kind === 'composer' || e.origin.kind === 'bridge') &&
      e.isMeta !== true &&
      result.drop === undefined
    ) {
      await remember($, e.text, e.turnId === undefined && !e.command ? answer : undefined);
    }
    return result;
  });

  on('tool.judge', async ($, e, next) => {
    const started = Date.now();
    const verdict = await next(e);
    const ms = Date.now() - started;

    const id = e.tool_use_id;
    const log = (event: string, details: Record<string, unknown> = {}) =>
      record($, {
        event,
        tool_use_id: id,
        agentId: e.agentId,
        tool: e.tool,
        classifier: {
          decision: verdict.decision,
          reason: event === 'classified' ? undefined : verdict.reason,
          ms,
        },
        ...details,
      });
    const leave = (event: string, details?: Record<string, unknown>) => {
      log(event, details);
      return verdict;
    };

    const ownedBy = (Object.keys(OWNS_VERDICT) as Array<keyof typeof OWNS_VERDICT>).find(
      (field) => OWNS_VERDICT[field] && verdict[field] !== undefined,
    );
    if (ownedBy !== undefined) return leave('owned', { ownedBy, [ownedBy]: verdict[ownedBy] });
    if (verdict.decision === 'allow') return leave('classified');

    if (e.approver === 'host') return leave('owned', { ownedBy: 'approver', approver: e.approver });
    if (e.ceiling !== undefined) return leave('owned', { ownedBy: 'ceiling', ceiling: e.ceiling });
    if ('isCeilingUnread' in e && e.isCeilingUnread === true)
      return leave('owned', { ownedBy: 'isCeilingUnread', isCeilingUnread: true });
    // Only the classifier can allow a subagent handback.
    if (e.tool === 'SubagentHandback') return leave('reserved');

    // A hook allow cannot register network grants.
    const domains = (e.input as { allowed_domains?: unknown }).allowed_domains;
    if (
      ['Bash', 'PowerShell', 'Monitor'].includes(e.tool) &&
      Array.isArray(domains) &&
      domains.length > 0
    )
      return leave('network');

    const candidate = await reviewCase($, e, rejectedCalls, deniedCalls);
    if (candidate === 'skipped') return leave(candidate, { reason: 'No user messages' });
    if (typeof candidate === 'string') return leave(candidate);
    const { key, promptDigest, toolUseIds, call } = candidate;
    const reviewStarted = Date.now();
    const reviewed = await review(call, {
      complete: (request) => $.model.complete({ ...request, model, effort, maxTokens: 8192 }),
      gather: async (requests) => {
        const [home, usage] = await Promise.all([$.env.get('HOME'), $.session.usage()]);
        return gatherFacts(
          {
            run: (argv, init) => $.process.run(argv, init),
            exists: (path) => $.fs.exists(path),
            stat: (path) => $.fs.stat(path),
            list: (path) => $.fs.list(path),
            cwd: call.cwd,
            home,
            startedAt: usage.startedAt,
          },
          requests,
        );
      },
      now: () => $.clock.now(),
      sleep: (ms) => $.clock.sleep(ms),
    });
    log('reviewed', {
      messages: {
        kept: call.messages.turns.length,
        leftOut: call.messages.leftOut,
        replyTo: call.replyTo === undefined ? undefined : call.messages.replyToId,
      },
      toolUseIds,
      model,
      effort,
      ms: Date.now() - reviewStarted,
      ...reviewed,
    });
    if (reviewed.verdict !== 'allow') {
      deniedCalls.add(promptDigest);
      return verdict;
    }
    // A plugin's $.agent.call leaves no result in the conversation.
    if (next.origin.plugin === 'engine') allowedCalls.set(id, { key, agentId: e.agentId });
    return { decision: 'allow', reason: `preallow: ${reviewed.reason}` };
  });

  // Keep the displayed questions because selected labels can contain commas.
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const result = await next(e);
    if (result.result === undefined || result.isError === true) return result;
    const { answers, annotations, response, questions, afkTimeoutMs } = result.result;
    if (afkTimeoutMs === undefined)
      await remember(
        $,
        `${ANSWER_PREFIX}${JSON.stringify({ answers, annotations, response, questions })}`,
      );
    return result;
  });

  // A global tool.call hook disables background web calls and live output.
  on(
    'session.append',
    { door: 'tool-result', message: { content: { is_error: true } } },
    ($, e, next) => {
      for (const block of e.message.content) {
        const id = block.tool_use_id;
        if (block.type !== 'tool_result' || block.is_error !== true || typeof id !== 'string')
          continue;
        const call = allowedCalls.get(id);
        if (
          call === undefined ||
          typeof block.content !== 'string' ||
          !block.content.startsWith(ENGINE_REJECTION)
        )
          continue;
        rejectedCalls.add(call.key);
        record($, { event: 'rejected', tool_use_id: id, reason: block.content.slice(0, 300) });
      }
      return next(e);
    },
  );
};
