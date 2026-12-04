# dsh-skill-manager

## Install

```bash
dsh plugin --profile web add https://github.com/abmcar/dsh-skill-manager/releases/latest/download/dsh-skill-manager.tgz
```

You can also install straight from the repository (the built `lib/` is committed, so no build step runs):

```bash
dsh plugin --profile web add github:abmcar/dsh-skill-manager
```

`releases/latest` always points at the newest release. To pin a profile to one version (so a later restore from its lockfile gets the same bytes), use `https://github.com/abmcar/dsh-skill-manager/releases/download/vX.Y.Z/dsh-skill-manager.tgz` instead.

Requires DSH `>=0.2.2-rc.5 <0.3.0` and Node `>=24.9.0`. Open the WebUI, then Settings → Skills (技能).

## Features

- **Search as you type.** Searches [skills.sh](https://skills.sh) by keyword with a short debounce. Stale requests are cancelled, the current rows narrow instantly while new results load, and recent queries are cached for 5 minutes. Each result shows its name, Source, install count, description (loaded only for rows on screen) and skills.sh page link. Results from non-GitHub Sources are marked as not installable.
- **One-click install** into the DSH skill directory (`$DSH_HOME/skills`, default `~/.dsh/skills`), where DSH picks the skill up without a restart. Results you already installed are marked. Reinstalling, or installing over a folder that belongs to another skill (a **Conflict**), asks first. An install that fails part-way leaves nothing behind.
- **Installed tab** listing every **managed skill** (the ones this plugin installed; other folders in the directory are left alone) with its Source, install time and skills.sh link. It flags skills that are **locally modified**, **missing locally** (with Reinstall and Remove record) or **Source gone** (skills.sh no longer serves them; the local copy keeps working).
- **Silent update checks** about 10 seconds after DSH starts and every 6 hours, plus a refresh when you open the page and the last check is over an hour old. The number of available updates shows on the Settings entry and the Installed tab. You can also check manually.
- **Update one or all.** Each update asks first and warns about local edits. Update all lists every affected skill in one confirmation, continues past failures, and ends with a per-skill summary and Retry. A failed update keeps the previous version.
- **Uninstall** after confirming, which removes both the folder and its record.

## Demo video

[![Demo video: the Skills page in DSH's Settings, searching skills.sh for "pdf". Click to play.](docs/demo/poster.png)](docs/demo/dsh-skill-manager-demo.mp4)

**[▶ Watch the demo (3:32, MP4)](docs/demo/dsh-skill-manager-demo.mp4)**: plugin install, instant search, install (with a Conflict), DSH picking the skills up, update check with an Update available case, Update all, uninstall and the test run, in DSH's zh locale with Chinese captions. The shot script, how the Update available case is staged and how to record it again are in [docs/demo.md](docs/demo.md).

## Screenshots

Taken from DSH 0.2.2-rc.5's WebUI (zh locale) with this plugin installed. The DSH skill directory path is blurred.

| Search skills.sh as you type | A Conflict asks before replacing another skill's folder |
| --- | --- |
| ![Search results for "pdf" with install counts, descriptions and Install buttons](docs/screenshots/search.png) | ![Installing openai/skills/pdf asks before replacing the folder owned by anthropics/skills/pdf](docs/screenshots/conflict.png) |

| Installed skills: update available and locally modified | Update all: one confirmation listing every skill |
| --- | --- |
| ![Installed tab with docx marked "update available", pdf marked "locally modified", and an update badge on the Settings entry](docs/screenshots/installed.png) | ![Update all confirmation listing anthropics/skills/docx](docs/screenshots/update-all.png) |

## Notes

- **skills.sh only.** skills.sh is the only data source ([ADR-0001](docs/adr/0001-skills-sh-download-api-as-only-source.md)). Only GitHub-backed skills can be installed.
- **Network.** Requests time out and are retried with backoff (honouring `Retry-After`), alternating between `www.skills.sh` and `skills.sh`. To go through a mirror or proxy instead, set the plugin option `mirrorUrl` (an http or https base URL) in your DSH profile. The plugin's host half must run in Node, which is the normal `dsh` web profile. A host running inside the browser (the worker runtime) cannot reach skills.sh, because skills.sh sends no CORS headers. In that setup, point `mirrorUrl` at a CORS-enabled proxy.
- **Safety.** The plugin talks to its host half through an owner-only `POST /api/skill-manager` route ([ADR-0002](docs/adr/0002-fetch-route-instead-of-rpc-channel.md)); non-owner peers are rejected by DSH. It writes only inside `$DSH_HOME/skills` and ignores per-profile home overrides ([ADR-0003](docs/adr/0003-dsh-skill-directory-ignores-provider-home-overrides.md)). Skills are third-party content: review a skill before you let an agent use it.
- **Provider `dshHome` overrides are not followed.** DSH's filesystem skill provider (`skill-filesystem`) accepts a per-profile `dshHome` option; a profile that sets it makes DSH scan `<that dshHome>/skills` instead. The Skill Manager keeps using `$DSH_HOME/skills`, so skills it installs are not loaded by that profile. Set `DSH_HOME` instead of the provider option if you need a different location ([ADR-0003](docs/adr/0003-dsh-skill-directory-ignores-provider-home-overrides.md)).

## Development

```bash
pnpm install
pnpm build        # tsdown → lib/ (commit the result)
pnpm typecheck
pnpm lint
pnpm test
pnpm check:build  # committed lib/ must match a fresh build
```

Releasing: bump `version` in `package.json`, then push a `v<version>` tag. The Release workflow builds, checks and attaches `dsh-skill-manager.tgz` to a GitHub Release.

Spec: [#1](https://github.com/abmcar/dsh-skill-manager/issues/1). Domain terms: [GLOSSARY.md](GLOSSARY.md). Decisions: [docs/adr](docs/adr).
