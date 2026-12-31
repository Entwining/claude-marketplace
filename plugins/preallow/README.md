# preallow

When Claude Code's auto-mode classifier blocks a tool call or gives no verdict, preallow can give it a second look. A reviewer uses your session's model client to decide whether your instructions already authorize the call. If they do, preallow can let it run without interrupting you.

The [review policy](hooks/policy.ts) lets the agent choose reversible steps within your task, including changes to local permissions. Asking for a diagnosis authorizes a report. Asking for a fix authorizes implementation. Sending a message, reading someone else's private data or deleting the only copy of your work requires explicit approval.

The agent can push task branches and open pull or merge requests in any repository your task uses. The reviewer requires explicit approval to merge or push directly to the default branch. **preallow can't stop a call the classifier allows**, even a push to the default branch.

## Before installing

The reviewer can miss a restriction or misunderstand an action. **Tool output reaches Claude Code unchanged**, including unexpected secrets. Use sandbox and permission rules to restrict access to sensitive data. Keep [local logs](docs/usage.md#reading-the-log) private.

Requires Claude Code 2.1.326 or later.

```sh
claude plugin install preallow --marketplace Entwining/claude-marketplace
```

Start a new session. See [settings, updates and troubleshooting](docs/usage.md) to change the model or investigate a decision. Disabling preallow restores native approval.

[MIT License](LICENSE)
