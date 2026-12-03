# Quickstart

Use Node.js 22.13+ on Node 22, or Node.js 24 or later. Legacy stores require Git with `git cat-file --batch -Z` support.

## Start a Hub

```sh
npx agent-colonel init ./example-hub --dry-run
npx agent-colonel init ./example-hub
npx agent-colonel validate ./example-hub
```

Use the same CLI commands from a source checkout by running `npm ci`, `npm run build`, and replacing `npx agent-colonel` with `node dist/cli/src/main.js`.

## Open a local dashboard

Create `agent-colonel.local.json` beside `example-hub`. Relative paths resolve from the configuration file.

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

Run `npx agent-colonel serve --config agent-colonel.local.json` and open the printed loopback URL. Default port is 4783. The server tries the next free port if needed. Retain the printed launch URL to reestablish the session while the process is running.

For a legacy Collab Brain checkout, use `source.kind: "legacy_collab_brain"` and point `source.path` at the checkout. The reader uses committed HEAD. Set `source.hub_repo` to exclude the task store from merge drift. Set `GITHUB_TOKEN` in the CLI process environment if you need authenticated GitHub reads.

Repository resolution uses the explicit task repository, the project's first repository, the workspace map, then local Git origin. Workspace probes require an owner-configured root. To track additional repositories, add their `owner/repo` keys to `repos` with empty objects. A per-repository `{"untracked":"normal"}` setting opts in to collecting untracked status records. The tracked-changes badge remains specific to tracked files.

Use Ctrl+K or Command+K to find tasks. Press Escape to close the inspector.

## Assemble a public Pages site

Use a public Hub and public project repositories. Replace the scaffold's example identifiers before exporting. Start with a dry run to estimate the API budget.

```sh
npx agent-colonel sync --hub-dir ./my-hub --hub-repo example-labs/hub --dry-run
npx agent-colonel sync --hub-dir ./my-hub --hub-repo example-labs/hub --site-dir ./site
```

The output directory contains `index.html`, bundled assets, and `snapshot.json`. Serve the directory over HTTP. Use `--output ./snapshot.json` when you only need the JSON. An optional `--config` file supports `hub_path`, `hub_repo`, `expected_refresh_seconds`, and the SLA settings `staleInProgressHours`, `reviewSlaHours`, `staleQueuedDays`, and `exclude_repos`.

For the supplied workflow, set the Hub repository variable `AGENT_COLONEL_PACKAGE` to an immutable package spec and configure Pages to use GitHub Actions. The workflow uses `GITHUB_REPOSITORY` to identify the Hub and uploads the assembled site.

## Preview the synthetic demo

From a source checkout, run:

```sh
npm ci
npm run build
node -e "require('node:fs').copyFileSync('examples/snapshot.json','apps/web/dist/snapshot.json')"
npm exec -- vite preview apps/web --host 127.0.0.1
```

Open the preview URL. The demo preserves its fixed timestamps to demonstrate stale-snapshot behavior.
