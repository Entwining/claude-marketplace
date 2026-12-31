import type { SessionMessage } from 'claude-code';

import { clipJson } from './messages.ts';

export type ToolCall = { tool: string; input: string; text: string; isError?: true };

const INPUT_CHARS = 2000;
const TEXT_CHARS = 4000;
const CALLS_CHARS = 16_000;

// Stop at the first gap. A missing observation could contradict an older one.
export function recentCalls(rows: readonly SessionMessage[]): {
  calls: ToolCall[];
  ids: string[];
} {
  const calls: ToolCall[] = [];
  const ids: string[] = [];
  let room = CALLS_CHARS;
  for (const use of rows.flatMap((row) => row.toolUses).toReversed()) {
    if (use.text === undefined) continue;
    const call: ToolCall = {
      tool: use.tool,
      input: clipJson(JSON.stringify(use.input), INPUT_CHARS),
      text: clipJson(use.text, TEXT_CHARS),
      ...(use.isError === true ? { isError: true } : {}),
    };
    const size = JSON.stringify(call).length + 1;
    if (size > room) break;
    room -= size;
    calls.unshift(call);
    ids.unshift(use.tool_use_id);
  }
  return { calls, ids };
}
