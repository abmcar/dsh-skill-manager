# The DSH skill directory is always `resolveDshHome()/skills`; per-profile `dshHome` overrides are not followed

DSH 0.2.2-rc.5's filesystem skill provider (`@deepseek-ai/dsh-skill-filesystem`) scans `resolveDshHome(config.dshHome)/skills`, so a profile that sets `dshHome` on that provider moves the directory DSH scans. The plugin nevertheless always uses `resolveDshHome()/skills` (`$DSH_HOME/skills`, default `~/.dsh/skills`), which DSH's default configuration scans.

Following the override would mean reverse-engineering the composed profile configuration, and rc5 publishes the provider's config through no service. The active providers are rows inside agent-preset compositions (the top-level row is disabled), and they can be named presets, come from includes, sit inside groups, or set `dshHome`, `disabled` or `includeDefaultRoots` through `!!js` expressions that only the Loader can evaluate. We built such a walker during T1, and review kept finding cases it got wrong. Spec #1 lists provider home overrides as Out of Scope.

## Consequences

- With a provider-level `dshHome` override, the Skill Manager installs into a directory that override's provider does not scan. The README documents this limitation.
- The plugin reads no other plugin's configuration. The DSH skill directory is computed once, from `DSH_HOME`, with DSH's own `resolveDshHome`.
