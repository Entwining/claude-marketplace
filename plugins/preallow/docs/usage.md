# Using preallow

## Settings and updates

In `/config`, set `model` to a model alias or full ID and `effort` to a value it supports. Clear both fields to use `opus` at `high`. An unsupported value can prevent the reviewer from answering.

For automatic updates, open the Marketplaces tab in `/plugin`, select `entwining-claude-marketplace` and choose **Enable auto-update**. Otherwise run `claude plugin update preallow@entwining-claude-marketplace`. Start a new session after updating.

If `claude plugin list` shows `preallow@entwining-mods`, use the old ID to update that copy. Removing the old marketplace can uninstall preallow and delete your saved `model` and `effort` settings.

## Why did a call run?

Find the call in the [log](#reading-the-log). If you see `classified`, the reviewer never saw the call. If you see `reviewed` with `verdict: "allow"`, the reviewer found that your instructions authorized it. The same [policy](../hooks/policy.ts) applies to foreground and background calls.

### What the reviewer can miss

- **Your instructions.** The plugin stores terminal and Remote Control messages and your answers to questions by session. An unattended answer grants nothing. A resume keeps this history. A fork or `/clear` starts fresh. Only the 50 most recently written conversations survive. Each keeps the first message and the newest that fit in 64,000 JSON characters. Individual messages over 16,000 are cut in the middle. `/rewind` does not retract a message from the reviewer. Withdraw a request in a new message.
- **What you replied to.** When you reply while the session is idle, the reviewer can see the assistant's preceding answer separately from your words. Only your latest message can carry this context. A queued reply, a slash command, a clipped reply or an answer over 12,000 JSON characters loses it. The answer must still be in the conversation. If you resume before replying, restate the action and target.
- **Delegation.** A subagent in the same session can act on your instructions. A brief or a quote from another agent cannot grant permission. If a separate session lacks your approval, the original agent can carry out the approved step.
- **The target.** The model receives the full proposed input, working directory, any parent brief and a bounded window of the calling agent's completed tool calls. The brief and results can be clipped. Observations can be stale or misleading. Tool output grants no permission. The reviewer can mistake a file moved into a temporary directory for disposable work if the move is outside that window.
- **Recoverability.** The reviewer can request one round of offline, read-only checks of up to four paths or Git refs. A directory sample can be incomplete. A remote-tracking ref may be stale. Equivalent patches can show that work survives under different commit IDs, even if later reverted. Comparisons skip merge commits and can miss squashes and conflict resolutions.

## Why was I still asked?

Settings rules, hooks and native checks can settle a call before the classifier runs. Another plugin's verdict, host approval, organization limits and classifier-only tools stay with their owners. If Claude Code can't determine whether a managed deny rule applies, preallow leaves the decision alone. A sandbox command requesting domain grants needs the classifier to register them.

For removals whose targets are known only at runtime, Claude Code can ask you directly and deny on timeout. To route these to the classifier, set `CLAUDE_CODE_DISABLE_DANGEROUS_RM_TIMEOUT=1` in the launching environment before starting Claude Code. A settings `env` block is too late. In `bypassPermissions` this change leaves those prompts without a time limit.

## Reading the log

Look up the transcript's `tool_use_id` in `~/.claude/preallow/<session-id>.jsonl` and numbered parts such as `<session-id>.1.jsonl`. Only calls that reach preallow's `tool.judge` hook can appear here. Check the transcript to see what actually ran.

`classifier.decision` records the decision preallow received. Another plugin can answer in place of the classifier. In Code Mode, approval of a script can cover an inner call (`allow`) without a classifier request. If the server handles approval and the script's approval doesn't cover the call, Claude Code can return `ask` and ignore a hook's `allow`.

| Event                          | What preallow did                                                                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `classified`                   | Returned the original `allow` without calling the reviewer.                                                                        |
| `owned`, `reserved`, `network` | Left approval to the [original decision maker](#why-was-i-still-asked).                                                            |
| `skipped`                      | Kept the decision because it had no user messages.                                                                                 |
| `reviewed`                     | Asked the reviewer. Only `verdict: "allow"` replaces the original decision.                                                        |
| `repeated`                     | Kept the decision after an earlier review of the same request. New tool results alone don't trigger another review.                |
| `rejected`, `rerun`            | Saw Claude Code reject a preallow approval in the transcript. Later calls with the same tool and input keep the original decision. |

For a `reviewed` entry, read `reason` and `isAnswered` together. A `review` keeps the original decision even when a request failed or the reply was ambiguous. Check `failure` and `retried` for errors. Each model request gets up to 45 seconds within a 90-second review budget. File and Git checks can run past that budget.

`messages`, `toolUseIds`, `checks` and `facts` show which evidence was available. When present, `messages.replyTo` identifies the assistant message in the transcript. Calls made through `$.agent.call` leave no result there.

`classifier.ms` measures the wait for the original decision, including downstream hooks. `ms` measures the review separately. `model` and `effort` are the requested settings. Each entry in `usage` records one model request. When available, `usage[].model` is the model ID Claude Code resolved for that request, even if it failed.

Since 0.0.20, preallow omits tool inputs and routine classifier allow reasons. Reasons and check results can still reveal private details. Older logs can contain inputs. Include `judged` when counting older reviews. If `escalation` exists, use its verdict and add its time to the first review's.
