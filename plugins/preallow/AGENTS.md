# Changing preallow

## Keep the classifier first

preallow may replace only the classifier's own `deny` or `ask` with an `allow`. A classifier allow always stands. Only an unambiguous final `allow` from the reviewer replaces the classifier's verdict; a missing, failed, timed-out or conflicting answer leaves it in place. When the engine adds verdict metadata, classify it in `OWNS_VERDICT` according to who made the decision. A host, organization or other plugin keeps its authority.

Reserve tools only when the engine ignores or rejects a hook's allow. Require a `rejected` log entry or engine documentation. A hook allow cannot register a sandbox network grant. Do not infer approval ownership from prose in `tool.check` or intercept a dialog already on screen.

For changes to which calls reach review, compare transcript `permissionDecision` records. The plugin log cannot show prompts that bypassed the classifier.

## Evaluate changes to decisions

Keep one self-contained policy in `hooks/policy.ts` for all tools. State risks as principles. Keep commands, projects and wording from individual cases out of it. Link to that policy from user documentation instead of copying it.

For policy or model changes, replay real classifier blocks outside this repository. Keep a split unused while writing. Run the old and new defaults on the same inputs more than once. Compare allow and review rates, latency and individual changes in both directions. Recheck flips before attributing them to the change. A lower prompt count can hide an unsafe allow.

Use `review` with the original evidence available at decision time. Include only completed tool calls. Return only recorded answers to the checks actually requested. If an answer is missing, exclude that pair and report the gap. Never substitute current machine state or execute a recorded call.

## Preserve evidence and authority

- Keep the origin of user messages. Rebuilding from `$.session.messages` loses it. Use the questions the person actually saw. Joined answer labels can themselves contain commas. An unattended answer grants nothing.
- Keep the newest contiguous tool history that fits. Skipping a newer observation can revive a stale one. When changing that evidence, test results that claim permission or safety. Intervening calls alone must not buy another decision on an unchanged request.
- Keep fact queries offline, read-only and bounded. Treat model-supplied paths and refs as data even when they resemble options.
- Log every exit from `tool.judge` with the classifier outcome and `tool_use_id`. Join to the transcript before adding fields. Keep tool output out of logs. Preserve failure details that distinguish an unanswered review from a policy decision.
