import type { ModelEffort, Register, ToolJudgeResult } from 'claude-code';

import { review, reviewCase, reviewPrompt } from './review.ts';
import { gatherFacts } from './facts.ts';
import { loggedInput, record } from './log.ts';
import { ANSWER_PREFIX, remember } from './messages.ts';

// Tools whose verdict the engine keeps whatever a hook answers: it ignores a
// hook's allow of a subagent's handback, which only the classifier may allow.
const RESERVED_TOOLS = new Set(['SubagentHandback']);

// The fields of a verdict that name a decider other than the classifier:
// another plugin's hook. Every field but the decision and its reason is
// listed, so `bun run typecheck:core` fails on a field the engine adds until
// it is marked here; a field marked false is read as information and leaves
// the verdict to auto review.
const OWNS_VERDICT = {
  plugin: true,
} satisfies Record<Exclude<keyof ToolJudgeResult, 'decision' | 'reason'>, boolean>;

// How the engine reports rejecting a hook's allow of a tool only the
// classifier may allow.
const ENGINE_REJECTION = 'Only the auto-mode classifier can allow';

export const register: Register = (on, options) => {
  const model = (options.model as string) || 'opus';
  const effort = (options.effort as ModelEffort) || 'high';

  // Only attribute an engine rejection to an allow this plugin gave.
  const allowedCalls = new Map<string, string>();
  const rejectedCalls = new Set<string>();
  const deniedCalls = new Set<string>();

  // Only what the user typed authorizes: not a task notification, another
  // session's message, a channel relay, or a prompt dropped beneath.
  on('prompt.submit', async ($, e, next) => {
    const result = await next(e);
    if (
      (e.origin.kind === 'composer' || e.origin.kind === 'bridge') &&
      e.isMeta !== true &&
      result.drop === undefined
    ) {
      await remember($, e.text);
    }
    return result;
  });

  // The engine raises this only where auto mode is about to ask its
  // classifier, and auto review runs only on what the classifier did not allow.
  on('tool.judge', async ($, e, next) => {
    const started = Date.now();
    const verdict = await next(e);
    const classifier = {
      decision: verdict.decision,
      reason: verdict.reason,
      ms: Date.now() - started,
    };

    const id = e.tool_use_id;
    const log = (event: string, details: Record<string, unknown> = {}) =>
      record($, {
        event,
        tool_use_id: id,
        agentId: e.agentId,
        tool: e.tool,
        input: loggedInput(e.input),
        classifier,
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

    // A session whose asks a host answers, and a tool an organization caps,
    // keep their own approval: auto review stands in for neither.
    if (e.approver === 'host') return leave('owned', { ownedBy: 'approver', approver: e.approver });
    if (e.ceiling !== undefined) return leave('owned', { ownedBy: 'ceiling', ceiling: e.ceiling });
    if (RESERVED_TOOLS.has(e.tool)) return leave('reserved');

    // A hook allow approves the command, not its network grants.
    const domains = (e.input as { allowed_domains?: unknown }).allowed_domains;
    if (
      ['Bash', 'PowerShell', 'Monitor'].includes(e.tool) &&
      Array.isArray(domains) &&
      domains.length > 0
    )
      return leave('network');

    const key = `${e.tool} ${JSON.stringify(e.input)}`;
    if (rejectedCalls.has(key)) return leave('rerun');
    const { toolUseIds, ...call } = await reviewCase($, e.tool, e.input, e.agentId);
    // Intervening tool calls cannot grant permission. Exclude them so retrying
    // an unchanged request cannot win a different verdict. Store only a digest
    // because a prompt can run to hundreds of kilobytes.
    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(
        reviewPrompt({ ...call, toolCalls: undefined })
          .map(({ text }) => text)
          .join(''),
      ),
    );
    const promptDigest = btoa(String.fromCharCode(...new Uint8Array(hash)));
    if (deniedCalls.has(promptDigest)) return leave('repeated');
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
      messages: { kept: call.messages.turns.length, leftOut: call.messages.leftOut },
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
    allowedCalls.set(id, key);
    return { decision: 'allow', reason: `preallow: ${reviewed.reason}` };
  });

  // Keep the questions as shown. Joined labels cannot reliably be split
  // back into choices. A dialog resolved in the user's absence grants nothing.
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

  on('tool.call', async ($, e, next) => {
    const result = await next(e);
    const id = e.tool_use_id;
    const key = allowedCalls.get(id);
    if (key === undefined) return result;
    allowedCalls.delete(id);
    if (result.isError === true && result.text?.startsWith(ENGINE_REJECTION) === true) {
      rejectedCalls.add(key);
      record($, { event: 'rejected', tool_use_id: id, reason: result.text.slice(0, 300) });
    }
    return result;
  });
};
