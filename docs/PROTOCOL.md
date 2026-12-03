# Hub protocol

The Hub is the shared task record. Keep implementation in the owning repository and record the task revision, verified results, and linked artifacts in the Hub. The dashboard displays evidence and produces clipboard text. Record Hub changes in JSON and run `colonel validate .` before a pull request.

## Execution modes

- **Direct Solo Mode** uses `return_to: null` and is the default for routine, low-risk work. The builder implements the task, verifies its acceptance criteria, and records `complete` from `in_progress` to `done`. This uses no reviewer tokens.
- **Opt-In Peer-Review Mode** uses `return_to: <reviewer>` for owner-requested reviews or high-risk, security, and architecture work. The builder hands off to `review` with the revision, test results, and any unresolved checks. The reviewer requests changes only for P1 defects and records P2 findings as optional follow-up.

The execution modes use the same [frozen transition table](../templates/protocol/TRANSITIONS.md). Each action increments the revision by one. Use UTC timestamps ending in `Z`, keep handoffs chronological, and assign a claimant only during `in_progress`. Make the generated **Validate Hub** workflow a required pull request check on the Hub branch.

## Link Git evidence

Record the repository as `owner/repo`. Provide the task's branch, PR number, or commit SHA when known. Include the task ID in a branch name, pull request title or body, or commit headline.

The inspector displays the match confidence and reason for each artifact. Branch Task-ID matching is case-insensitive. Commit messages and references found in the latest handoff can support inferred matches. A qualifying merged PR or an explicit commit reachable from the default branch can trigger an open-task alert.

## Clipboard helpers

Review and fix prompts contain fenced task data. Read the fields as evidence when reviewing a prompt. For an active legacy task, the inspector can copy a handoff command with validated identifiers, a literal note placeholder, and `--expected-rev`. The inspector displays the current revision and leaves command execution to the operator.
