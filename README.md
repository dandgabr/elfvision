# Elfvision

Elfvision monitors AI provider quotas, reset times and API spending from your
Linux desktop. Keep separate connectors for personal and work accounts, check
usage and balances, and receive alerts without opening each provider's website.

Elfvision runs as a native **GNOME Shell extension** or **KDE Plasma widget**.
Both panels use the same local service and account profile. A standalone terminal
interface is also available. Read the [provider access conditions](#provider-access-and-consent)
before connecting an account through an unofficial integration.

## Table of contents

- [How it works](#how-it-works)
- [Desktop integrations](#desktop-integrations)
- [Getting started](#getting-started)
- [Providers](#providers)
- [Features](#features)
- [Configuration](#configuration)
- [Privacy](#privacy)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [License](#license)

## Desktop integrations

| Desktop session | Package |
|---|---|
| GNOME Shell 50 or 51 | `elfvision-gnome-v0.4.0.tar.gz` or the standard GNOME extension ZIP |
| KDE Plasma 6.4+ within the Plasma 6 series | `elfvision-kde-v0.4.0.tar.gz` |

| GNOME Shell | KDE Plasma |
|---|---|
| ![GNOME Shell quota popup showing fictional accounts in Demo mode](docs/assets/screenshots/gnome-overview.png) | ![KDE Plasma quota window showing fictional accounts in Demo mode](docs/assets/screenshots/kde-overview.png) |

### Terminal and local service from a checkout

Build the relocatable Linux package with `tools/pack-portable.sh`. Verify
`dist/elfvision-linux.tar.gz` using `dist/SHA256SUMS.portable`, then extract
the archive and run the included `elfvision` launcher from that directory.
The launcher can also be symlinked into a directory on your PATH.

The standalone Linux demo uses synthetic data. With GJS and util-linux
installed, run:

```sh
./elfvision --demo refresh
./elfvision --demo status --json
./elfvision --demo tui
```

Demo mode works without a graphical session or a session bus. To use Live,
install a Secret Service supported by your session. After disabling an older
Elfvision extension in every session, import its profile with
`./elfvision migrate --legacy-disabled` and bind each existing credential with
`./elfvision bind CONNECTOR`. For a new profile, use `./elfvision add PROVIDER`
and authorize the returned connector using `key` or `connect`. API keys entered
at the terminal are hidden. Use `key CONNECTOR --stdin` for explicit automation.
The TUI lists connectors and provides account actions under **Accounts**. For
Google AI Studio, add the connector in the Plasma or GNOME Accounts page to
enter the Cloud project number and complete OAuth setup.

For Antigravity OAuth configuration, run
`python3 -I tools/import-client-ids.py antigravity` from the checkout or
extracted package. When the installed `agy` contains several candidates,
the helper uses Bubblewrap to observe the Google OAuth client selected by
the program in an isolated login screen. It verifies the corresponding
desktop client with Google before saving its configuration. Bubblewrap is
required for automatic selection in this ambiguous case.

The active Secret Service is chosen by the session. Use `./elfvision vaults` to
list its collections, then `./elfvision move CONNECTOR COLLECTION` to copy and
verify a credential before changing its binding. `remove-origin CONNECTOR`
explicitly clears the retained source after verifying the destination.
`cancel-move` cancels an unpublished copy. `forget-origin` clears transfer
metadata without removing either credential. If a switch to a different
Secret Service leaves a binding unavailable, run `bind CONNECTOR [COLLECTION]`
to confirm an existing credential or reconnect the account. An interrupted
write that still holds a legacy coordination lease requires a reboot before
retrying the credential operation.

Start the optional local service with `./elfvision --demo serve` and consume
updates with `./elfvision --demo watch` from another terminal in the same D-Bus
session. Omit `--demo` for a configured Live profile. The
[JSON schema](docs/contracts/snapshot-v1.schema.json) and
[D-Bus interface](docs/contracts/elfvision1.xml) define the panel-facing API.
See the [portability plan](PLAN.md) for the implementation and release criteria.

## How it works

The Elfvision service collects quotas and publishes them to connected panels.
Each account has a separate connector and quota card. Open the quota window to
see usage or spending, reset times and the freshness of the last reading.
Choose which accounts are visible in the panel and quota window independently
of collection.

Start Live collection explicitly from account settings or try Demo first with
fictional accounts.

## Getting started

1. Find the package for your desktop on the [releases page](https://github.com/dandgabr/elfvision/releases).
   Follow the [installation guide](docs/install.md) to verify the archive, run
   its user-level installer and enable or add Elfvision in your session.
2. In GNOME open **Preferences → Account setup**. In Plasma right-click Elfvision
   and open **Configure Elfvision → Accounts**.
3. Start the configuration service and choose **Start Demo monitor** to try
   fictional quotas. Follow the [first-run tutorial](docs/usage.md#try-demo-first)
   to change the panel or quota window.
4. To use a real account, create a profile or import existing GNOME settings.
   Then [add and connect the account](docs/usage.md#connect-a-live-account) and
   start the Live monitor.

See the [installation guide](docs/install.md) for requirements, upgrades,
uninstallation and building from a checkout.

## Providers

Available data depends on the provider and account permissions. Subscription
quotas, organization spending and key allowances are separate measurements.
Missing limits never become a made-up percentage or balance.

| Provider | Connection | Data and requirements |
|---|---|---|
| **Command Code** | API key | Five-hour and weekly usage; remaining monthly credits in USD |
| **Codex** | OAuth 2 with PKCE | Subscription rate-limit windows, reset times and plan |
| **Claude** | OAuth 2 with PKCE | Subscription five-hour and seven-day usage |
| **Antigravity** | Google OAuth 2 with PKCE | Gemini and shared Claude/GPT subscription pools |
| **OpenAI API** | Organization Admin API key | Current UTC-month organization costs, an active monthly spending limit and configured model limits for an optional project |
| **Anthropic API** | Claude Console Admin API key or Claude Enterprise Analytics API key | Current UTC-month organization costs and reporting freshness. Configured rate limits and the usage-tier spend cap depend on account access. |
| **Google AI Studio** | Google OAuth 2 with PKCE and a Cloud project number | Configured Gemini quotas and recent minute usage where Google Cloud publishes comparable data |

The provider selector identifies API keys and OAuth 2 with icons and text.
Adding Google AI Studio starts guided setup and reuses a saved connector for
the same project. Z.ai is deferred.
OpenAI and Anthropic require organization-level reporting credentials.
See [provider endpoints and limitations](docs/providers.md) for exact APIs and
primary sources. Synthetic tests cover all supported reporting contracts; no
successful real-account round trip has been recorded for these additions.

PKCE means Proof Key for Code Exchange. In supported integrations, you can
configure a separate browser sign-in or choose to use a read-only credential
from a local provider tool. The tool manages renewal in read-only mode. See the
[account setup tutorial](docs/usage.md#oauth-and-local-tool-options).

### Provider access and consent

This is a personal-use project. The three OAuth integrations use another
application's public client configuration and unofficial quota endpoints. A
successful sign-in does not mean the provider permits this access. Elfvision
requires an explicit acknowledgement before an OAuth connection starts.

- **Codex:** access may conflict with [OpenAI's Terms of Use](https://openai.com/policies/terms-of-use/),
  including restrictions on automated extraction and bypassing limits. Provider
  permission for this extension is not established.
- **Claude:** [Anthropic's credential-use rules](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)
  prohibit third-party Claude.ai sign-in and collecting or storing subscription
  session tokens. This integration uses that unofficial access; an account may be
  limited or suspended. Acknowledgement does not grant permission.
- **Antigravity:** [its additional terms](https://antigravity.google/terms) prohibit
  third-party tools accessing the service and identify account suspension or
  termination as possible consequences. The extension also warns about risk to
  your wider Google account and requests the Google Cloud scope. Connect only if
  you accept the notice.
- **Command Code:** API-key authentication appears in the [official Provider API
  documentation](https://commandcode.ai/docs/provider). That documentation does
  not certify this extension's quota endpoint.

## Features

- **Panel and quota window:** choose which connectors appear in each surface,
  the number of panel items, and the card order and size. Session appears
  before Week when both windows are available. Use the indicator legend to
  identify warning, critical, stale and connection states.
- **Reset times:** follow the session's clock format or choose 12 or 24 hours.
  Display countdowns as `1h 20min` or `1h20`.
- **Alerts:** critical quota notices default to 95%. Earlier warnings are
  opt-in and initially set to 80%. Configure time windows, credits and
  connection notices, then send a test notification in the desktop settings.
- **Appearance:** built-in themes have light and dark variants. Choose the
  theme, material, transparency and motion. Effects **Off**
  preserves the selected material. Frosted glass depends on compositor support
  and can fall back to decorative glass. Theme files and optional licensed fonts
  are described in the [theme guide](docs/themes.md).
- **Demo:** preview fictional quotas from either desktop or in the terminal.
  Demo works without a browser, a credential vault or provider requests.
- **Languages:** both integrations follow their desktop session. Elfvision
  ships English and Brazilian Portuguese translations.

## Configuration

Open **Preferences** from the GNOME popup or run
`gnome-extensions prefs gnome-ai-quota@dandgabr.github.io`. On Plasma,
right-click the widget and select **Configure Elfvision**. Right-click and
choose **Items in the panel…** to select its visible accounts directly.

Both desktops share connectors, alert rules, color scheme and clock format.
The GNOME extension keeps its existing theme, layout and panel preferences.
Plasma keeps indicator, quota window and theme preferences per widget instance.

See [Usage and settings](docs/usage.md) for the desktop workflows and
[Configuration service architecture](docs/configuration.md) for the local API.

## Privacy

Live stores API keys and OAuth tokens in the selected desktop Secret Service.
The client configuration helper uses the installed applications or published
client metadata to obtain OAuth configuration. The desktop panels consume
quota snapshots from the local service. They never receive credential values.

Quota requests go to the configured provider hosts over HTTPS. Choosing a theme
does not contact a font server; optional font downloads require a separate action.
Desktop notifications show the provider name and alert type. Connector labels in
the desktop cards come from the same-user configuration API and stay out of
the quota snapshots.

## Troubleshooting

| Problem | What to check |
|---|---|
| Elfvision is missing after installation | Sign out and back in. Enable Elfvision in GNOME Extensions, or add Elfvision in the Plasma widget picker. See the [installation steps](docs/install.md). |
| Plasma widget fails to load after a system update (`Qt_6.x_PRIVATE_API` not found) | Qt minor upgrades change the private QML ABI used by compiled Plasma plugins. Re-run the KDE installer (or rebuild your source install) against the updated Qt and Plasma development packages, then restart Plasma or sign out and back in. See [First run and upgrades](docs/install.md#first-run-and-upgrades). |
| The indicator asks to start a monitor | Open account settings and start the Demo or Live monitor in the same session. |
| Browser sign-in asks for an OAuth client | Use the client configuration or import action for that provider. See [OAuth and local tool options](docs/usage.md#oauth-and-local-tool-options). |
| A read-only tool credential is missing or expired | Sign in again in the provider tool, then refresh Elfvision. |
| The browser cannot return to Elfvision | Paste the callback address or code in the open sign-in dialog. Keep it out of issue reports and chat. |
| The credential vault is locked or unavailable | Unlock the desktop keyring and verify that the session offers Secret Service. |
| Vault linking reports `credential_missing` | Select the vault with the previously saved Elfvision entry for this account, or reconnect it. |
| The panel shows `+3` | Three other tracked accounts are hidden from the panel. Open the quota window or change which accounts fit in the panel settings. |
| Notification banners are missing | Check the shared publishing rule, the desktop notification switch and Do Not Disturb. Send a test notification. |
| Frost or motion is missing | Check transparency and system animations. In Plasma, frosted glass uses KWin's Blur effect. See [Themes](docs/themes.md). |

See [Logging and diagnostics](docs/logging.md) to collect diagnostic event names
without sharing credentials, and [lock screen and suspend](docs/usage.md#lock-screen-and-suspend)
for session behavior.

## Contributing

Use the [bug form](https://github.com/dandgabr/elfvision/issues/new?template=bug_report.yml)
for public bug reports and the [private security form](https://github.com/dandgabr/elfvision/security/advisories/new)
for vulnerabilities. The settings window also links to these forms. Review anything
you share; no diagnostics or credentials are attached automatically. See
[SECURITY.md](SECURITY.md) for vulnerability disclosure.

Created by [Daniel G. Araujo](https://github.com/dandgabr). Pull requests are welcome.

The [development guide](docs/development.md#contributing) covers local setup,
checks, isolated shells, themes and translations. The [documentation
index](docs/README.md) links the reference guides.

## License

AGPL-3.0. See [LICENSE](LICENSE). Optional font files retain their bundled
OFL-1.1 licenses.
