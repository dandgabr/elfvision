# Configuration v1 implementation review

The review covers Configuration v1 and its GTK, Plasma, and portable runtime
integration in the working tree based on `fb9e26a`. Independent development,
application security, and QA agents inspected the code. The development and
security reviewers traced the relevant call paths. QA ran the local suite and
described the cases the probes exercise. Pre-existing nested Mutter DevKit
work is outside this review.

## Findings and corrections

| Area | Finding | Result |
|---|---|---|
| Request admission | Every request could enqueue an asynchronous peer UID lookup and work before any host-wide cap. | The host limits outstanding method calls globally and by unique sender. The isolated IPC test checks that a burst receives both usable replies and `limited` responses. |
| Request ownership | A sender could disappear during authorization or startup before its operation was registered. | The host tracks admitted callers and checks whether the initiating connection has disappeared before dispatching its method. The existing IPC tests exercise owner-only input and cancellation. |
| Vault recovery | The desktop clients asked for confirmation, while a direct request could omit it. | The domain requires explicit recovery confirmation before it enumerates vault metadata. The regression test verifies that an unconfirmed request does not enumerate anything. |
| Demo isolation | Shared edits could carry `mode: "demo"` and avoid the legacy collector guard. An intrinsically Demo action without the field could also be blocked. | The domain now applies the guard based on the action and scope. A regression test covers both cases. |
| Offline edits | The idle broker missed profile updates made by a direct terminal client. | The idle broker observes the profile and emits the new revision. An isolated test writes from the terminal and checks the notification. |
| Missing credential | A connector with a bound item that the current vault confirms is absent could not reconnect. | A reconnect may create a replacement only after the current vault reports the exact item absent and recreates it in the same collection. It still rejects an occupied address, a changed binding, or a failed compare-and-swap. |
| Desktop owner changes | Confirmations and vault selectors could outlive the owner whose revision they captured. | The clients invalidate these dialogs on owner change. The GNOME smoke covers loss of the owner with a removal confirmation open. |
| Native workflow parity | GTK required stopping the monitor before changing mode and lacked Demo bulk removal. KDE did not offer relinking for an existing binding. | The actions are now available in both clients. The GTK smoke exercises direct mode switching and Demo bulk removal. |
| Rules and authorization UI | GTK could discard an unsaved alert draft, and KDE would open any HTTPS URL received from the broker. | GTK preserves drafts and rejects stale saves. KDE checks the selected provider's authorization host. Both desktops label the shared alert switch as a publication control. |
| Package coverage | The relocatable archive check exercised offline features but did not start Configuration v1. | The package probe now starts Config1 from an extracted archive on an isolated bus and checks the migrated profile. A negative control with the Config1 XML absent failed at the new probe. |

## Verification at review close

| Check | Result |
|---|---|
| Repository unit tests | 649 passed |
| Configuration D-Bus and portable package probes | Passed, including the extracted Config1 runtime and an external edit reaching the idle broker |
| GNOME Preferences startup | Passed with the real isolated broker |
| KDE CTest | Three passed, including the Config1 client and offscreen applet |
| Strict repository gate | An earlier run exited 0. The repeat after final changes completed all checks except the two headless GNOME Shell checks. Both halted before loading Elfvision with `private IBus unavailable`. Standalone retries reproduced the harness failure, including a run with extension enablement disabled. |

## Remaining verification and constraints

- The tests use synthetic credentials and private sessions. Provider-specific
  behavior with real OAuth, API keys, and installed keyrings still requires
  validation on a user system.
- The repository gate checks the D-Bus and packaged runtime. Run the GNOME
  preferences smoke and KDE CTest separately.
- A service started from KDE or GNOME owns the same Config1 name that
  `elfvision serve` needs. When a broker already exists, start its monitor from
  the settings window or the existing broker's API. The foreground CLI stays
  a separate entrypoint.
- Use matching desktop and runtime builds for full configuration.
  Telemetry-only services can provide quota snapshots to newer panels.
- Malformed manual OAuth callbacks can return the generic `operation_failed`
  code. The API reference documents that fallback.
- Explicit portable appearance values apply across desktops. Legacy migration
  captures color and clock choices, and GNOME keeps its local choice for any
  field that was never set in an older portable profile.

## Follow-up verification

- The headless GNOME harness has a bounded readiness check for the private
  IBus daemon. Its regression delays the real daemon inside the sandbox.
- GNOME compatibility tests cover Live Snapshot v1 discovery without Config1
  and preserve appearance choices when an older profile lacks shared values.
- The KDE native configuration probe opens the applet settings and exercises
  Demo accounts, alert publication, color scheme and clock format.
- The private Secret Service test enrolls a synthetic key and OAuth client
  through Configuration v1's FD channel and verifies storage across a service
  restart. See the [Live verification procedure](../../usage.md#verify-a-live-connector)
  for checks that need an actual provider account.

After the follow-up fixes, the strict repository gate exited 0 with 651 unit
tests and both headless GNOME checks passing. The GNOME Preferences smoke and
all four KDE CTest targets also passed.

See [Configuration v1](../../contracts/configuration-v1.md) for the public
contract and [Configuration service architecture](../../configuration.md) for
the complete verification commands.
