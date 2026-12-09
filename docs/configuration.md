# Configuration service architecture

GNOME Shell, GNOME Preferences and Plasma use one portable profile and one
collection service for the Linux user session. See [Usage and settings](usage.md)
for user-facing controls and [Configuration v1](contracts/configuration-v1.md)
for the client contract.

```mermaid
flowchart LR
    GTK["GNOME Preferences"] --> Config["Configuration v1"]
    QML["Plasma settings"] --> Config
    Config --> Domain["Profile and credential operations"]
    Domain --> Profile["Portable profile"]
    Domain --> Vault["Desktop Secret Service"]
    Domain --> OAuth["Browser authorization and loopback"]
    Config --> Monitor["Live or Demo monitor"]
    Monitor --> Snapshot["Elfvision1 telemetry"]
    Snapshot --> Panels["GNOME and Plasma quota views"]
    Config --> Panels
```

## Implementation map

| Area | Source | Responsibility |
|---|---|---|
| Configuration transport and host | [configurationHost.js](../lib/services/configurationHost.js), [D-Bus introspection](contracts/configuration-v1.xml) | Session-bus identity, caller UID, request serialization, configuration notifications, operation ownership, private input and monitor lifecycle |
| Shared domain | [configuration.js](../lib/services/configuration.js), [portableProfile.js](../lib/services/portableProfile.js) | Project the public document, validate and persist revisioned changes, import legacy settings, manage Live and Demo account metadata and retain existing profile compatibility |
| Credentials and authorization | [portableAccounts.js](../lib/services/portableAccounts.js), [credentialStore.js](../lib/services/credentialStore.js), [guiOAuth.js](../lib/services/guiOAuth.js) | Secret Service binding, replacement, vault moves and deletes, provider terms, local-tool mode, browser OAuth and private OAuth client configuration |
| Collection | [portableMonitor.js](../lib/services/portableMonitor.js), [liveRuntime.js](../lib/services/liveRuntime.js), [controller.js](../lib/services/controller.js), [demoRuntime.js](../lib/services/demoRuntime.js) | Own polling and cache writes, drain affected providers before a mutation, reload them afterward, preserve unrelated collection and provide synthetic Demo |
| Telemetry | [portableBus.js](../lib/services/portableBus.js), [Elfvision1 contract](contracts/elfvision1.xml), [snapshot schema](contracts/snapshot-v1.schema.json) | Publish quota snapshots and refresh receipts on their existing profile-scoped names and maintain an independent publication revision |
| GNOME | [prefs.js](../prefs.js), [configuration.js](../lib/prefs/configuration.js), [configurationClient.js](../lib/prefs/configurationClient.js), [extension.js](../extension.js) | Native GTK/libadwaita configuration, explicit service launch, account actions and shared appearance. The Shell follows the selected telemetry mode and configuration labels. |
| KDE Plasma | [configclient.cpp](../desktop/kde/configclient.cpp), [ConfigGeneral.qml](../desktop/kde/ConfigGeneral.qml), [ConfigAccounts.qml](../desktop/kde/ConfigAccounts.qml), [ConfigAlerts.qml](../desktop/kde/ConfigAlerts.qml), [main.qml](../desktop/kde/main.qml) | Native applet settings, private Qt D-Bus connection, explicit service launch, account and alert forms and configuration-backed quota labels and appearance |
| Entrypoints and packages | [elfvision.js](../tools/elfvision.js), [pack.sh](../tools/pack.sh), [pack-portable.sh](../tools/pack-portable.sh), [pack-desktops.sh](../tools/pack-desktops.sh), [KDE CMake](../desktop/kde/CMakeLists.txt) | Launch and package the service, clients, contract XML and migration schema |

## State and ownership

The host claims the Configuration v1 bus name independently of the collector.
Opening preferences watches for an existing owner. Starting the service is an
explicit action. Stopping the monitor leaves configuration available for the
rest of the session or until its host process exits. The CLI still offers its
direct, offline account commands.

The portable profile is the durable source for connectors, alert rules,
appearance and Demo configuration. While collection is stopped, the broker
also observes changes made by direct terminal commands. A per-user filesystem lease protects
writes and active collection. The service serializes configuration commits
and checks the client's revision after taking the lease. A hosted revision
also reflects monitor mode transitions and is valid for the lifetime of that
D-Bus owner. Clients reload when the owner changes or a write is stale.

When a running connector needs reconfiguration, the monitor retires its
provider and awaits accepted credential writes before changing the profile.
It reads the durable result back and rebuilds the affected providers, including
after a partial credential failure. Pure presentation changes preserve running
providers. Changing the Demo scenario can rebuild all Demo providers. The
running monitor keeps the profile lease through a scoped edit.

Demo stores fictional identities, connection state, order and scenario in a
separate part of the profile. An untouched legacy profile receives the usual
synthetic samples. An explicitly emptied Demo list stays empty. Live and Demo
have separate caches. The GNOME Shell and Plasma quota views join snapshots
with configuration by connector ID so account renames do not change identities.

## Credential boundary

Live bindings point to specific Secret Service items. The profile contains
references and transfer state. The vault contains account keys and tokens.
If the vault changes an item path after reconnecting, Live can resolve the
stored binding marker again when it identifies a single item in the original
collection. A locked or unavailable vault is retried without prompting for a
new binding.
Key replacement and deletion use the existing disconnect coordination and
rotation journal. Bulk removal iterates the configured connectors and can
partially succeed. Recovery enumerates Elfvision identity metadata and restores
missing connector records. Binding is a separate action. Borrowed credentials
remain under the local provider tool's control.

The host owns OAuth discovery from local client configuration, PKCE, the
loopback listener and token exchange. The GUI opens the provided browser URL
and can forward a manual callback through a private pipe. The URL is available
to the initiating connection during its operation. Sensitive input is absent
from the JSON request, terminal arguments and ordinary diagnostic records.

GNOME can discover a compatible Live telemetry publisher when the
configuration service is unavailable. That fallback reads the portable
profile's identity and connector labels. Shared edits still require Config1.

An adapter for another platform can reuse the configuration semantics while
supplying its own local identity checks, secure input channel, credential
backend, monitor ownership and browser callback integration. The current
implementation and packages target Linux.

## Build and verification

Run the commands from the repository root with their documented dependencies.
The graphical harnesses use a private session with synthetic profiles and
credentials.

| Command | Evidence |
|---|---|
| `gjs -m tests/run.js configuration` | Domain validation, stale revisions, Demo isolation, synthetic OAuth, credential fences and config storage |
| `bash tests/portability.sh configuration` | Real Configuration v1 and Elfvision1 services on a private bus, Live/Demo start, edit and stop, connector scoping, operation ownership and bounded Unix FD input |
| `bash tests/disconnectSecrets.sh` | Private Secret Service, including Config1 key enrollment over a Unix FD, exact binding across a service restart and private OAuth client setup |
| `bash tests/portability.sh ipc` | Existing Elfvision1 telemetry, refresh quota, owner restarts and client recovery |
| `tools/prefs-smoke.sh startup` | GNOME disconnected and connected states, explicit service startup, connector editing, alert save, synthetic FD input and cancellation |
| `ctest --test-dir build/plasmoid --output-on-failure` | KDE transport and configuration integration. CMake adds the native settings-form probe when PlasmaQuick and Qt Test are available, and the applet telemetry probe when it finds `plasmawindowed`. |
| `bash tests/headlessIbus.test.sh` | GNOME harness readiness with a deliberately slow private IBus daemon |
| `GAQ_REQUIRE_ALL=1 bash tools/check.sh` | Repository gate covering build, unit and integration tests, isolation, packaging, translation and lint |
| `tools/pack-desktops.sh`, `tools/pack.sh`, `tools/pack-portable.sh` | GNOME and Plasma installer archives, the GNOME ZIP and the portable Linux terminal archive, respectively |

Use [Development](development.md) for the dependency and harness setup and
[installation instructions](install.md) for the desktop
packages. Synthetic checks cover the local contracts. A real provider account
can still expose provider-specific consent, keyring or authorization behavior.
