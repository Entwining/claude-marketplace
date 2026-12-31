import type { Host } from './facts.ts';
import { git, gitOk, isRefName, type Run } from './git.ts';
import { absolute, iso, sample } from './paths.ts';

// git cherry skips merges and can miss patches changed by squashing or conflict resolution.
async function equivalentPatches(
  run: Run,
  dir: string,
  fullName: string,
  sha: string,
  onlyHere: ReadonlySet<string>,
): Promise<Record<string, number>> {
  const named = (
    await gitOk(run, dir, [
      'for-each-ref',
      '--format=%(refname) %(symref) %(upstream)',
      ...(fullName === '' ? [] : [fullName]),
      'refs/remotes/*/HEAD',
    ])
  )
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(' ') as [string, string, string]);
  const compared = new Set(
    named
      .map(([name, target, upstream]) => (name === fullName ? upstream : target))
      .filter((name) => name !== '' && name !== fullName),
  );
  if (compared.size === 0) return {};

  // A configured upstream can outlive the ref that git cherry needs.
  const existing = (await gitOk(run, dir, ['for-each-ref', '--format=%(refname)', ...compared]))
    .split('\n')
    .filter((name) => compared.has(name));
  const counts = await Promise.all(
    existing.map(async (name) => {
      const lines = (await gitOk(run, dir, ['cherry', name, sha])).split('\n');
      // A minus sign marks an equivalent patch.
      const equivalent = lines.filter(
        (line) => line.startsWith('- ') && onlyHere.has(line.slice(2)),
      );
      return [name, equivalent.length];
    }),
  );
  return Object.fromEntries(counts);
}

export async function refFacts(host: Host, repo: string, ref: string) {
  const dir = absolute(host, repo);
  if (!isRefName(ref)) throw new Error('not a ref name');

  const commit = await git(host.run, dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  // Only exit 1 means the ref is missing.
  if (commit.exitCode === 1) return { repo: dir, ref, exists: false };
  if (commit.exitCode !== 0) throw new Error(`git rev-parse exited ${commit.exitCode}`);

  const sha = commit.stdout.trim();
  const fullName = (await gitOk(host.run, dir, ['rev-parse', '--symbolic-full-name', ref])).trim();
  // A symbolic ref is an alias for the same copy.
  const holders = (
    await gitOk(host.run, dir, ['for-each-ref', '--contains', sha, '--format=%(refname) %(symref)'])
  )
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(' ') as [string, string]);
  const aliases = holders.filter(([, target]) => target !== '' && target === fullName);
  const containing = holders
    .filter(([name, target]) => target === '' && name !== fullName)
    .map(([name]) => name);

  const onlyHere = await gitOk(host.run, dir, [
    'rev-list',
    sha,
    '--not',
    ...[fullName, ...aliases.map(([name]) => name)]
      .filter(Boolean)
      .map((name) => `--exclude=${name}`),
    // Including HEAD would make the current branch look backed up elsewhere.
    '--glob=refs/*',
  ]);
  const unique = new Set(onlyHere.split('\n').filter(Boolean));
  const [patches, remoteRefsAsOfLastFetch] = await Promise.all([
    unique.size === 0 ? undefined : equivalentPatches(host.run, dir, fullName, sha, unique),
    fullName.startsWith('refs/remotes/') ? lastFetch(host, dir) : undefined,
  ]);
  return {
    repo: dir,
    ref,
    exists: true,
    fullName: fullName || undefined,
    commit: sha,
    commitsReachableOnlyFromThisRef: unique.size,
    ...(patches === undefined ? {} : { ofThoseWithAnEquivalentPatchIn: patches }),
    otherRefsContainingIt: sample(containing),
    ...(remoteRefsAsOfLastFetch === undefined ? {} : { remoteRefsAsOfLastFetch }),
  };
}

// Worktrees share remote refs but have separate FETCH_HEAD files.
async function lastFetch(host: Host, dir: string): Promise<string> {
  const common = (
    await gitOk(host.run, dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  ).trim();
  const linked = (await host.exists(`${common}/worktrees`))
    ? (await host.list(`${common}/worktrees`)).map(({ name }) => `${common}/worktrees/${name}`)
    : [];
  const fetched = await Promise.all(
    [common, ...linked].map(async (gitDir) => {
      const fetchHead = `${gitDir}/FETCH_HEAD`;
      return (await host.exists(fetchHead)) ? (await host.stat(fetchHead)).mtimeMs : undefined;
    }),
  );
  const times = fetched.filter((time) => time !== undefined);
  return times.length === 0 ? 'no fetch recorded' : iso(Math.max(...times));
}
