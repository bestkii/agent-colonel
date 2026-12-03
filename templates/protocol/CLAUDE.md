# Collaboration rules

Follow [AGENTS.md](AGENTS.md) and the frozen [transition table](TRANSITIONS.md). Read the task JSON and its revision before work. Link the task ID to Git evidence and record the exact checks performed.

- Direct Solo Mode (`return_to: null`) defaults routine, low-risk tasks to one agent implementing, verifying, and using `complete` from `in_progress` to `done`, with no reviewer token cost.
- Opt-In Peer-Review Mode (`return_to: <reviewer>`) applies to owner-requested review and high-risk, security, or architecture work. Hand off to `review`. Request changes only for P1 defects and record P2 findings as optional follow-up.
