# Security and privacy

## Local Mode

The CLI binds to `127.0.0.1` and checks the Host header against the bound port. The launch URL exchanges a per-process token for an HttpOnly, SameSite=Strict session cookie and redirects to `/`. The session is required for `/api/*` and ends when the process stops. Keep the launch URL private.

The server sends a same-origin content security policy with framing and form submission disabled. It also sets `nosniff`, `no-referrer`, and `no-store`. The browser loads bundled scripts and styles and requests snapshots from the dashboard origin. Opening an external link is an explicit browser action. Links use a new tab with `noopener noreferrer`. Task content and GitHub text render as plain text.

The task store is read-only. Local Git probes use owner-allowlisted paths, disable fsmonitor, optional locks and lazy fetching, and avoid repository hooks. GitHub requests are GET or HEAD and credentials are sent only to `https://api.github.com`. Set credentials in the CLI environment. Browser storage contains the appearance preference.

## Public Mode

Public sync requires positively confirmed public Hub visibility. It excludes project repositories when public visibility cannot be confirmed or required GitHub reads fail. The public serializer uses a field allowlist and a privacy tripwire for local paths, emails, and token patterns. It aborts before writing output when the tripwire fires. Legacy stores are rejected by public sync.

Use only material cleared for public viewing in the Hub. The allowlist still includes free-text fields such as goals and handoff notes. Review those fields before adding them to a public Hub.

The generated Pages HTML includes a same-origin CSP for scripts, styles, images, and fetches. A static host that supports custom response headers can also set `frame-ancestors 'none'` and `X-Content-Type-Options: nosniff`.
