import type { Run } from './git.ts';
import { iso, pathFacts } from './paths.ts';
import { refFacts } from './refs.ts';

export type FactRequest = { path: string } | { repo: string; ref: string };

export type Host = {
  run: Run;
  exists: (path: string) => Promise<boolean>;
  stat: (path: string) => Promise<{ kind: string; mtimeMs: number; isLink: boolean }>;
  list: (path: string) => Promise<Array<{ name: string; kind: string; mtimeMs: number }>>;
  cwd: string;
  home: string | undefined;
  startedAt: number;
};

export const MAX_REQUESTS = 4;

export async function gatherFacts(host: Host, requests: readonly FactRequest[]) {
  return {
    sessionStartedAt: iso(host.startedAt),
    answers: await Promise.all(
      requests.map((request) =>
        'path' in request
          ? pathFacts(host, request.path)
          : refFacts(host, request.repo, request.ref),
      ),
    ),
  };
}
