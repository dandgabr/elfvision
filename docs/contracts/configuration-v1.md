# Configuration v1

Config1 is Elfvision's local API for editing the portable profile, managing
credentials, and starting or stopping quota collection. GNOME Preferences and
the KDE configuration pages use the same service.

## D-Bus endpoint

| Field | Value |
| --- | --- |
| Bus | Linux session bus from `DBUS_SESSION_BUS_ADDRESS` |
| Well-known name and interface | `io.github.dandgabr.Elfvision.Config1` |
| Object path | `/io/github/dandgabr/Elfvision/Config1` |

The Linux implementation requires a `unix:path=` socket address, optionally
followed by a bus GUID. The socket and its enclosing directory must belong to
the current user. The directory must deny group and other access. The service
checks each caller's user ID with the bus daemon.

Watch the well-known name, then send calls to the current unique owner with
D-Bus auto-activation disabled. Subscribe to signals from that owner. Start an
idle service explicitly with `elfvision configure-service`. Use `elfvision serve`
to start it with Live collection or `elfvision --demo serve` to start it with Demo
collection. These commands start a new Config1 owner. If a broker is already
running, start collection through its `monitor` action. When the owner changes,
discard the cached document, revision and operation IDs. Negotiate capabilities
and read the document from the new owner.

| Member | D-Bus input → output | JSON payload |
| --- | --- | --- |
| `GetCapabilities` | `()` → `(s)` | `{"schemaVersion":1,"input":true,"monitor":true}` |
| `GetConfiguration` | `()` → `(s)` | Configuration document |
| `ApplyChanges` | `(s)` → `(s)` | Configuration document after the edit |
| `BeginOperation` | `(s)` → `(s)` | Operation view |
| `GetOperation` | `(s)` → `(s)` | Operation view |
| `CancelOperation` | `(s)` → `(s)` | Operation view after the cancellation request |
| `SubmitInput` | `(sh)` → `(s)` | Operation view after accepting input |
| `ConfigurationChanged` | Signal `(s)` | `{"profile":null,"revision":1}`, with the current profile ID or null and revision |

The [D-Bus XML](configuration-v1.xml) defines the signatures. Each method reply
contains one JSON object with `schemaVersion: 1`. Check the version before
using the reply. The arguments to `ApplyChanges` and `BeginOperation` are JSON
objects encoded as strings. `GetOperation`, `CancelOperation` and
`SubmitInput` take an operation ID as a plain D-Bus string. The signal carries
only `profile` and `revision`. Treat it as an instruction to call
`GetConfiguration` again. The idle broker also observes changes written by the
direct CLI or TUI when collection is stopped.

The broker admits at most eight concurrent method calls per D-Bus connection
and 64 across connections. A saturated broker returns `limited` before
queueing another request. Delay briefly before retrying, and reload the document
before retrying an edit whose outcome is uncertain.

## Configuration document

| Field | Type and meaning |
| --- | --- |
| `profile` | Portable profile UUID, or null before creation or migration. |
| `revision` | Nonnegative JSON safe integer scoped to this service owner. Initially zero for an idle service with no profile. |
| `mode` | `"live"`, `"demo"`, or null when collection is stopped. |
| `autoStartLive` | Boolean preference for the next graphical login. Older profiles default to true. Without a profile the service reports false. Older brokers omit this field. |
| `connectors` | Ordered Live connectors with `id`, `providerId`, `label`, `paused`, `credentialMode` and `credentialState`. OpenAI API and Google AI Studio can have a `projectId`. Google AI Studio uses the numeric project number and reports `geminiSetup` as `project`, `client`, `login` or `ready`. |
| `providers` | Available providers with string `id` and `name`, `auth` (`api-key` or `oauth-pkce`), and boolean `terms` indicating whether the provider has terms that require consent. |
| `alertRules`, `terminalAlerts` | Alert rules and the boolean that controls publication of monitor alerts to terminal and desktop clients. See the `alerts` action for field types. |
| `appearance` | Portable color scheme and clock format. See the `appearance` action for choices. Desktop-specific settings such as panel geometry and custom GNOME themes use native persistence. |
| `appearanceConfigured` | Array of explicitly shared fields from `appearance`. For fields absent from this list, `appearance` contains a display default and clients can retain their local preference. Earlier brokers omit the list and supply shared values directly. |
| `demo` | Object with `connectors` (each with `id`, `providerId`, and `label`), `connected` and `order` (connector ID arrays), and `scenario`. |

A Live connector with a credential transfer also has
`transfer: {source, target, published}`. `source` and `target` are vault
collection object paths. When `published` is true, the profile already points
to the target credential and the origin still needs reconciliation. A
`credentialState` of `bound` describes a stored reference. For credential
availability observed by the collector, read the telemetry snapshot.

## Requests and edits

Every `ApplyChanges` and `BeginOperation` request requires an `action` string
and the `revision` from the document on which the user based the request. The
host rejects requests longer than 65,536 UTF-16 code units and unrecognized
top-level fields. Request fields are `action`, `revision`, `mode`, `connector`,
`provider`, `label`, `order`, `value`, `confirm`, `collection`, `acceptTerms`,
and `credentialMode`. Use the fields relevant to the action.

A profile update or monitor mode change advances the owner-scoped revision.
An operation that waits for input or authorization can become stale before
commit. For `stale_revision`, read the current document and reconcile the
user's changes before resubmitting.

Omit `mode` for shared settings and Live edits. Set `mode: "demo"` for Demo
connector edits. `monitor` has its own mode rules.

| `ApplyChanges` action | Fields and constraints |
| --- | --- |
| `create` | Requires no existing profile. |
| `migrate` | Requires no existing profile, a readable legacy GNOME settings schema, and `confirm: true`. Imports profile metadata. Bind each existing credential separately. |
| `add` | `provider` from `providers[].id`. Optional `label` defaults to the provider name. The service assigns the connector ID. |
| `rename` | Existing `connector` ID and new `label`. |
| `reorder` | `order`, or `value.order`, is an array of distinct IDs from the selected connector list. A subset is valid. Omitted connectors follow in their existing registry order. |
| `project` | For a Live `connector`, set `value` to the `proj_…` ID for OpenAI API or the numeric Cloud project number for Google AI Studio. An empty string clears the project. Google AI Studio also accepts the project number as `value` on `add` and reuses any connector already associated with it. |
| `pause`, `resume` | Existing `connector` ID. For Live this sets or clears `paused`. For Demo this removes or adds the ID in `demo.connected`. |
| `alerts` | `value` may include boolean `terminalAlerts` and an `alertRules` object. Fields and ranges are defined below. |
| `appearance` | `value.colorScheme` is `system`, `light`, or `dark`. `value.clockFormat` is `system`, `12h`, or `24h`. |
| `demo` | `value.scenario` is `steady`, `flaky`, or `drift`. Optional `value.connectors` replaces the connector list using `id`, `providerId` and `label` per entry. Optional `value.connected` and `value.order` replace their ID lists. Each list must contain distinct IDs in the resulting connector list. Omitted ID lists are filtered against that list. |
| `monitor` | Explicit `mode` of `"live"`, `"demo"`, or null. Live requires a profile. Demo can start before one exists. |
| `auto-start-live` | `value` must be a boolean and `mode` must be omitted. Requires a profile. The current monitor mode is preserved. |

The Live and Demo lists each allow up to 32 connectors. Labels are limited to 64
UTF-16 code units and exclude control and bidirectional formatting characters.
For edits, use the opaque IDs returned in the document. When supplying a full
Demo list, each ID must be unique and match its provider ID or have the form
`<providerId>--<lowercase UUID>`.

The `alerts`, `appearance` and `demo` actions take object patches. Omitted
properties retain their current values, subject to the Demo ID filtering above.
`alertRules.connection` is a boolean and `alertRules.hysteresis` is an integer
from 1 to 20. `alertRules.thresholds` accepts partial changes to `session`,
`week`, `month`, and `credits`. Each rule has boolean `enabled` and
`warningEnabled`, integer `percent` from 1 to 100, and integer
`warningPercent` from 1 to 99. When the resulting rule enables warnings,
`warningPercent` must be below `percent`.

### Metadata edit example

With an existing profile at revision 12, send this JSON string to
`ApplyChanges` to update one appearance field. Substitute the revision from the
document the user edited. Read the returned configuration and use its revision
for the next edit.

```json
{"action":"appearance","revision":12,"value":{"clockFormat":"24h"}}
```

## Credential operations

Use `BeginOperation` for the following actions. Set `confirm: true` only after
the user confirms the requested change. Set `acceptTerms: true` only after the
user consents to the provider's terms. Unless otherwise specified, the actions
apply to Live and require an existing profile.

| `BeginOperation` action | Fields and behavior |
| --- | --- |
| `vaults` | Lists vault collection object paths. Works before profile creation. |
| `key` | Existing `connector` for an API key provider. Prompts for private `key` input. |
| `connect` | Existing `connector` for an OAuth provider with local OAuth client configuration. Requires `acceptTerms: true` if the provider requires consent and the profile has yet to record it. Starts browser authorization with optional private `oauth-code` input. |
| `oauth-client` | OAuth `provider` or a `connector` from which to resolve it. Prompts for private `oauth-client` input. Updates that provider's local OAuth client configuration. |
| `oauth-client-import` | OAuth `provider` or a `connector` from which to resolve it. Discovers the client configuration from the installed tool and updates the private configuration. If discovery finds no match, a complete saved client remains usable. Codex can use the official public source when neither a local nor saved client is available. The response contains no client values. |
| `bind` | Existing `connector` and optional vault `collection`. Looks up and binds an existing credential. Supply a collection to narrow the search when the match is ambiguous. |
| `move` | Bound `connector` and target vault `collection`. Copies the credential and publishes the target binding. Repeat a pending move with the same target, or explicitly cancel it. |
| `cancel-move` | `connector` and `confirm: true`. Cancels an unpublished transfer. |
| `remove-origin` | `connector` and `confirm: true`. Requires a published transfer and readable target. Deletes the origin and clears transfer metadata. |
| `forget-origin` | `connector` and `confirm: true`. Clears metadata for a published transfer while leaving the origin item in the vault. |
| `remove`, `remove-all` | `confirm: true`. `remove` also requires `connector`. Live removal deletes any bound Elfvision credential and the connector record. Demo removal uses `mode: "demo"` and changes only Demo configuration. |
| `recover` | `confirm: true`. Uses recognizable vault metadata to restore missing connector records. Bind recovered credentials separately. |
| `harness` | `connector` for a provider with a supported harness source and `value.credentialMode` of `harness` or `extension`. Switching to borrowed harness credentials requires `confirm: true` and `acceptTerms: true` for providers that require consent. Resolve a pending transfer first. |

Live `key` and `connect` use managed Elfvision credentials. Switch a borrowed
connector to `extension` before replacing its credential. Resolve pending
transfers before replacing credentials, binding, or removing Live connectors.

### Operation views

`BeginOperation` starts a job and returns its current view. Poll
`GetOperation(id)` until it reaches a terminal state. There is no operation
progress signal. Every view has a string `id` and one of these states.

| `state` | Other fields and client behavior |
| --- | --- |
| `pending` | Poll again. The job may be validating, exchanging an authorization code, or committing. |
| `input` | `kind` is `key` or `oauth-client`. Prompt for the input and pass it through `SubmitInput`. |
| `authorize` | `url` is the provider authorization URL. `kind: "oauth-code"`, when present, indicates that private manual input is ready. |
| `succeeded` | `result` contains `result` (the action name) and `revision` (the configuration revision). The `vaults` result also includes `collections`, an array of vault object paths. Connector-specific credential management actions and `harness` include `connector`. Read the current configuration when the UI needs the updated document. |
| `failed` | `error` carries a stable code. Refresh the document before retrying. |
| `cancelled` | Terminal state when the service cancels a job. |

An operation belongs to the unique D-Bus sender that called `BeginOperation`.
Poll, cancel and submit input through that same open connection and send to the
same service owner. Unknown IDs and IDs owned by another sender both return
`not_found`. The host allows four unfinished operations per sender and 64
retained operation views across all senders. It separately caps running jobs
at 64, including commits that keep running after the sender leaves. Terminal
results older than 60 seconds are pruned on a later `BeginOperation`.

`CancelOperation` can stop work before commit. Once commit starts, the method
returns the current view and the client must poll for the final result. The
host requests cancellation after ten minutes for jobs still before commit.
Losing the client connection cancels pre-commit jobs and discards their views.
A commit already underway can still finish.

### Private input and browser authorization

`SubmitInput` takes an operation ID and the handle `0` in a one-entry D-Bus
Unix FD list. Attach the readable end of a pipe. Write up to 8,192 bytes of
valid UTF-8 without NUL characters and close the write end to deliver EOF.
The host gives the pipe read four seconds, accepts one submission at a time,
and closes its read descriptor. A reply with `state: "pending"` acknowledges
receipt. Poll for validation and commit. A timeout or malformed pipe leaves
the prompt available if the operation is still waiting.

| Input `kind` | Pipe contents |
| --- | --- |
| `key` | Raw key, 8 to 512 printable ASCII characters excluding whitespace. |
| `oauth-client` | A client ID or a JSON object with required `clientId` and optional `clientSecret`, `redirectHost`, `redirectPort`, and `userAgent`. Use `"clientSecret": null` to clear a previous secret. Redirect hosts are `localhost` and `127.0.0.1`, and an explicit port must be an integer from 1024 to 65535. Client ID and secret are 1 to 300 printable ASCII characters excluding spaces. User agent is 1 to 200 printable ASCII characters including spaces. |
| `oauth-code` | The browser callback URL, `code#state`, or a bare authorization code. Submit it only when the same authorization operation offers this prompt. |

Open the service-provided authorization URL in the user's browser. Require
HTTPS and a host without embedded credentials. The service manages the loopback
callback, Proof Key for Code Exchange (PKCE), state validation, token exchange,
and credential storage. A loopback callback can complete the flow without
manual input. Manual input containing state must match this operation. A bare
code is exchanged using this operation's PKCE verifier. Keep the authorization
URL, callback contents, client secrets and API keys out of logs, shell
arguments, and configuration request JSON. The authorization URL is returned
only in the owning sender's operation view.

### Private API key example

With a Live API key connector, begin `key` using the connector ID and revision
from the current configuration. In this pseudocode, `call` sends a method to
the resolved owner and decodes its JSON reply. `unixFDs` supplies the ancillary
descriptor list for the call.

```text
operation = call("BeginOperation", [json({action: "key", revision, connector})])
operation = pollUntilInputOrTerminal(operation)

if operation.state == "input" and operation.kind == "key":
    secret = readMaskedInput()
    readEnd, writeEnd = anonymousPipe()
    reply = callAsync("SubmitInput", [operation.id, 0], unixFDs=[readEnd])
    writeAllAndClose(writeEnd, utf8(secret))
    close(readEnd)
    operation = await reply
    operation = pollUntilTerminal(operation)
```

Keep the same bus connection for the example. Handle a method error before
polling, and close both descriptors on failure. For OAuth client setup, use the
same pipe flow with action `oauth-client` and a masked client input. For a manual
callback, submit it to the existing `connect` operation when it offers
`kind: "oauth-code"`.

## Errors and recovery

A method-level failure returns `{"schemaVersion":1,"error":"<code>"}`.
A failed operation includes `id`, `state: "failed"`, and `error` in its view.
Clients should use the code in either shape. Errors outside the public code
set are reported as `operation_failed`. Handle D-Bus transport errors and owner
loss separately from these JSON responses.

| Codes | Client action |
| --- | --- |
| `stale_revision`, `profile_exists`, `profile_missing`, `unknown_connector`, `unknown_provider` | Reload configuration and reconcile the selection or edited values. |
| `invalid_input`, `invalid_key`, `input_required`, `confirmation_required`, `terms_required` | Check the request and current prompt. Gather valid input, confirmation, or consent as applicable. |
| `busy`, `legacy_active`, `legacy_schema_missing` | Resolve the collection lease, stop the legacy GNOME collector, or make the legacy schema available as applicable. |
| `limited`, `cancelled`, `not_found`, `forbidden`, `unsupported` | Back off on admission limits. Finish or cancel outstanding jobs, or check operation ownership, connection, and platform support. |
| `oauth_config_missing`, `oauth_config_unsafe`, `oauth_unavailable`, `authorization_unavailable`, `port_busy`, `bad_state`, `exchange_failed`, `denied`, `timeout` | Check the provider and private client configuration or restart authorization. For a pipe read timeout, check the open operation for a prompt and send input through a new pipe. |
| `ambiguous`, `binding_changed`, `credential_missing`, `credential_unbound`, `invalid_collection`, `locked`, `occupied`, `owner_changed`, `unavailable` | Check the vault, its collection and the binding. Re-read configuration and choose the collection explicitly when binding if needed. |
| `borrowed_credential`, `harness_unavailable`, `transfer_pending`, `transfer_not_pending`, `transfer_not_published`, `destination_unavailable` | Use the connector's current credential mode and transfer details to select the next action. |
| `orphaned-delete`, `orphaned-write`, `stale`, `operation_failed` | Re-read the current configuration and inspect credential state before retrying. |

An error can follow a durable change. For example, `remove-all` can remove
some connectors before a later vault action fails. After an error during a
mutation, or when the client cannot determine whether the call completed,
reload the document and check the relevant binding, transfer, or monitor mode
before retrying. Re-entering a key or signing in can recover an item that the
current vault confirms is absent, using the collection recorded in the existing binding.
If the binding changed or the address is
already occupied, resolve it through the vault and binding controls first.

## Collection and snapshot compatibility

One Config1 owner controls collection for the local portable profile. Both
graphical clients see the same mode. Live and Demo share a single collection
lease and cannot collect simultaneously through this service. A mode switch
stops the previous publisher. Stopping collection leaves Config1 available
for profile and credential management.

Telemetry remains on the [Elfvision1 interface](elfvision1.xml) with the
existing [Snapshot v1 schema](snapshot-v1.schema.json). Resolve the Live
publisher at `io.github.dandgabr.Elfvision1.p<profile UUID without hyphens>`
and the Demo publisher at `io.github.dandgabr.Elfvision1.p00000000000000000000000000000000`.
Both export `/io/github/dandgabr/Elfvision1`. The Demo telemetry profile is
`default`. The snapshot publication has its own revision, independent of
Config1.

A platform adapter must preserve revision checks, same-user identity,
operation ownership, private input, server-side browser authorization and
credential handling. Reuse the configuration domain service with the
platform's transport, credential store and monitor integration.
