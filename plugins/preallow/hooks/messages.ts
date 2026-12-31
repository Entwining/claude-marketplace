import type { EngineInterface } from 'claude-code';

export type UserMessages = {
  turns: readonly string[];
  leftOut: number;
  // Keep the assistant's words out of the user's history.
  replyToId?: string;
};

export const NO_MESSAGES: UserMessages = { turns: [], leftOut: 0 };

export const ANSWER_PREFIX = "Answer to the agent's question: ";

const TURN_CHARS = 16_000;
const TURNS_CHARS = 64_000;

export function keptMessages({ turns, leftOut }: UserMessages): readonly string[] {
  if (leftOut === 0) return turns;
  const [first, ...rest] = turns;
  return [first!, `[${leftOut} messages left out]`, ...rest];
}

export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.75);
  const tail = max - head;
  return `${text.slice(0, head)}\n[… ${text.length - max} characters left out …]\n${text.slice(-tail)}`;
}

// The store counts characters after JSON escaping.
const size = (turn: string) => JSON.stringify(turn).length;

export function clipJson(text: string, max: number): string {
  let chars = max;
  for (;;) {
    const clipped = clip(text, chars);
    const length = size(clipped);
    if (length <= max) return clipped;
    chars = Math.floor((chars * max) / length);
  }
}

export function addTurn(conversation: UserMessages, text: string): UserMessages {
  const turns = [...conversation.turns, clipJson(text, TURN_CHARS)];
  let room = TURNS_CHARS - size(turns[0]!);
  let omitted = turns.length - 1;
  while (omitted > 0) {
    room -= size(turns[omitted]!) + 1; // Include the separating comma.
    if (room < 0) break;
    omitted--;
  }
  turns.splice(1, omitted);
  return { turns, leftOut: conversation.leftOut + omitted };
}

// A resume keeps the session ID. /clear changes it without restarting the plugin.
const TURNS_KEY = 'turns:';
const KEPT_CONVERSATIONS = 50;

// Updating a store key preserves its original insertion order.
type KeptMessages = UserMessages & { at: number };

export async function userMessages($: EngineInterface, session?: string): Promise<UserMessages> {
  const key = `${TURNS_KEY}${session ?? (await $.session.id())}`;
  return ((await $.store.get(key)) as KeptMessages | undefined) ?? NO_MESSAGES;
}

async function pruneConversations($: EngineInterface, current: string) {
  const keys = (await $.store.keys()).filter((k) => k.startsWith(TURNS_KEY) && k !== current);
  if (keys.length < KEPT_CONVERSATIONS) return;

  const at = new Map<string, number>();
  for (const key of keys) at.set(key, ((await $.store.get(key)) as KeptMessages).at);
  keys.sort((a, b) => at.get(a)! - at.get(b)!);
  const excess = keys.length + 1 - KEPT_CONVERSATIONS;
  for (const old of keys.slice(0, excess)) await $.store.delete(old);
}

let storeTail: Promise<void> = Promise.resolve();

// Serialize read-modify-write so concurrent submissions can't lose a restriction.
export function remember(
  $: EngineInterface,
  text: string,
  previous?: { session: string; uuid: string },
): Promise<void> {
  storeTail = storeTail
    .catch(() => {})
    .then(async () => {
      const session = await $.session.id();
      const key = `${TURNS_KEY}${session}`;
      const kept: KeptMessages = {
        ...addTurn(await userMessages($, session), text),
        at: Date.now(),
      };
      if (previous?.session === session && kept.turns.at(-1) === text)
        kept.replyToId = previous.uuid;

      await $.store.set(key, kept);
      await pruneConversations($, key);
    });
  return storeTail;
}
