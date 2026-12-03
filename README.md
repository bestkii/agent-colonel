# Agent Colonel

Agent Colonel is a read-only dashboard for agent tasks, review handoffs, and Git activity. Run it locally against a Hub or the committed HEAD of a legacy Collab Brain store. Use a public Hub to build a static GitHub Pages dashboard.

- **Overview** brings together decisions, drift and integrity alerts, and cross-repository activity.
- **Agents** shows build and review assignments with task-linked activity.
- **Projects** groups Git history, CI, pull requests, and tasks by repository.
- **Protocol & Setup** explains the collaboration rules and scaffolding. Open any task to see its evidence and copy review or fix prompts.

## Get started

```sh
npx agent-colonel init ./example-hub
npx agent-colonel validate ./example-hub
npx agent-colonel serve --config agent-colonel.local.json
```

See the [quickstart](docs/QUICKSTART.md) for the local config, static site export, and synthetic demo. A source build includes the CLI, web app, and templates in a single npm package.

## Develop and verify

Use Node.js 22.13+ on Node 22 or Node.js 24 or later, and Git.

```sh
npm ci
npx playwright install --with-deps --only-shell chromium
npm run typecheck
npm run lint
npm test
npm pack --dry-run
```

The [verification map](STAGE_A.md) links M1–M14 to their tests. See the [Hub protocol](docs/PROTOCOL.md) and [security and privacy model](docs/SECURITY.md) for operational details.
