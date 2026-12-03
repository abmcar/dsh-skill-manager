# dsh-skill-manager

A DSH WebUI plugin that finds skills on [skills.sh](https://skills.sh) and manages the ones installed in the DSH skill directory.

It adds a **Skill Manager** (技能管理) section to the WebUI Settings screen.

## Requirements

- DSH `>=0.2.2-rc.5 <0.3.0`
- Node.js `>=24.9.0`

## Install

```bash
dsh plugin --profile <profile> add <path-or-git-url-of-this-repo>
```

The built output in `lib/` is committed, so installing from a checkout or a Git URL needs no build step.

## Where skills go

The plugin manages one directory, the **DSH skill directory**: `$DSH_HOME/skills`, or `~/.dsh/skills` when `DSH_HOME` is unset. The Settings page shows the resolved path.

### Known limitation: provider `dshHome` overrides are not followed

DSH's filesystem skill provider (`skill-filesystem`) accepts a per-profile `dshHome` option. If a profile sets it, DSH scans `<that dshHome>/skills` instead. The Skill Manager ignores that override and keeps using `$DSH_HOME/skills`, so skills it installs will not be loaded by that profile. Set `DSH_HOME` instead of the provider option if you need a different location. See [ADR-0003](docs/adr/0003-dsh-skill-directory-ignores-provider-home-overrides.md).

## Security

The Host half serves the page over one exact `POST /api/skill-manager` route. DSH admits only the owner to exact `/api` routes, so other peers get HTTP 403 before the route runs. See [ADR-0002](docs/adr/0002-fetch-route-instead-of-rpc-channel.md).

## Development

```bash
pnpm install
pnpm build        # lib/index.js (Host) and lib/client.js (browser)
pnpm typecheck
pnpm lint
pnpm test
pnpm check:build  # fails when the committed lib/ differs from a fresh build
```

Commit `lib/` together with any change under `src/`.

## License

MIT
