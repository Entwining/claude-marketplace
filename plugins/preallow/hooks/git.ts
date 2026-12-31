export type Run = (
  argv: readonly string[],
  init: { cwd: string; env: Record<string, string>; timeoutMs: number },
) => Promise<{ exitCode: number; stdout: string; stderr: string; isStdoutTruncated: boolean }>;

const RUN_TIMEOUT_MS = 5000;
// Disable lazy fetches, fsmonitor and optional index writes.
const GIT = [
  'git',
  '--literal-pathspecs',
  '--no-optional-locks',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'protocol.allow=never',
] as const;
// A model-supplied ref must never parse as a Git option.
const REF_NAME = /^[^-\s][^\s]*$/;

export const isRefName = (value: unknown): value is string =>
  typeof value === 'string' && REF_NAME.test(value);

// pathFacts matches Git's English diagnostic outside a repository.
export async function git(run: Run, cwd: string, args: readonly string[]) {
  return run([...GIT, ...args], { cwd, env: { LC_ALL: 'C' }, timeoutMs: RUN_TIMEOUT_MS });
}

export async function gitOk(run: Run, cwd: string, args: readonly string[]): Promise<string> {
  const { exitCode, stdout, isStdoutTruncated } = await git(run, cwd, args);
  if (exitCode !== 0) throw new Error(`git ${args[0]} exited ${exitCode}`);
  if (isStdoutTruncated) throw new Error(`git ${args[0]} wrote too much`);
  return stdout;
}
