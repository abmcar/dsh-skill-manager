# Demo video

A 3 to 4 minute walkthrough of the Skill Manager in DSH 0.2.2-rc.5's WebUI, with Chinese captions. It is recorded by [`scripts/demo/record.cjs`](../scripts/demo/record.cjs): every terminal command really runs (its output is streamed into a terminal-styled page), and every WebUI step is a real click in DSH. The DSH skill directory path is blurred.

## Shot script

| # | Scene | What it shows |
|---|-------|---------------|
| 1 | Terminal | `dsh plugin --profile web add github:abmcar/dsh-skill-manager` installs the plugin; the peer warnings are harmless. `dsh web` starts the WebUI. |
| 2 | Settings → Skill Manager | The plugin's Settings page and the DSH skill directory (`$DSH_HOME/skills`). |
| 3 | Find skills | Search as you type (`react`): rows with Source, install count, lazily loaded description and skills.sh link; virtual scrolling. Changing the keyword (`pdf`) narrows the current rows instantly. |
| 4 | Install | Install `anthropics/skills/pdf`; the row turns Installed. Installing `openai/skills/pdf` raises a **Conflict** (same `pdf` folder) and asks first; cancel. Install `anthropics/skills/docx`. |
| 5 | Installed tab | Both Managed skills with Source, install time and local state. |
| 6 | New session | Typing `/pdf` and `/docx` in a new session's composer lists both skills: DSH found them without a restart. |
| 7 | Terminal | Stage an **Update available** case for docx (below) and edit pdf's `SKILL.md` to make it **Locally modified**. |
| 8 | Installed tab | Check for updates: docx shows Update available, pdf shows Locally modified, and the update count badge appears on the Settings entry and the tab. **Update all** lists docx in one confirmation and updates it; the badge clears. |
| 9 | Uninstall | Uninstall pdf; the confirmation warns that its local edits will be lost. Only docx remains. |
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

Use a throwaway DSH home so the demo starts from an empty skill directory, with the plugin not yet installed in its `web` profile and nothing listening on port 18790:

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

The first WebUI visit in a fresh DSH home shows a sign-in prompt; the script dismisses it with Escape. No API key is needed for anything the demo shows.
