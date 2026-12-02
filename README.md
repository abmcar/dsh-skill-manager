# dsh-skill-manager

## Install

```bash
dsh plugin --profile web add https://github.com/abmcar/dsh-skill-manager/releases/latest/download/dsh-skill-manager.tgz
```

You can also install straight from the repository (the built `lib/` is committed, so no build step runs):

```bash
dsh plugin --profile web add github:abmcar/dsh-skill-manager
```

Requires DSH `>=0.2.2-rc.5 <0.3.0` and Node `>=24.9.0`. Open the WebUI, then Settings → Skill Manager (技能管理).

## Features

- Search skills on [skills.sh](https://skills.sh) and install them into the DSH skill directory (`$DSH_HOME/skills`, default `~/.dsh/skills`).
- List, inspect and remove installed skills.

Screenshots: _TBD_.

## Notes

- **skills.sh only.** skills.sh is the only data source ([ADR-0001](docs/adr/0001-skills-sh-download-api-as-only-source.md)). Only GitHub-backed skills can be installed.
- **Safety.** The plugin talks to its host half through an owner-only `POST /api/skill-manager` route ([ADR-0002](docs/adr/0002-fetch-route-instead-of-rpc-channel.md)); non-owner peers are rejected by DSH. It writes only inside `$DSH_HOME/skills` and ignores per-profile home overrides ([ADR-0003](docs/adr/0003-dsh-skill-directory-ignores-provider-home-overrides.md)). Skills are third-party content: review a skill before you let an agent use it.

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
