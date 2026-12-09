# Elfvision

Elfvision monitors AI provider quotas, reset times and API spending from your
Linux desktop. Keep separate connectors for personal and work accounts, check
usage and balances, and receive alerts without opening each provider's website.

The current build integrates with **GNOME Shell 50 and 51** through a native extension.
Elfvision is expanding to other desktop environments and window managers,
including **KDE Plasma**. The OAuth integrations are unofficial and carry account risks;
read [Provider access and consent](#provider-access-and-consent) before connecting.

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

| Environment | Status | Package |
|---|---|---|
| GNOME Shell 50 and 51 | Available | GNOME Shell extension ZIP |
| KDE Plasma 6.4+ | Build from source | Native plasmoid package |
| Other desktop environments and window managers | Planned | Integration and compatibility to be defined |

The GNOME and KDE panels read the same local Elfvision service. The screenshots show the GNOME interface.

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
The TUI lists connectors and provides account actions under **Accounts**.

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
Each account has a separate connector and quota card. The panels display quota
usage, spending, reset times and data freshness. In GNOME, the popup also offers
a legend, refresh and appearance preferences. Choose popup order and visibility
independently of tracking.

Start the service explicitly. Use `elfvision tui` or the account commands to
configure and pause connectors. Demo uses synthetic data.

## Getting started

### GNOME build requirements

- GNOME Shell **50 or 51**. GNOME Shell 50 is declared compatible but has not been tested; other versions are not declared compatible.
- A desktop Secret Service, such as GNOME Keyring, for API keys and sign-ins.
- `flock` from util-linux (at `/usr/bin/flock`) for safe coordination across login sessions.
- Python 3 for the optional OAuth client-ID helper.
- To build from source: `gnome-extensions`, `glib-compile-schemas`, `msgfmt`, Python
  3 and the `zip`/`unzip` commands. On Fedora, the schema and translation tools are
  provided by `glib2-devel` and `gettext`.

### Install the GNOME release ZIP

The installable file is named
`elfvision-gnome.shell-extension.zip`. Download it and
`SHA256SUMS` from the [releases page](https://github.com/dandgabr/elfvision/releases).
The release also includes `build-manifest.json`, which identifies the source commit
(`tools/release-assets.sh` writes both files; releases before 0.2.7 may lack them).
There is no extensions.gnome.org listing. From the download folder, verify and
install the archive:

```sh
sha256sum --check SHA256SUMS
gnome-extensions install --force elfvision-gnome.shell-extension.zip
```

The GNOME integration retains its original installation ID despite the rename
to Elfvision, so updates reuse existing connectors, credentials and settings.

**Log out and log back in**, then enable the extension:

```sh
gnome-extensions enable gnome-ai-quota@dandgabr.github.io
gnome-extensions prefs gnome-ai-quota@dandgabr.github.io
```

A new login also loads an updated build. On Wayland, the running shell does not
reload newly installed extension code. If you disable and re-enable the extension
before logging in again, it keeps using the files paired with the code already
loaded in the current Shell session; the update takes effect at the next login.

### Migrate from the legacy GNOME collector

1. Disable the legacy extension and close its Preferences in every GNOME
   session. Keep the previous ZIP available for rollback.
2. Install the new GNOME ZIP over the same UUID, log out and back in, then
   enable it. Open **Preferences → Account setup**, start the local service,
   and choose **Migrate GNOME settings**. KDE offers the same migration from
   its **Configure Elfvision** window.
3. The import preserves connector IDs, order, pauses, terms acknowledgements
   and alert rules. Use **Bind existing credential** for each keyring credential,
   or reconnect the account if binding fails. Start Live collection from the
   same configuration window. Select Demo to preview with fictional data.

For rollback, stop the service and wait for it to exit, disable the panel,
reinstall the previous ZIP and log out and back in before enabling it. Keep the
portable profile. If a credential moved or stopped working after migration,
reconnect it in the version you are returning to.

### Build the GNOME extension from source

From a checkout containing the revision you want to install:

```sh
tools/pack.sh
gnome-extensions install --force dist/elfvision-gnome.shell-extension.zip
```

The pack script compiles schemas and translations, then creates the standard GNOME
extension ZIP in `dist/`. Log out and back in, and run the enable command above.
The default repository branch may differ from the published release;
check the checkout's `metadata.json` for its declared version and shell support.

### Connect accounts

Open **Preferences → Account setup** in GNOME or **Configure Elfvision** in
KDE. Start the configuration service, create a profile, and add a provider.
Use the connector actions to enter an API key, sign in with OAuth, or manage its
credential vault. Collection can continue while you make edits.

For terminal-only setup, use `elfvision add PROVIDER`, then use the returned
connector ID with `elfvision key CONNECTOR` or `elfvision connect CONNECTOR`.
Direct terminal edits and the TUI account menu require the service to be
stopped when it is collecting. Run `elfvision --help` for command usage.

### Build the KDE plasmoid from source

Install CMake, Extra CMake Modules, gettext, and the development packages for
Qt DBus, Qt Quick, KDE CoreAddons, Config, I18n, Notifications, WindowSystem
and Plasma. Building the bundled schema requires `glib-compile-schemas`. The
bundled service also requires GJS and the same Linux runtime dependencies as the
terminal package. Build and verify from the repository root:

```sh
cmake -S desktop/kde -B build/plasmoid -DCMAKE_INSTALL_PREFIX=/usr
cmake --build build/plasmoid
ctest --test-dir build/plasmoid --output-on-failure
cpack --config build/plasmoid/CPackConfig.cmake -B dist
```

The install includes the native applet and a separate configuration service.
Install the generated package using the system package manager, or use
`cmake --install build/plasmoid` with appropriate permissions for the configured
prefix. Start a new Plasma session and add **Elfvision** through the widget
picker. Open **Configure Elfvision** to start the local service and select
Demo or Live. For a temporary source-tree preview, use:

```sh
PATH="$PWD:$PATH" QT_PLUGIN_PATH="$PWD/build/plasmoid/bin" plasmawindowed io.github.dandgabr.elfvision
```

To uninstall, remove the applet from the panel and uninstall its package.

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
| **OpenAI API** | Organization Admin API key | Current UTC-month organization costs; configured monthly spending limit when available |
| **Anthropic API** | Organization Admin API key | Current UTC-month organization costs; no assumed balance or limit |
| **Cursor** | Team Admin API key | Team aggregate spending; hourly polling, no personal subscription quota |
| **OpenRouter** | API key | Remaining key allowance, or account credits with a management key; unlimited keys show spending |

The provider selector identifies API keys and OAuth 2 with icons and text.
Gemini and Z.ai are deferred to future versions.
OpenAI and Anthropic administrative keys require organization permissions; ordinary
inference keys cannot access these reports. Cursor requires a team administrator.
See [provider endpoints and limitations](docs/providers.md) for exact APIs and
primary sources. Synthetic tests cover all supported reporting contracts; no
successful real-account round trip has been recorded for these additions.

PKCE means Proof Key for Code Exchange. The subscription integrations create their
own sign-in and do not reuse the official clients' saved sessions.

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

- **Panel and popup:** choose left, center or right placement, show one to five
  connector items, choose which connectors take them, pick session or week as the main metric, and use automatic, always, or never compact mode. Connector cards can
  open automatically when they need attention. Set popup width and maximum
  height in logical pixels, or use automatic sizing; the current monitor limits
  its displayed size. Choose which cards appear and arrange them with accessible
  up/down controls independently of the bar's priority order.
- **Reset times:** follow GNOME's clock setting or choose 12/24-hour time; display
  countdowns as `1h 20min` or `1h20`.
- **Notifications:** critical quota notices are enabled at **95%** by default.
  Earlier warning notices are opt-in, initially **80%**. Configure five-hour,
  weekly, monthly and credit rules separately, with warnings below critical.
  Connection notices and a test notification have their own controls.
- **Themes:** 22 built-in themes, each with light and dark variants. Follow the
  system scheme or choose one explicitly; add your own theme files.
- **Native materials and effects:** every built-in theme lets you choose
  translucency, decorative glass, or frost. Effects Off stops motion
  and textures while preserving the selected material. Turn Transparency off for
  an opaque background. Subtle and Full control motion, with system animation
  settings taking precedence; ambient work stops when the popup closes.
- **Optional fonts:** review an explicit download of the pinned fonts used by all
  built-in themes, with OFL-1.1 licenses included. The preferences page shows
  per-theme font availability in the current user and system directories and
  confirms Fontconfig and Shell/Pango refresh separately. Choosing a theme never
  downloads fonts; missing fonts use fallbacks.
- **Demo mode:** display fictional quotas with `elfvision --demo serve` or
  `elfvision --demo tui`. Demo runs without a browser, keyring, or provider request.
- **Languages:** English and Brazilian Portuguese follow the GNOME session
  language. Other languages fall back to English.

The built-in theme catalog contains System (GNOME), AI-native / Generative UI,
Broadsheet Newspaper, Aurora / Mesh Gradient, Bento Grid, Card-based UI, Cyberpunk
& Tactical HUD, De Stijl, Variable Type & Anti-Hero, Flat Design, Glassmorphism &
Spatial UI, Hand-drawn / Sketch, Holographic Foil, Isometric, Linear SaaS,
Lunarpunk, Mid-century Modern, Nanopunk, Organic / Biophilic, Solarpunk & Biomorphic,
Terminal / TUI and Web Brutalism & Data-Dense.

## Configuration

Open Preferences from the popup or run:

```sh
gnome-extensions prefs gnome-ai-quota@dandgabr.github.io
```

Both desktops configure the same local profile. The configuration window provides
connector setup, ordering, pausing, reconnection and removal, credential
binding and vault transfers, notification rules, and collection controls.
Color scheme and clock format are shared. GNOME keeps its panel position,
popup layout, fonts and custom themes in its existing settings.

The GNOME UUID and settings schema keep the `gnome-ai-quota` name so native
visual settings carry over. Clients for other desktops can use the
[Configuration v1 contract](docs/contracts/configuration-v1.md). See
[Usage and settings](docs/usage.md#settings) for the graphical workflows and
[Configuration service architecture](docs/configuration.md) for the implementation,
packaging and verification.

For custom themes, open **General → Your themes**. The [theme
reference](docs/themes.md) describes the file format.

## Privacy

Live stores API keys and OAuth tokens in the selected desktop Secret Service.
The client configuration helper uses the installed applications or published
client metadata to obtain OAuth configuration. The desktop panels consume
quota snapshots from the local service. They never receive credential values.

Quota requests go to the configured provider hosts over HTTPS. Choosing a theme
does not contact a font server; optional font downloads require a separate action.
GNOME notifications show the provider name and alert type. Connector labels in
the desktop cards come from the same-user configuration API and stay out of
the quota snapshots.

## Troubleshooting

| Problem | What to check |
|---|---|
| Extension is missing after installation | Confirm GNOME Shell 50 or 51, log out and back in, then run the enable command. |
| Only the extension icon appears | Check that the corresponding Live or Demo service is running in the same session. Use `elfvision status --json` to inspect the local cache. |
| Connect asks for client configuration | Run `python3 -I tools/import-client-ids.py PROVIDER` from the terminal package or checkout, then try `elfvision connect CONNECTOR` again. |
| Harness credential is missing or expired | Sign in or renew it in the originating tool, then run `elfvision refresh`. |
| The browser cannot complete the return | Paste the callback address or code in the terminal prompt. Never put tokens or callback URLs in an issue. |
| Keyring is locked or unavailable | Unlock the desktop keyring, then retry the terminal command. |
| Usage is stale or an account is rejected | Check connectivity and `elfvision status --json`. If needed, stop the service and reconnect the account before starting it again. |
| Some providers disappear from the bar | Increase the provider count or use compact mode; open the popup to see hidden providers. |
| Notification banners do not appear | Check the master switch and GNOME Do Not Disturb, then send a test notification. Warnings are opt-in. |
| Motion or transparency is absent | Effects Off stops motion and textures. Select a material and turn Transparency on for glass or translucency; check the system animation setting for motion. |
| A quota field disappears after a provider update | Unofficial endpoints can change. Report the provider and fixed error category without credentials or response bodies. |

GNOME disables extensions while the screen is locked. Quota notices resume after
unlocking; an earlier unread extension notification may disappear. See
[lock screen and suspend](docs/usage.md#lock-screen-and-suspend).

## Contributing

Use the [bug form](https://github.com/dandgabr/elfvision/issues/new?template=bug_report.yml)
for public bug reports and the [private security form](https://github.com/dandgabr/elfvision/security/advisories/new)
for vulnerabilities. Both are accessible in Preferences → General. Review anything
you share; no diagnostics or credentials are attached automatically. See
[SECURITY.md](SECURITY.md) for vulnerability disclosure.

Created by [Daniel G. Araujo](https://github.com/dandgabr). Pull requests are welcome.

The [development guide](docs/development.md#contributing) covers local setup,
checks, isolated shells, themes and translations. The [documentation
index](docs/README.md) links the reference guides.

## License

AGPL-3.0. See [LICENSE](LICENSE). Optional font files retain their bundled
OFL-1.1 licenses.
