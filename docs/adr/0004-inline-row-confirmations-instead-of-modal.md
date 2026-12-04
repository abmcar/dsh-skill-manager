# Confirm overwrites and deletions inline, in the affected row, instead of in a DSH `Modal`

Status: superseded by ADR-0005 (confirmations are DSH `Modal` dialogs since #25).

Spec #1 says the client "shows a confirmation dialog (DSH `Modal`) before reinstall, Conflict overwrite, update, update all and uninstall". The plugin instead shows its own `ConfirmPanel` (`src/client/ConfirmPanel.tsx`) in place of the row's action. It names the action, the folder and any local edits, puts focus on Cancel, cancels on Escape, and exposes itself as a labelled `role="alertdialog"`. The safety rule the spec cares about is unchanged: the Host never overwrites or deletes without the explicit intent the client sends after the user confirms.

## Why

- **Rows stay usable while others run.** The spec also requires that "every operation … shows an in-place pending state on the affected row or button, and the row stays usable while others run". A modal blocks the whole page, so one pending confirmation would stop the user from starting or watching other installs.
- **Confirmations survive the virtual list.** Search results are virtualized, so rows unmount when they scroll out of view. Confirmation state lives in a shared store keyed by Skill ID (`createInstallStore`). An inline panel comes back with its row, whereas a modal would need its own lifetime separate from the row that opened it.
- **No new dependency on an unverified API.** `@deepseek-ai/dsh-client-ui-primitives` is in DSH's shared client module table, but it is not a dev dependency of this repository. Its `Modal` props, focus handling and stacking inside the Settings panel have not been checked against the 0.2.2-rc.5 sources, as every other DSH API used here has been.

## Considered Options

- **DSH `Modal` from `@deepseek-ai/dsh-client-ui-primitives`**: matches the spec's wording and DSH's look. Rejected for now for the reasons above. Switching later only changes `ConfirmPanel`'s rendering, not its callers or the Host protocol.

## Consequences

- Reviewers comparing the UI to spec #1 should read this ADR as the record of the deviation.
- `ConfirmPanel` owns the accessibility a modal would provide: an `alertdialog` role, an accessible name, initial focus on Cancel and Escape to cancel. Tests drive it through those roles.
