# Confirm overwrites and deletions in a DSH `Modal`

Supersedes ADR-0004. Every confirmation (reinstall, Conflict overwrite, update, update all, uninstall) now opens as a DSH `Modal` from `@deepseek-ai/dsh-client-ui-primitives`, in the shape DSH's own Plugins page uses for "Uninstall "{name}"?": the question as the title, a short description, an outlined Cancel and a primary action, red with a warning-tone title when it destroys files. `ConfirmPanel` keeps its props, so its callers and the Host protocol did not change.

## Why

- **The page should look like DSH (#24).** Inline bordered boxes were the most visibly foreign part of the page; every built-in confirmation in DSH is a centered dialog.
- **ADR-0004's third reason no longer holds.** The primitives package is now a dev dependency pinned to 0.2.2-rc.5, and the `Modal` props, Escape handling, initial focus (`data-modal-autofocus`) and focus return were read in its sources. Typecheck runs against its real types.
- **Its first two reasons are met another way.** The dialog portals to `document.body` and its mask blocks the page, and install confirmations are rendered by the page from the shared install store (keyed by Skill ID), not by the virtual row, so an open dialog stays put when its row scrolls away or moves in re-sorted results. If a search that was already running replaces the results and drops the skill, the question is withdrawn like a Cancel: nothing was overwritten, and it does not reappear later. A row that only scrolled out of view keeps its question. Operations already running in other rows keep running behind it; only starting a new one waits until the user answers, which is how DSH's own dialogs behave.

## Consequences

- One confirmation shows at a time. Rows ask the Host independently, so two answers can arrive close together; the later dialog waits in line instead of landing on top of the one the user is reading.
- When a dialog closes, focus goes to the first enabled button in the row that asked. The button that opened it may have been replaced by a busy state while the Host answered, so the row's action area stands in for it.
- The message is referenced by the dialog's buttons (`aria-describedby`), so a screen reader landing on Cancel hears what is at stake. The rc.5 `Modal` does not link its own description.
- Overwrites (reinstall, Conflict), uninstalls and updates that discard local edits use the red action.
- Component tests find confirmations by `role="dialog"` and drive them through a test double of the primitives (`tests/client/support/ui-primitives.tsx`) that mirrors the real atoms' roles and focus behavior.
