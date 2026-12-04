# Demo video

A 3 to 4 minute walkthrough of the Skill Manager in DSH 0.2.2-rc.5's WebUI, in the zh locale with Chinese captions. It is recorded by [`scripts/demo/record.cjs`](../scripts/demo/record.cjs): every terminal command really runs (its output is streamed into a terminal-styled page), and every WebUI step is a real click in DSH. The DSH skill directory path is blurred. The current cut is [`docs/demo/dsh-skill-manager-demo.mp4`](demo/dsh-skill-manager-demo.mp4).

## Shot script

| # | Scene | What it shows |
|---|-------|---------------|
| 1 | Terminal | `dsh plugin --profile web add github:abmcar/dsh-skill-manager` installs the plugin; the peer warnings are harmless. `dsh web` starts the WebUI. |
| 2 | Settings → 技能 (Skills) | The plugin's Settings page, drawn with DSH's own components, and the DSH skill directory (`$DSH_HOME/skills`). |
| 3 | 发现 (Discover) | Search as you type (`react`): cards with the name (linking to skills.sh), a lazily loaded description, Source and install count; virtual scrolling. Changing the keyword (`pdf`) narrows the current rows instantly. |
| 4 | Install | Install `anthropics/skills/pdf`; the row gets the 已安装 (Installed) tag. Installing `openai/skills/pdf` raises a **Conflict** (same `pdf` folder) in a DSH dialog that asks first; cancel. Install `anthropics/skills/docx`. |
| 5 | 已安装 (Installed) | Both Managed skills with Source and install time. |
| 6 | New session | Typing `/pdf` and `/docx` in a new session's composer lists both skills: DSH found them without a restart. |
| 7 | Terminal | Stage an **Update available** case for docx (below) and edit pdf's `SKILL.md` to make it **Locally modified**. |
| 8 | 已安装 (Installed) | 检查更新 (Check for updates): docx is tagged 有更新 (Update available), pdf 本地已修改 (Locally modified), and the update count appears on the Settings entry and the tab. **全部更新 (Update all)** lists docx in one confirmation and updates it; the count clears. |
| 9 | Uninstall | Uninstall pdf; the 卸载「pdf」？ dialog warns in an amber notice that its local edits will be lost. Only docx remains. |
| 10 | Terminal | `ls $DSH_HOME/skills`, `pnpm test`, `pnpm typecheck && pnpm lint`. |

## Staging "Update available"

skills.sh serves each skill's current Snapshot, so a real update only appears when the upstream repository changes. To show one on demand, rewrite the Snapshot hash that the Manifest recorded at install time:

```bash
node scripts/stage-update-available.mjs anthropics/skills/docx
```

The script reads `$DSH_HOME/skills/.skill-manager.json` (default `~/.dsh/skills`) and replaces that skill's `snapshotHash` with a different value. The skill's files are untouched, so it still reads as Not modified. The next update check (Check for updates, the 1 hour page-open refresh or the 6 hour timer) compares the hash skills.sh serves with the recorded one and reports Update available. Updating the skill writes the real hash back.

To show **Locally modified** as well, edit any file in a Managed skill's folder, for example:

```bash
echo '<!-- my local note -->' >> "$DSH_HOME/skills/pdf/SKILL.md"
```

## Recording it again

The recorder installs, updates and uninstalls skills, so it refuses to run unless `DSH_HOME` names a throwaway DSH home (never `~/.dsh`) whose skill directory is empty, with the plugin not yet installed in its `web` profile and nothing listening on port 18790:

```bash
export DSH_HOME=~/dsh-demo-home
dsh plugin --profile web remove dsh-skill-manager   # only if it was installed before
rm -rf "$DSH_HOME/skills"
node scripts/demo/record.cjs
```

The script needs Playwright with Chromium (set `PLAYWRIGHT_MODULE` to its path if `playwright` is not resolvable from the repository) and network access to GitHub and skills.sh. It writes a `.webm` to `./demo-video` (override with `DEMO_OUT`); convert it with:

```bash
ffmpeg -i demo-video/*.webm -c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart dsh-skill-manager-demo.mp4
```

Terminal output shows the WebUI launch token masked; a failing install, staging step or check stops the recording, and the DSH process is stopped however the run ends. The browser context uses the `zh-CN` locale, which DSH follows when no language is saved. The first WebUI visit in a fresh DSH home shows a preview notice and may show a sign-in prompt; the script dismisses them. No API key is needed for anything the demo shows.
