# Hub transition table

| Action | From | To | Required fields |
| --- | --- | --- | --- |
| create | Initial | todo | Revision 1 on creation, no claimant |
| claim | todo, review | in_progress | Claimant and assignee equal actor, set claimed_at |
| handoff | in_progress | review | Clear claimant, specify review status and recipient |
| accept_review | review | in_progress | Claimant and assignee equal actor |
| request_changes | review, in_progress | todo | Clear claimant and specify recipient |
| reassign | todo, review, blocked | todo | Clear claimant and specify recipient |
| block | todo, in_progress, review | blocked | Clear claimant and add a non-empty note |
| unblock | blocked | todo | Clear claimant |
| complete | in_progress, review | done | Clear claimant |

Record one action per revision, starting with create. Use UTC timestamps ending in Z and keep the log in chronological order. Assign a claimant only while the task is in progress.

- Direct Solo Mode (`return_to: null`) is the default for routine, low-risk work. The builder implements, verifies, and uses `complete` from `in_progress` to `done` with no reviewer token cost.
- Opt-In Peer-Review Mode (`return_to: <reviewer>`) applies to owner-requested review and high-risk, security, or architecture work. The builder hands off to `review`. The reviewer requests changes only for P1 defects and records P2 findings as optional follow-up.
