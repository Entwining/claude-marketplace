# Using preallow

## Settings and updates

In `/config`, set `model` to a model alias or full ID and `effort` to a value it supports. Clear both fields to use `opus` at `high`. If you configured the first reviewer in an earlier version, those settings now control the only reviewer. An unsupported value can leave every call with the classifier.

For automatic updates, open the Marketplaces tab in `/plugin`, select `entwining-claude-marketplace` and choose **Enable auto-update**. Otherwise run `claude plugin update preallow@entwining-claude-marketplace`. Start a new session after updating.

If `claude plugin list` shows `preallow@entwining-mods`, use the old ID to update that copy. Removing the old marketplace can uninstall preallow and delete your saved `model` and `effort` settings.

## Why did a call run?

First check the [log](#reading-the-log). A classifier allow skips review, even for an action that the [review policy](../hooks/policy.ts) would hold. Only a reviewer allow can replace a classifier block. Background and foreground calls follow the same policy.

For Git, task work includes creating branches and force pushing over only the task's own commits. Repository ownership and visibility do not change that permission. Sharing private content with a new audience, posting a comment or sending a message is a separate effect. Earlier approval to land a change on the default branch remains valid within its scope while its conditions hold. A material change or a finding that contradicts or leaves a premise unresolved calls for fresh approval.

### What the reviewer can miss

- **Your instructions.** The plugin stores terminal and Remote Control messages and your answers to questions by session. An unattended answer grants nothing. A resume keeps this history. A fork or `/clear` starts fresh. Only the 50 most recently written conversations survive. Each keeps the first message and the newest that fit in 64,000 JSON characters. Individual messages over 16,000 are cut in the middle. `/rewind` does not retract a message from the reviewer. Withdraw a request in a new message.
- **The target.** The model receives the full proposed input, working directory, any parent brief and a bounded window of the calling agent's completed tool calls. The brief and results can be clipped. Observations can be stale or misleading. Tool output grants no permission. The reviewer can mistake a file moved into a temporary directory for disposable work if the move is outside that window.
- **Recoverability.** The reviewer can request one round of offline, read-only checks of up to four paths or Git refs. A directory sample can be incomplete. A remote-tracking ref may be stale. Equivalent patches can show that work survives under different commit IDs, even if later reverted. Comparisons skip merge commits and can miss squashes and conflict resolutions.
- **Secrets.** The reviewer decides before the command runs. Unexpected output can reach the model, including through saved results and later reads. Recent results can also reach the reviewer.

## Why was I still asked?

Settings rules, hooks and native checks can settle a call before the classifier runs. Another plugin's verdict, host approval, organization limits and classifier-only tools stay with their owners. A sandbox command requesting domain grants needs the classifier to register them.

For removals whose targets are known only at runtime, Claude Code can ask you directly and deny on timeout. To route these to the classifier, set `CLAUDE_CODE_DISABLE_DANGEROUS_RM_TIMEOUT=1` in the launching environment before starting Claude Code. A settings `env` block is too late. In `bypassPermissions` this change leaves those prompts without a time limit.

## Reading the log

Look up the transcript's `tool_use_id` in `~/.claude/preallow/<session-id>.jsonl` and numbered parts such as `<session-id>.1.jsonl`. Only calls that reach preallow's `tool.judge` hook can appear here. Check the transcript to see what actually ran.

Since 0.0.20, preallow omits tool inputs and routine classifier allow reasons. Reasons and check results can still reveal private details. Older logs can contain inputs.

- `classifier.decision` records the original answer. `classified` means it allowed the call. `owned`, `reserved` and `network` identify the exceptions above.
- On a `reviewed` line, read `verdict` and `reason`. A `review` leaves the original decision in place. Check `isAnswered`, `failure` and `retried` before assuming a policy refusal. The reviewer has 90 seconds including checks and retries, at most 45 per request. Missing or conflicting verdicts cannot authorize a call.
- `messages`, `toolUseIds`, `checks` and `facts` show which evidence was available. `ms` measures the review separately from `classifier.ms`. `usage` has one entry per model request that returned usage. A check or retry can add requests.
- `repeated` skips another review of the same declined request until your instructions change. A later `rejected` entry means the engine refused a plugin allow. The same tool and input then keep the classifier's decision (`rerun`).

For older logs, include `judged` alongside `reviewed`. When `escalation` exists, its verdict was final and its time adds to the first review's.
