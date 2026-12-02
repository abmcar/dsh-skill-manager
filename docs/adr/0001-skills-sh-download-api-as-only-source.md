# Fetch skills only from the skills.sh download API, and use its snapshot hash as the version

The exam allows skills.sh as the only online data source. skills.sh serves a skill's full snapshot (`GET /api/download/<owner>/<repo>/<skill>` → `{ files, hash }`), so the plugin installs from that endpoint and never calls GitHub or the `skills` CLI. skills.sh exposes no commit or version number (checked: the download response, the detail page and its JSON-LD carry none), so an update is detected by comparing the snapshot hash in the manifest with the one skills.sh returns now.

## Considered Options

- **Shell out to `npx skills add` / `skills update`**: rejected. The CLI reads GitHub trees and may `git clone`, which breaks the skills.sh-only rule, and it writes to `~/.agents/skills` rather than the DSH skill directory.
- **Compare GitHub tree SHAs, as the CLI does**: rejected for the same reason.

## Consequences

- Only GitHub-backed Sources (`owner/repo/slug`) are Installable. skills.sh also lists skills from other Sources (for example `mintlify.com/mintlify`, a few percent of results), but its download API and skill page return 404 for them (checked 2026-12-02). Those results are shown with installing disabled and a reason. A 404 for them is never reported as Source gone.

- We cannot show a version string or changelog, only "update available".
- Checking for updates downloads the full snapshot. That is acceptable because snapshots are small text files behind a CDN.
- skills.sh omits binary files and executable bits, so installed skills never contain them.
