# Agent Colonel

Agent Colonel reads Hub tasks, committed legacy task state, Git workspaces, and GitHub repository activity. Stage A provides the shared engine, CLI, templates, and synthetic test suite. The local session exposes a JSON API. The public workflow generates a static JSON snapshot.

## Setup

Use Node.js 22.13 or 24+ and Git with `git cat-file --batch -Z` support. Both CLI names point to the same entry point. The commands below run from a source checkout.

```sh
npm ci
npm run build
node dist/cli/src/main.js --help
node dist/cli/src/main.js init ./example-hub --dry-run
node dist/cli/src/main.js init ./example-hub
node dist/cli/src/main.js validate ./example-hub
```

The initializer prints new-file diffs in dry-run mode and skips existing files on subsequent runs. The generated Hub README explains how to configure the validation check and the public Pages snapshot workflow.

## Local snapshot

Save the following as `agent-colonel.local.json` beside the repository README. Paths resolve relative to the configuration file.

```json
{
  "source": {
    "kind": "hub_local",
    "path": "./example-hub",
    "hub_repo": "example-labs/hub"
  },
  "allowed_roots": ["./workspaces"],
  "workspace_map": {},
  "repos": {}
}
```

```sh
node dist/cli/src/main.js serve --config agent-colonel.local.json
```

Open the printed loopback link to exchange its launch token for a session cookie, then open `/api/snapshot` on the same origin. The server defaults to port 4783 and tries the next port if occupied. The snapshot refreshes in the background. Set `source.kind` to `legacy_collab_brain` and `source.path` to a trusted task-store checkout to read its committed HEAD. Use `source.hub_repo` to exclude the task store from merge drift by default.

Task repository precedence is explicit repository, project repository, owner workspace mapping, then an allowlisted workspace origin. A project with multiple repositories supplies the first as its default. Use `repos` to track additional repositories and to request `{"untracked":"normal"}` for an individual probe. The tracked-changes field describes tracked files. All local Git probes require a path inside an owner-configured root.

Set `GITHUB_TOKEN` in the process environment for authenticated GitHub reads. The CLI sends it only to the GitHub REST origin.

## Public snapshot

Point `--hub-dir` at the Hub checkout and `--hub-repo` at its GitHub repository. GitHub Actions supplies the latter through `GITHUB_REPOSITORY`. An optional `--config` JSON file supports `hub_path`, `hub_repo`, `expected_refresh_seconds`, and the same SLA controls as local mode (`staleInProgressHours`, `reviewSlaHours`, `staleQueuedDays`, `exclude_repos`).

```sh
node dist/cli/src/main.js sync --hub-dir ./example-hub --hub-repo example-labs/hub --dry-run
node dist/cli/src/main.js sync --hub-dir ./example-hub --hub-repo example-labs/hub --output ./snapshot.json
```

A dry run estimates the API request budget before contacting GitHub. A real export requires confirmed public Hub visibility and excludes repositories when public visibility cannot be confirmed or a GitHub fetch fails. It writes the allowlisted snapshot after the privacy scan. The synthetic Hub uses example repository names, so use dry-run mode with the generated sample.

## Verify

```sh
npm run typecheck
npm run lint
npm test
npm pack --dry-run
```

The local acceptance suite uses temporary Git stores and mocked GitHub responses. See [Stage A verification](STAGE_A.md) for the invariant-to-test mapping.
