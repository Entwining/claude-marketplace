import type { EngineInterface } from 'claude-code';

// $.fs rewrites the entire part for every line.
const PART_BYTES = 32 * 1024;

let tail = Promise.resolve();
let base = '';
let part = 0;

export function record($: EngineInterface, entry: Record<string, unknown>): void {
  const at = new Date().toISOString();
  tail = tail
    .then(async () => {
      const [home, session, { version }] = await Promise.all([
        $.env.get('HOME'),
        $.session.id(),
        $.session.version(),
      ]);
      // A relative path would put private logs in the user's project.
      if (home === undefined) return;
      const file = `${home}/.claude/preallow/${session}`;
      if (file !== base) {
        base = file;
        part = 0;
      }
      const line = JSON.stringify({ at, engine: version, ...entry });
      for (; ; part++) {
        const path = part === 0 ? `${base}.jsonl` : `${base}.${part}.jsonl`;
        const exists = await $.fs.exists(path);
        if (exists && (await $.fs.stat(path)).size >= PART_BYTES) continue;
        const previous = exists ? await $.fs.read(path) : '';
        return $.fs.write(path, `${previous}${line}\n`);
      }
    })
    // One failed write must not stop later ones.
    .catch(() => {});
}
