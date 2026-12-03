# Agent Colonel Hub

Keep this directory under version control and use a pull request to review changes. Begin with the synthetic roster, project, and task. Replace those examples with data cleared for the Hub audience. Use unique task IDs such as `T-20990101-demo-0001`. Include the ID in related Git branches, PR titles, or commit headlines.

Run `colonel validate .` locally. Configure the repository variable `AGENT_COLONEL_PACKAGE` with an installable Agent Colonel package spec pinned to a release or a trusted immutable tarball. Make **Validate Hub** / **validate** a required check on the target branch.

For a public Hub, choose GitHub Actions as the Pages source to enable the supplied snapshot workflow. The workflow deploys the public `snapshot.json` when it succeeds. Use the loopback API locally for private projects.
