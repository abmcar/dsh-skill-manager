# Confirm overwrites and deletions in a DSH `Modal`

Supersedes ADR-0004. Every confirmation (reinstall, Conflict overwrite, update, update all, uninstall) now opens as a DSH `Modal` from `@deepseek-ai/dsh-client-ui-primitives`, in the shape DSH's own Plugins page uses for "Uninstall "{name}"?": the question as the title, a short description, an outlined Cancel and a primary action, red with a warning-tone title when it destroys files. `ConfirmPanel` keeps its props, so its callers and the Host protocol did not change.

## Why

- **The page should look like DSH (#24).** Inline bordered boxes were the most visibly foreign part of the page; every built-in confirmation in DSH is a centered dialog.
- **ADR-0004's third reason no longer holds.** The primitives package is now a dev dependency pinned to 0.2.2-rc.5, and the `Modal` props, Escape handling, initial focus (`data-modal-autofocus`) and focus return were read in its sources. Typecheck runs against its real types.
- **Its first two reasons are met another way.** The dialog portals to `document.body` and its mask blocks the page, so a virtual row cannot scroll away and unmount under an open confirmation. Operations already running in other rows keep running behind it; only starting a new one waits until the user answers, which is how DSH's own dialogs behave.

## Consequences

- The control that opened a confirmation is no longer disabled while it is open: a disabled element loses focus in browsers, and the dialog could not return focus to it.
- Component tests find confirmations by `role="dialog"` and drive them through a test double of the primitives (`tests/client/support/ui-primitives.tsx`) that mirrors the real atoms' roles and focus behavior.
