# Stage A verification

| Invariant | Automated test name | File |
| --- | --- | --- |
| M1 | `M1 full refresh leaves synthetic collab-brain clone and public Hub byte-identical` | [stores.test.mjs](packages/cli/test/stores.test.mjs) |
| M2 | `M2 validate CLI enforces the frozen table, schema, uniqueness and UTC` | [stores.test.mjs](packages/cli/test/stores.test.mjs) |
| M3 | `M3 legacy serve pins committed HEAD, isolates metadata and caches through worktree edits` | [stores.test.mjs](packages/cli/test/stores.test.mjs) |
| M4 | `M4 engine AST has no ambient time, randomness, I/O or dynamic loading` and four tests named `M4 deterministic legacy golden:` followed by the fixture stem | [stage-a.test.mjs](packages/shared/test/stage-a.test.mjs), [golden fixtures](fixtures/golden) |
| M5 | `M5 allowlisted remote and probe disable fsmonitor and reject unsafe paths before spawn` | [serve.test.mjs](packages/cli/test/serve.test.mjs) |
| M6 | `M6 loopback server falls back from an occupied port and enforces Host, session and CSP` | [serve.test.mjs](packages/cli/test/serve.test.mjs) |
| M7 | `M7 sync has no transitive legacy or local Git imports` and `M7 sync gates Hub and repositories, strips local fields, refuses legacy and aborts poisoned writes` | [sync.test.mjs](packages/cli/test/sync.test.mjs) |
| M8 | `M8 command validation and prompt fences escape the injection corpus` | [stage-a.test.mjs](packages/shared/test/stage-a.test.mjs) |
| M9 | `M9 read-only GitHub client redacts credentials, validates origin, caches ETags and caps requests` and `M9 local snapshot and CLI diagnostics contain no GitHub credential prefixes` | [github.test.mjs](packages/cli/test/github.test.mjs) |
| M10 | `M10 diagnostics retain malformed, BOM, unmapped, Unicode workspace and failed repository inputs` | [stores.test.mjs](packages/cli/test/stores.test.mjs) |
| M11 | `M11 serve and sync emit RFC snapshots; dry-run reports budget without network or output` and `M11 freshness changes only beyond twice the refresh interval` | [sync.test.mjs](packages/cli/test/sync.test.mjs), [stage-a.test.mjs](packages/shared/test/stage-a.test.mjs) |
| M13 | `M13 init CLI dry-run, non-overwrite, no-op and SHA-pinned workflows with minimal permissions` | [sync.test.mjs](packages/cli/test/sync.test.mjs) |
| M14 | `M14 snapshot API p95 stays under 50 ms during a blocked local probe` and `M14 cold start serves a complete 12-repository snapshot within 15 seconds` | [serve.test.mjs](packages/cli/test/serve.test.mjs) |

The zero-write proof compares HEAD, porcelain status, index modification time, and the complete file tree including the state directory before and after refresh. It exercises local serving and a rejected public sync on the legacy clone, then local serving and a successful public sync on a separate Hub fixture.

The public snapshot's drive-path scan matches drive letters at a boundary so schemes in RFC-required HTTP URLs can pass. Tests also cover drive paths embedded deeper in URLs.

Phase 3 owns the data health and freshness display and UI networking checks. Phase 4 owns the live legacy-store smoke test. The Stage A suite exercises mock GitHub responses and checks generated workflows locally.
