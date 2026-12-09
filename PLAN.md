# Elfvision portability plan

## Objective

Deliver a CLI, a TUI and a local API for desktop integrations. The first release
targets Linux in local terminals, TTYs and SSH. The terminal components work
independently of the desktop environment and window manager. Other operating
systems will need their own adapters, native packaging and validation.

Later deliveries will add desktop presentation through GNOME extensions,
Plasma widgets and modules for other panels. The scope of this plan ends at the
public contract and one reference client.

## 1. Extract the monitor and migrate the profile

- Extract provider setup, scheduling, cache, alerts and resume handling from
  [extension.js](extension.js). Reuse the GJS monitor and Linux provider flows.
  Isolate filesystem, configuration, locks, credentials, IPC, browser launch
  and lifecycle behavior behind adapters.
- Store configuration in the XDG directories with revision tracking and atomic
  writes. Require confirmation that the legacy extension is disabled in every
  session and hold exclusive ownership during import. Publish the migration
  marker with the configuration before enabling Live.
  Preserve IDs, order, pause status, consent records, credential references and
  separation between Demo and Live. Import can be retried after interruption
  and keeps a metadata backup. To roll back, stop the monitor before enabling
  the extension and use the current credential or reconnect. The operator
  confirms that the extension is disabled because legacy releases do not use
  the new lock.
- Give each profile a persistent ID. Use a separate kernel lock per UID and
  profile in a private persistent directory chosen when the profile is
  created. Use `flock` independently of D-Bus coordination and keep the same
  lock file for the lifetime of the profile, including across logouts.
  Sessions opening the same profile use the same lock even with different XDG
  environments. The monitor and account operations acquire the lock before
  writing configuration, cache or credentials. Retain the transaction lock and
  generation checks, with file-based coordination for sessions without a bus.

## 2. Deliver the CLI and TUI

- Provide `elfvision status` to read the latest state offline, `elfvision refresh`
  to refresh it and `elfvision tui` to open the interactive interface.
  Support Demo, `--json` output and distinct exit codes for a busy profile and
  an unavailable credential.
- Show quotas, costs, reset times, alerts and cache age in the TUI. Allow users
  to connect, reconnect, pause and manage accounts and vaults. Open the browser
  for OAuth when available and retain manual sign-in where the provider supports
  it. Offer the manual flow over SSH where supported and direct users to sign
  in from a local session when the provider requires a local callback.
- Verify that stdin and stdout are terminals before the TUI acquires the lock.
  With pipes or redirections, suggest `status` or `refresh` and exit with code 2.
  With `--json`, write one document to stdout and diagnostics to stderr. Omit
  prompts and ANSI escape sequences. The TUI supports keyboard navigation and
  textual status indicators. It adapts to terminal resizing and restores the
  cursor, echo and screen on exit, including on cancellation, error or loss of
  the SSH session.
- Run the monitor in the foreground of a standalone TUI and stop it on exit.
  A one-shot refresh can start a temporary monitor. Forward the refresh to an
  accessible owner of the same profile and mode. Return a busy-profile error
  if the lock belongs to an inaccessible owner. With a temporary monitor,
  `refresh` waits for collection and returns the result. When forwarding, it
  returns a receipt. `status` shows the result once it is published.
- Start the service only on explicit user request. Clients disable D-Bus
  auto-activation. To edit accounts, the user stops the service and the CLI or
  TUI acquires ownership before making changes. Return a busy-profile error
  before changing any data if another process acquires ownership in between.
  On shutdown, block new requests, drain credential rotations and write the
  cache before releasing the lock. If the drain deadline expires, exit and
  treat pending operations as interrupted. The kernel releases the lock on
  exit and the next owner checks those operations before enabling Live.

## 3. Manage credentials across vaults

- Implement a `CredentialStore` contract for reading, writing, conditional
  replacement and removal. The per-connector reference records the backend,
  collection and item identity as supported by the backend. Connectors can
  use different vaults when their adapters are available. Preserve existing
  [storage addresses](lib/services/secrets.js) and generation checks during
  credential rotation and disconnection.
- Use Secret Service for GNOME Keyring, oo7-daemon and KDE installations
  exposing `org.freedesktop.secrets`. The system selects the server on the bus.
  Enumerate items without unlocking the vault and distinguish missing items,
  unique matches and duplicates. Bind operations to the service's unique bus
  owner. If it changes before publication, invalidate session identifiers,
  interrupt the operation and revalidate the binding. If a binding becomes
  ambiguous, suspend reads and writes for that connector until the user
  confirms the binding or reconnects. Use KWallet's own API only if the Linux
  test matrix demonstrates a need. [Secret Service](https://specifications.freedesktop.org/secret-service/latest-single/) ·
  [oo7](https://github.com/linux-credentials/oo7) ·
  [KWallet](https://github.com/KDE/kwallet/blob/master/README.md)
- Distinguish locked and unavailable vaults from missing credentials. Polling
  avoids prompts. Demo and cached data remain available over SSH or in a TTY
  without a session bus. Live requires a configured and accessible vault.
  After a failure, allow cached reads and report the status or the need to
  reconnect.
- Change vaults only on explicit request and under exclusive ownership. Write
  only the operation ID, source, destination and generation to a durable
  journal before copying. Copy in memory through the API to an item identified
  by the operation, read it back for verification and switch the reference
  atomically. After interruption, resume only a copy verified to belong to the
  same operation. Refuse to overwrite another item. The published reference
  identifies the active vault. Source removal requires a separate action.
- Persist rotation intent before contacting the provider. Write the expected
  generation and token together in a single vault operation. Before enabling
  Live, reconcile the journal with the stored generation. A confirmed rejection
  follows the provider's policy. An uncertain remote outcome without a
  confirmed write requires reconnection.
- Accept keys through a hidden prompt or explicit stdin. Keep secrets out of
  arguments, logs, cache, backups, JSON and IPC. If a vault is unavailable,
  avoid writing to a file or automatically searching another vault. Borrowed
  credentials keep their reference to the source.

## 4. Publish the contract for desktop integrations

- Define the contract before implementing clients, with an equivalent JSON
  schema, D-Bus introspection XML and examples. Use `schemaVersion: 1` in JSON,
  the `io.github.dandgabr.Elfvision1` interface, the service name
  `io.github.dandgabr.Elfvision1.p<id>` with a hexadecimal profile ID and the
  path `/io/github/dandgabr/Elfvision1`. Changes within a version are additive.
  Clients accept optional fields and unknown states.
- Expose `GetCapabilities`, `GetSnapshot`, `Refresh` and `Changed(revision)`.
  Include the profile and mode (Demo or Live) in the snapshot and verify both
  before forwarding commands. `status --json` reads only the cache. Passive
  service discovery leaves the service stopped.
  [D-Bus specification](https://dbus.freedesktop.org/doc/dbus-specification.html)
- Publish only opaque identifiers, states, metrics and timestamps.
  Distinguish service availability, in-progress refresh, individual connector
  state and data freshness. Use RFC 3339 UTC timestamps, percentages from 0 to
  100 and decimal monetary values with currency codes. Represent unavailable
  values as `null`. D-Bus carries the same JSON representation as the CLI in a
  bounded string. Distinguish an empty cache from partial failures. The CLI
  uses stable exit codes 0 to 5 for success, failure, invalid usage, busy
  profile, unavailable credential and rate-limited request, respectively.
- Have `Refresh` immediately report acceptance, coalescing or rate limiting.
  The CLI, TUI, IPC and scheduler share per-profile deduplication and provider
  limits. Keep at most one active manual refresh per profile. Coalesce
  concurrent requests and enforce the scheduler's minimum polling interval.
  Preserve jitter, backoff, `Retry-After` and per-connector polling cadence
  when manual requests coincide with resume or scheduled refreshes.
- Apply global per-profile IPC limits to reads and refreshes and keep one
  pending read per reference client. Derive record and byte limits from the
  existing connector and cache limits. Apply limits before encoding. Report
  limit breaches explicitly and keep JSON and D-Bus behavior equivalent.
- Restrict methods and signals to the dedicated bus for the user's UID.
  Sessions with a bus shared across UIDs can use local commands.
  Account setup, OAuth and vault operations belong to the CLI and TUI.
- Publish the snapshot atomically before emitting the revision signal. The
  revision increases throughout each period of uninterrupted ownership of
  the service name. Ship `elfvision watch` as the reference client in the CLI
  package. It confirms the subscription before the initial read, filters by
  the unique bus owner and keeps the highest revision received while it waits
  for a reply. It requests a new read if the reply's revision is behind. On
  an owner change, discard old replies and restart synchronization. On bus
  reconnection, restore subscriptions. The command reports an absent service,
  empty cache or incompatible version while leaving the service stopped.

## Implementation order

1. Extract a GJS Demo slice that reads the cache and performs a one-shot
   refresh with a verifiable result and write. Publish the snapshot schema.
2. Enable Live with exact item selection in Secret Service, per-profile
   ownership, migration and rotation recovery. Add account operations to the TUI.
3. Publish the optional D-Bus transport and validate the reference client.

### Linux package dependencies

| Mode | Dependencies |
|---|---|
| Status, Demo and TUI | GJS, Gio and GLib introspection, an interactive terminal for the TUI and util-linux `flock` for operations that acquire the profile. Load Live adapters on demand. |
| Live | The preceding dependencies, libsoup with Soup 3 introspection and libsecret with Secret introspection. The user provides an accessible Secret Service. The browser is optional when the provider supports a manual flow. |
| Optional integration | A user D-Bus session and an explicitly started service. Accept only the user's Unix bus socket in a private directory owned by the effective UID. When the path or ownership cannot be verified, keep local commands available and report that IPC is unavailable. |

Schema compilation and translations remain build-time dependencies. Node.js
is a development tool. The CLI and TUI run without GNOME Shell, GTK or Qt.

### OAuth and accounts over SSH

Use the [provider registry](lib/core/providerRegistry.js) and its shared manual
flow. The CLI or TUI displays the authorization link over SSH only in an
interactive session. The user opens it in a browser and returns to the
terminal to supply the response with echo disabled. Keep the registered
callback URI and allow the user to open the link themselves.

| Provider | SSH sign-in |
|---|---|
| Codex | Paste the final callback URL with its original parameters. |
| Claude | Paste the provider's displayed code or the final callback URL, depending on the authorization response. |
| Antigravity | Paste the final callback URL with its original parameters. |
| API key providers | Enter the key at the hidden prompt or through explicit stdin with the vault available in the session. |

Validate the flow with synthetic OAuth fixtures for each provider. The initial
support documentation describes the inputs the client accepts. If a provider
does not return a code or URL usable over SSH, direct the user to a session with
a browser and access to the same profile and vault. Apply the existing
180-second timeout and invalidate cancelled or expired attempts.

### Operational limits for the first release

- **Shutdown.** Allow up to 60 seconds for draining after blocking new
  requests. On timeout, exit while holding the lock and leave the durable
  recovery journal for the next owner.
- **IPC.** Use global per-profile limits of 20 reads per second with burst
  capacity of 20, and one `Refresh` per second with burst capacity of one.
  Immediately reject requests beyond the limit. Accepted requests can join
  the current refresh without queuing another one. Keep a minimum interval of
  five seconds per connector and honor longer intervals set by the provider or
  scheduler.
- **Snapshot.** Accept up to 32 connectors, 16 metrics per connector and
  256 KiB of serialized content. Measure JSON in UTF-8 and the D-Bus body
  with the service's encoding. Publish only snapshots that fit both
  transports. If limits are exceeded, return a stable size error and keep
  the last valid snapshot. The limits follow the
  [existing cache limits](lib/core/cache.js).
- **Benchmark.** For each scenario, discard 60 seconds of warm-up and measure
  for five minutes across five repetitions. Compare the medians across runs.
  Accept an increase of up to 20% in p95 and p99 latency, CPU and wakeups
  per minute, with absolute floors of 50 ms, 0.5 percentage points of CPU and
  five wakeups per minute for near-zero baselines. Allow proportional memory
  usage up to 20 MiB above the legacy extension's incremental cost. Check
  polling counts per connector, deduplication and scheduler progress
  independently.

## Acceptance criteria

Keep `tools/build.sh` followed by `gjs -m tests/run.js` as the regression check.
Add automated scenarios to `tools/check.sh` and set `GAQ_REQUIRE_ALL=1` in the
release environment. Record the environment, vault tested and manual coverage
for TTY, SSH and KDE.

1. **Migration and concurrency.** Test repeated and interrupted migration,
   two buses and XDG environments for the same profile, simultaneous starts
   and failure during rotation. Test logging out with another process active
   and inject failures around persisting intent, writing to the vault and
   publishing a reference. Reuse [sessionCoordination.js](tests/sessionCoordination.js)
   and [secretSessionRestart.sh](tests/secretSessionRestart.sh) for
   subprocesses, deterministic barriers and read and write counters.
   Verify rollback and confirm that a panel leaves the service stopped during
   editing. Allow at most one concurrent read and rotation per connector.
2. **Terminal and vaults.** Test TTY, SSH, sessions without D-Bus, GNOME
   Keyring, oo7-daemon and Secret Service on KDE. Cover locked and missing
   vaults, provider changes, duplicate items, occupied destinations and
   interruption before and after switching the reference. Use synthetic
   secrets and a positive control to verify arguments, output, logs, IPC,
   cache and backups. Check that a connector keeps its binding if a transfer
   fails and that unrelated vaults receive no writes. With a pseudoterminal,
   test resize, cancellation, OAuth timeout, terminal restoration and pipes.
3. **Integration and performance.** Test restart, incompatible versions,
   owner changes during reads, JSON/IPC equivalence, Demo/Live isolation,
   loss and reacquisition of a name on the same connection, size boundaries
   and overlapping bursts of reads and refresh requests. Use a simulated
   clock to verify scheduler progress during bursts, resume, backoff and
   pause. Verify offline cache reads, monitor shutdown on leaving the
   standalone TUI and constant polling frequency as clients are added.
   Measure collection and publication latency at p95 and p99, CPU, memory and
   wakeups when idle, under load and after failure. Use deterministic replay
   with the same machine, versions and sample windows. Measure an idle Shell
   baseline to estimate the extension's incremental cost.

### Commands, fixtures and expected results

Add the following scenarios to `tests/portability.sh` and run them through
`tools/check.sh`. Each uses synthetic data, temporary directories and isolated
services. The runner output identifies the scenario and failing assertion.

| Command | Fixture | Required result |
|---|---|---|
| `bash tests/portability.sh demo` | Empty and populated caches, Demo provider with counters, no DISPLAY, WAYLAND_DISPLAY or D-Bus | Status emits one JSON document and makes zero provider requests. A one-shot refresh collects, publishes a result and writes to the cache. |
| `bash tests/portability.sh ownership` | Two processes with private buses and distinct XDG environments share a profile with barriers before polling and writing | Exactly one process owns the profile. The other makes no provider requests or writes to configuration, cache or vault. Logging out of one session does not allow takeover while the other process holds the lock. |
| `bash tests/portability.sh migration` | Synthetic GNOME profile with paused connectors, consent records and a failure injected at each persistence boundary | Live starts only after marker publication. Retrying import preserves IDs and avoids duplicate connectors. Rollback preserves metadata and uses the current credential or requires reconnection. |
| `bash tests/portability.sh credentials` | Synthetic vaults with an operation log, duplicate items, occupied destination, locked vault and server change | A move retains its source until the destination is published. Interrupted operations resume only their own copy. An uncertain remote rotation is never repeated. Verify zero writes outside the bound vault, zero prompts during polling and no synthetic secret markers in public channels using a positive control. |
| `bash tests/portability.sh terminal` | Pseudoterminal, pipes, redirections and headless SSH with simulated OAuth responses per provider | Without a TTY, the TUI returns 2 and does not acquire the profile. JSON goes to stdout and diagnostics to stderr. Manual login, timeout, cancellation and resizing preserve terminal state or restore echo, cursor and screen on exit. |
| `bash tests/portability.sh ipc` | Two successive service owners, reacquisition on one connection, a delayed stale reply, a fake clock and mixed bursts | Discard stale replies, verify JSON and D-Bus equivalence, enforce limits and publish only complete snapshots. Test each exact limit and the first value over it. Scheduled collection continues during bursts. |
| `bash tests/portability.sh benchmark` | Replay with one and 32 connectors and a Demo process with zero, one and two clients | Record local collection latency, calls, CPU, PSS, main-thread context switches, CLI acknowledgement latency and readiness for new clients. Use `ELFVISION_RESOURCE_SECONDS=300 ELFVISION_RESOURCE_WARMUP=60 ELFVISION_RESOURCE_REPETITIONS=5` to expand the sample. Comparison with the legacy Shell, wakeup counts and publication latency require separate baseline measurements. |

Run the release matrix on Linux with GNOME Keyring, oo7-daemon and KDE's Secret
Service. Record the vault provider, package versions, session type and results.
Synthetic tests cover credential and OAuth flows. Compatibility with real
credentials requires validation using authorized accounts.
