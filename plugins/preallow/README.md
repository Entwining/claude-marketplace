# preallow

When Claude Code's auto-mode classifier blocks a tool call or gives no verdict, preallow can let the call run without asking you. It uses your session's model client. Calls the classifier already allows run unchanged.

The [review policy](hooks/policy.ts) gives the agent room to take reversible steps toward your goal. It can even allow changes to sandbox or permission settings. It asks for explicit instructions for irreversible effects, including sending messages or deleting the only copy of your work.

In any repository your task uses, the agent can push task branches and open pull or merge requests. A direct push or merge to the default branch needs your explicit approval of that change or batch. **This is a rule for the reviewer.** If the classifier allows a push, preallow cannot stop it.

## Before installing

The reviewer can miss a restriction or misjudge what an action will do. It checks for likely leaks before execution. **Tool output reaches Claude Code unchanged**, including unexpected secrets. Keep sensitive data out of reach with sandbox and permission rules. The [local log](docs/usage.md#reading-the-log) can contain sensitive inputs.

Requires Claude Code 2.1.326 or later.

```sh
claude plugin install preallow --marketplace Entwining/claude-marketplace
```

Start a new session. See [settings, updates and troubleshooting](docs/usage.md) to change the model or investigate a decision. Disabling preallow restores native approval.

[MIT License](LICENSE)
