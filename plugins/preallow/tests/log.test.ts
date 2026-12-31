import { describe, expect, test } from 'claude-code/testing';

import type { Engine } from 'claude-code/testing';

import { bash, toolJudge, say } from './session.ts';
import { ENGINE_VERSION, LOG, world } from './world.ts';

const LOG_PART_1 = '/home/u/.claude/preallow/s1.1.jsonl';

describe('the log', () => {
  test('reviewed calls keep both decisions and their evidence, without copying tool input', async ($, on) => {
    const w = world(on, { classifierMs: 30 });
    await say($, 'set up the build');
    await toolJudge($, 'Bash', bash('make setup'));
    const [line] = await w.logged(1);
    expect(line).toMatchObject({
      event: 'reviewed',
      tool: 'Bash',
      verdict: 'allow',
      messages: { kept: 1, leftOut: 0 },
      engine: ENGINE_VERSION,
      classifier: w.classifier,
    });
    expect((line!.classifier as { ms: number }).ms).toBeGreaterThanOrEqual(30);
    expect(JSON.stringify(line)).not.toContain('make setup');
  });

  test('a classifier allow keeps the join keys and timing without the input or routine reason', async ($, on) => {
    const w = world(on, { classifier: { decision: 'allow', reason: 'routine' } });
    await say($, 'Build the project.');
    expect(await toolJudge($, 'Bash', bash('make'), { agentId: 'a1' })).toEqual(w.classifier);
    expect(w.modelCalls).toHaveLength(0);
    const [line] = await w.logged(1);
    expect(line).toMatchObject({
      event: 'classified',
      tool_use_id: 't1',
      tool: 'Bash',
      agentId: 'a1',
      engine: ENGINE_VERSION,
    });
    expect(line!.input).toBeUndefined();
    const { decision, reason, ms } = line!.classifier as Record<string, unknown>;
    expect([decision, reason]).toEqual(['allow', undefined]);
    expect(ms).toBeGreaterThanOrEqual(0);
  });

  const rejection =
    "Only the auto-mode classifier can allow mcp__srv__handoff: an allow of type 'hook' is not the classifier's verdict";
  const result = (tool_use_id: string, content: string, is_error: boolean) => ({
    type: 'tool_result',
    tool_use_id,
    content,
    is_error,
  });
  const append = ($: Engine, ...content: ReturnType<typeof result>[]) =>
    $.session.append({
      uuid: 'result-row',
      door: 'tool-result',
      origin: { kind: 'tool', tool: 'mcp__srv__handoff' },
      message: { type: 'user', role: 'user', content },
    });

  test('only an engine rejection of our own allow leaves a rerun to the classifier', async ($, on) => {
    const w = world(on);
    await say($, 'Hand over the task.');
    const call = (id: string) => toolJudge($, 'mcp__srv__handoff', {}, { tool_use_id: id });
    await call('t1');
    await append($, result('other', rejection, true), result('t1', rejection, true));
    expect(await call('t2')).toEqual(w.classifier);
    expect(w.modelCalls).toHaveLength(1);
    const lines = await w.logged(3);
    expect(lines.map((line) => [line.event, line.tool_use_id])).toEqual([
      ['reviewed', 't1'],
      ['rejected', 't1'],
      ['rerun', 't2'],
    ]);
    expect(lines[1]!.reason).toBe(rejection);
  });

  test('a successful call printing the rejection and an unrelated error in the same row grant no veto', async ($, on) => {
    const w = world(on);
    await say($, 'Build and test.');
    await toolJudge($, 'Bash', bash('make'));
    await toolJudge($, 'Bash', bash('test'), { tool_use_id: 't2' });
    await append($, result('t1', rejection, false), result('t2', 'permission denied', true));
    await toolJudge($, 'Bash', bash('make'), { tool_use_id: 't3' });
    expect((await w.logged(3)).map((line) => line.event)).toEqual([
      'reviewed',
      'reviewed',
      'reviewed',
    ]);
  });

  test('decisions made at once are all logged', async ($, on) => {
    const w = world(on);
    await Promise.all([
      toolJudge($, 'Bash', bash('make a')),
      toolJudge($, 'Bash', bash('make b'), { tool_use_id: 't2' }),
    ]);
    const lines = await w.logged(2);
    expect(lines.map((line) => line.tool_use_id).toSorted()).toEqual(['t1', 't2']);
  });

  test('without HOME nothing is logged', async ($, on) => {
    const w = world(on, { env: {} });
    await toolJudge($, 'Bash', bash('make'));
    // The next call gives the first asynchronous write time to finish.
    await toolJudge($, 'Bash', bash('make b'), { tool_use_id: 't2' });
    expect([...w.files.keys()]).toEqual([]);
  });

  test('a log write that fails leaves later lines to be written', async ($, on) => {
    const w = world(on, { failWrites: 1 });
    await toolJudge($, 'Bash', bash('make a'));
    await toolJudge($, 'Bash', bash('make b'), { tool_use_id: 't2' });
    const [line] = await w.logged(1);
    expect(line!.tool_use_id).toBe('t2');
  });

  test('the next line rolls a full log part over and starts fresh in another session', async ($, on) => {
    const full = `${JSON.stringify({ event: 'reviewed', input: 'x'.repeat(1000) })}\n`.repeat(32);
    const w = world(on, { files: new Map([[LOG, full]]) });
    await toolJudge($, 'Bash', bash('make'));
    expect((await w.logged(1, LOG_PART_1))[0]!.tool_use_id).toBe('t1');
    w.sessionId = 's2';
    await toolJudge($, 'Bash', bash('make'), { tool_use_id: 't2' });
    expect((await w.logged(1, '/home/u/.claude/preallow/s2.jsonl'))[0]!.tool_use_id).toBe('t2');
    expect(w.files.get(LOG)).toBe(full);
  });
});
