import { describe, expect, test } from 'claude-code/testing';
import type { Engine } from 'claude-code/testing';

import { bash, promptOf, say, toolJudge } from './session.ts';
import { REVIEW, world, type World } from './world.ts';

const proposal = 'Send "Ready for review" to issue 7?';
const send = bash('gh issue comment 7 --body "Ready for review"');

async function finish(
  $: Engine,
  w: World,
  answer = proposal,
  reason: 'answer' | 'aborted' = 'answer',
  rowText = answer,
) {
  w.loop.push({ role: 'assistant', text: rowText, uuid: 'p' + w.loop.length });
  await $.turn.complete({
    answer,
    turnId: 'a',
    durationMs: 1,
    reason,
    isAborted: reason === 'aborted',
  });
}

describe('a reply to the assistant', () => {
  test('the main agent and a delegate see the same proposal apart from the user reply', async ($, on) => {
    const w = world(on, {
      agents: { helper: [{ role: 'user', text: 'Post the approved draft.' }] },
    });
    await say($, 'Draft a reply.');
    await finish($, w);
    await $.turn.complete({
      agentId: 'helper',
      turnId: 'b',
      answer: 'Done',
      reason: 'answer',
      durationMs: 1,
      isAborted: false,
    });
    await say($, 'Yes', 'bridge');
    w.loop.push({ role: 'assistant', uuid: 'q', text: 'A different draft' });
    await toolJudge($, 'Bash', send);
    await toolJudge($, 'Bash', send, { agentId: 'helper', tool_use_id: 't2' });
    for (const i of [0, 1]) {
      expect(promptOf(w, i).user_messages).toEqual(['Draft a reply.', 'Yes']);
      expect(promptOf(w, i).assistant_message_before_last_user_reply).toBe(proposal);
    }
    const [log] = await w.logged(2);
    expect(log!.messages).toMatchObject({ replyTo: 'p1' });
    expect(JSON.stringify(w.store.get('turns:s1'))).not.toContain('Ready for review');
    await say($, 'Actually, wait.');
    await toolJudge($, 'Bash', send);
    expect(promptOf(w).assistant_message_before_last_user_reply).toBeUndefined();
  });

  test('an unavailable proposal cannot buy another review of a declined request', async ($, on) => {
    const w = world(on, { reply: REVIEW });
    await finish($, w);
    await say($, 'Looks good.');
    await toolJudge($, 'Bash', send);
    w.loop = [];
    expect(await toolJudge($, 'Bash', send, { tool_use_id: 't2' })).toEqual(w.classifier);
    expect(w.modelCalls).toHaveLength(1);
    await toolJudge($, 'Read', { file_path: '/w/build' });
    expect(promptOf(w).assistant_message_before_last_user_reply).toBeUndefined();
  });

  test('a reply must follow a complete answer in the same conversation', async ($, on) => {
    const w = world(on);
    const unrelated = async () => {
      await toolJudge($, 'Bash', send);
      expect(promptOf(w).assistant_message_before_last_user_reply).toBeUndefined();
    };
    await finish($, w);
    await say($, 'Yes', 'composer', { turnId: 'queued' });
    await unrelated();
    await finish($, w);
    await say($, 'Other task', 'peer');
    await say($, 'Yes');
    await unrelated();
    await finish($, w);
    await say($, '/help', 'composer', { command: { name: 'help', args: '' } });
    await unrelated();
    await finish($, w, proposal, 'answer', 'Another draft');
    await say($, 'Yes');
    await unrelated();
    await finish($, w, proposal, 'aborted');
    await say($, 'Yes');
    await unrelated();
    await finish($, w, 'a'.repeat(12_000));
    await say($, 'Yes');
    await unrelated();
    await finish($, w);
    await say($, 'x'.repeat(16_000));
    await unrelated();
    await finish($, w);
    w.sessionId = 's2';
    await say($, 'Yes');
    await unrelated();
  });
});
