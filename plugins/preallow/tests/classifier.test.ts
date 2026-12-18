import { describe, expect, test } from 'claude-code/testing';

import { REVIEW_SYSTEM } from '../hooks/policy.ts';
import { bash, promptOf, say, toolJudge } from './session.ts';
import { ALLOW, REVIEW, usageOf, world } from './world.ts';

describe('tool.judge', () => {
  test("a call the classifier denies is reviewed: the reviewer's allow runs it, and its review hands the denial up", async ($, on) => {
    const w = world($, on);
    await say($, 'set up the build');
    const result = await toolJudge($, 'Bash', bash('make setup'), { approver: 'person' });
    expect(result.decision).toBe('allow');
    expect(result.reason).toContain('a reversible step of the task');
    w.reply = REVIEW;
    expect(await toolJudge($, 'Bash', bash('make publish'), { tool_use_id: 't2' })).toEqual(
      w.classifier,
    );
  });

  test('a call the classifier allows is handed up without the reviewer', async ($, on) => {
    const w = world($, on, { classifier: { decision: 'allow', reason: 'synthetic allow' } });
    expect(await toolJudge($, 'Bash', bash('make'))).toEqual(w.classifier);
    expect(w.modelCalls).toHaveLength(0);
    expect((await w.logged(1))[0]).toMatchObject({ event: 'classified', tool: 'Bash' });
  });

  test('a call the classifier gave no verdict on is reviewed, and its review hands the ask up', async ($, on) => {
    const w = world($, on, { classifier: { decision: 'ask', reason: 'synthetic outage' } });
    expect((await toolJudge($, 'Bash', bash('make'))).decision).toBe('allow');
    w.reply = REVIEW;
    expect(await toolJudge($, 'Bash', bash('make test'), { tool_use_id: 't2' })).toEqual(
      w.classifier,
    );
  });

  test('the reviewer answers for every tool', async ($, on) => {
    const w = world($, on);
    expect((await toolJudge($, 'Agent', { prompt: 'do it' })).decision).toBe('allow');
    expect((await toolJudge($, 'mcp__srv__send', { to: 'x' })).decision).toBe('allow');
    expect(w.modelCalls.map((_, i) => promptOf(w, i).tool)).toEqual(['Agent', 'mcp__srv__send']);
  });

  test('a tool whose verdict the engine keeps never reaches the reviewer', async ($, on) => {
    const w = world($, on);
    w.classifier = { decision: 'deny', reason: 'synthetic reason' };
    expect(await toolJudge($, 'SubagentHandback', {})).toEqual(w.classifier);
    expect(w.modelCalls).toHaveLength(0);
    expect((await w.logged(1))[0]).toMatchObject({ event: 'reserved', tool: 'SubagentHandback' });
  });

  test(
    'a blocked background call gets one review with the defaults when settings are empty',
    { options: { model: '', effort: '' } },
    async ($, on) => {
      const w = world($, on, { reply: REVIEW });
      await toolJudge($, 'Bash', { command: 'make publish', run_in_background: true });
      expect(w.modelCalls.map(({ model, effort }) => [model, effort])).toEqual([['opus', 'high']]);
    },
  );

  test(
    'the session client receives the configured model and effort unchanged',
    { options: { model: 'some-model-id', effort: 'some-effort' } },
    async ($, on) => {
      const w = world($, on);
      await toolJudge($, 'Bash', bash('make'));
      expect(w.modelCalls[0]).toMatchObject({
        model: 'some-model-id',
        effort: 'some-effort',
        systemBlocks: [{ text: REVIEW_SYSTEM, cache: true }],
      });
      expect(w.modelCalls[0]!.timeoutMs).toBeGreaterThan(0);
    },
  );

  test('sandbox commands requesting network grants are left to the classifier', async ($, on) => {
    const w = world($, on);
    for (const tool of ['Bash', 'PowerShell', 'Monitor']) {
      const input = { command: 'curl https://example.com', allowed_domains: ['example.com'] };
      expect(await toolJudge($, tool, input, { tool_use_id: tool })).toEqual(w.classifier);
    }
    expect(w.modelCalls).toHaveLength(0);
    const lines = await w.logged(3);
    expect(lines.map((line) => [line.event, line.tool])).toEqual([
      ['network', 'Bash'],
      ['network', 'PowerShell'],
      ['network', 'Monitor'],
    ]);
  });

  test('empty network grants and search domain filters still reach the reviewer', async ($, on) => {
    const w = world($, on);
    expect((await toolJudge($, 'Bash', { command: 'make', allowed_domains: [] })).decision).toBe(
      'allow',
    );
    expect(
      (await toolJudge($, 'WebSearch', { query: 'example', allowed_domains: ['example.com'] }))
        .decision,
    ).toBe('allow');
    expect(w.modelCalls).toHaveLength(2);
  });

  test('a call the reviewer did not allow, made again unchanged, is left to the classifier until the user speaks', async ($, on) => {
    const w = world($, on, { reply: REVIEW });
    await say($, 'tidy the repository');
    const clean = bash('make clean');
    await toolJudge($, 'Bash', clean);
    w.reply = ALLOW;
    expect(await toolJudge($, 'Bash', clean, { tool_use_id: 't2' })).toEqual(w.classifier);
    await say($, 'clean it anyway');
    expect((await toolJudge($, 'Bash', clean, { tool_use_id: 't3' })).decision).toBe('allow');

    // So is one the classifier gave no verdict on.
    w.classifier = { decision: 'ask', reason: 'synthetic outage' };
    w.reply = REVIEW;
    await toolJudge($, 'Bash', bash('make lint'), { tool_use_id: 't4' });
    w.reply = ALLOW;
    expect(await toolJudge($, 'Bash', bash('make lint'), { tool_use_id: 't5' })).toEqual(
      w.classifier,
    );
    expect(w.modelCalls).toHaveLength(3);
    const lines = await w.logged(5);
    expect(lines.map((line) => [line.event, line.tool_use_id])).toEqual([
      ['reviewed', 't1'],
      ['repeated', 't2'],
      ['reviewed', 't3'],
      ['reviewed', 't4'],
      ['repeated', 't5'],
    ]);
  });

  test('a reviewer that gives no reply leaves the call to the classifier, saying why and what the call cost', async ($, on) => {
    const w = world($, on, { reply: undefined });
    expect(await toolJudge($, 'Bash', bash('make'))).toEqual(w.classifier);
    const [line] = await w.logged(1);
    expect([line!.verdict, line!.isAnswered, line!.failure, line!.usage]).toEqual([
      'review',
      false,
      'api-error invalid_request (400)',
      [usageOf(1)],
    ]);
  });

  test("an empty reply is asked again after a wait on the session's clock", async ($, on) => {
    const w = world($, on, { replies: [{ reason: 'empty-reply' }] });
    const checked = toolJudge($, 'Bash', bash('make'));
    await w.clock.settle();
    expect(w.modelCalls).toHaveLength(1);
    await w.clock.advance(2000);
    expect((await checked).decision).toBe('allow');
    const [line] = await w.logged(1);
    expect([line!.isAnswered, line!.failure, line!.retried, line!.usage]).toEqual([
      true,
      undefined,
      ['empty-reply'],
      [usageOf(1), usageOf(2)],
    ]);
  });
});
