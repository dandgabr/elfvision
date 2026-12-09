# Development

Elfvision uses a shared GJS service. The GNOME extension uses GJS, St and
GTK/libadwaita. The Plasma widget uses Qt, KDE Frameworks and QML. See the
[installation guide](install.md) for user installations and the
[architecture decisions](adr/README.md) for design history.

**Contents:** [Setup](#setup) · [Layout](#layout) · [Connector identities](#connector-identities) · [Architecture rules](#architecture-rules) · [Tests](#tests) ·
[GNOME runtime](#running-and-checking-the-extension) · [Plasma runtime](#build-and-check-the-plasma-widget) · [Static analysis](#static-analysis) ·
[Package](#package) · [Signing in to OAuth providers](#signing-in-to-oauth-providers) ·
[Themes](#themes) · [Translations](#translations) · [Tools](#tools) · [Contributing](#contributing) ·
[Conventions](#conventions). Pitfalls are in [pitfalls.md](pitfalls.md).

## Setup

Start with the [desktop prerequisites](install.md#requirements). For GNOME,
install the gettext tools (`msgfmt`, `xgettext` and `msgmerge`), Python 3,
`glib-compile-schemas`, `zip` and `unzip`. The nested Shell uses
`mutter-devkit`. Local checks also use `dbus-run-session`, GNOME Keyring and
ShellCheck. Screenshot checks use Pillow.

```sh
git clone https://github.com/dandgabr/elfvision.git
cd elfvision
tools/build.sh
```

The extension needs `schemas/gschemas.compiled` and `locale/` to run from a
checkout. Neither is committed. Run `tools/build.sh` after cloning and after
changing `schemas/` or `po/`.

ESLint is optional local developer tooling and required in the lint CI job. It does not run
inside the extension or add a product build step. Use Node.js 24 LTS (CI pins 24.21.0);
Node.js 22.13 or newer on the 22 LTS branch is also supported. Install the exact locked
development dependencies, then lint without starting GNOME Shell:

```sh
npm ci --ignore-scripts
npm run lint
```

ESLint documents its
[Node.js prerequisites](https://eslint.org/docs/latest/use/getting-started#prerequisites).
This project selects the maintained 22 and 24 LTS branches; the
[Node release schedule](https://nodejs.org/en/about/previous-releases) identifies their support status.

## Layout

```text
extension.js        entry point (enable and disable)
prefs.js            preferences window (GTK 4, libadwaita)
lib/core/           pure JavaScript: contract, scheduler, errors, cache format, the parser
                    of each provider's reply, theme compiler and its CSS template,
                    severity, pacing, selection, fitting, formatting, view models, the alert
                    rules (alerts.js), their texts (alertText.js), safe text and the
                    Restore configuration classification (defaults.js)
lib/providers/     the registry, one module per provider, the demo providers
lib/oauth/          PKCE, the sign-in's local server and flow, the token manager
lib/services/       GLib, Gio and Soup glue: HTTP, keyring, timers, cache and alert files,
                    theme files, theme manager, quota controller, alert service and the
                    suspend watcher (the only code that talks to the system bus)
lib/prefs/          account controllers and views, the setup assistant, Notifications, About and Restore configuration
                    (GTK 4, libadwaita)
desktop/kde/        Plasma applet, Qt D-Bus clients and native QML settings
lib/ui/             St widgets (St is the shell's widget toolkit): meter, bar item, provider card, indicator, tooltip, the
                    notifier (the only code that makes notifications), legend and the
                    not-tracked list
themes/builtin/     the 22 built-in themes, one folder each with a theme.json
themes/v1.txt       the style slugs that tools/gen-themes.py generates
schemas/            GSettings schema
icons/              symbolic SVG icons, one per provider id, and the application icon
.github/            CI workflows (gitleaks, sast, lint), Dependabot, issue and vulnerability forms, pinned scanners
po/                 gettext template and translations
tests/              pure unit checks, session-bus integration tests and native desktop probes
tools/              build, translation, theme generation and test-shell scripts
```

## Connector identities

`lib/core/connectors.js` validates a versioned, nonsecret collection of at most
32 connectors and 16 KiB. A connector records `{id, providerId, label, username}`.
Provider IDs select the endpoint, public OAuth configuration, and trusted provider
name; connector IDs key polling, cards, caches, status, tracking, credential
revision targets, and preference routing. Default legacy IDs remain provider IDs;
added IDs are `providerId--UUID`. Renaming never changes identity.

Legacy credentials retain their exact `{provider, kind}` address. Added connectors
use a separate libsecret schema with `{provider, connector, kind}`. Credential
mutation leases remain provider-wide, while addressing and conditional token
replacement operate on the exact connector. Per-connector removal prunes only its
snapshot and alert state. Disconnect-all searches both extension-owned namespaces
so missing registry metadata cannot hide a credential.

The shared configuration service owns Live/Demo account metadata, alert rules and
portable appearance. Native clients use Configuration v1 for account mutations
and Elfvision1 for telemetry. Explicit recovery inspects credential identities.
Demo connect and remove operations act on fictional accounts and avoid Live
credentials. GNOME keeps its panel and popup settings in GSettings.

See the [configuration service architecture](configuration.md) for the file map,
ownership and verification commands. The [Configuration v1 contract](contracts/configuration-v1.md)
describes both metadata requests and the private input protocol.

## Architecture rules

```mermaid
flowchart LR
    extension["extension.js"] --> ui["lib/ui<br/>St widgets, notifier"]
    extension --> services
    extension --> providers
    extension --> core
    prefsjs["prefs.js"] --> prefs["lib/prefs<br/>Accounts, Notifications, About"]
    prefsjs --> services
    ui --> core["lib/core<br/>contract, scheduler, view models, alert rules"]
    ui --> providers["lib/providers<br/>registry, one module each"]
    prefs --> core
    prefs --> oauth["lib/oauth<br/>sign-in, tokens"]
    prefs --> providers
    prefs --> services["lib/services<br/>HTTP, keyring, files, controller, alert service"]
    providers --> core
    providers --> oauth
    providers --> services
    services --> core
```

The arrows are the imports the code has today, and say who may import whom. `tests/structure.test.js` checks the parts that matter:
the core imports nothing outside the core and no `gi://` module, St and the shell
modules stay in `lib/ui`, `extension.js` and the theme manager, and GTK and Adwaita stay in
`prefs.js` and `lib/prefs`.

- `lib/core` is pure. It imports no `gi://` or `resource://` module, so it runs under
  plain `gjs` and the tests cover it. Everything the UI shows is computed there
  (`viewmodel.js`) and painted by `lib/ui`.
- `lib/services` holds the GLib and Gio code: timers, files, the controller that
  runs the scheduler. Shell and preferences configuration reads are asynchronous
  and bounded; small theme files are read synchronously when the theme changes.
- `lib/ui` only draws. It takes view models and emits callbacks, and keeps no
  business logic.
- `lib/providers` holds one module per provider, behind the contract in
  `lib/core/contract.js`. A broken provider affects only its own card. Providers are
  listed in `lib/providers/registry.js`, which the Accounts page is generated from; adding
  one is described in [ADR 0009](adr/0009-adding-providers.md).
- `prefs.js` runs in a separate process from the shell and uses GTK 4 and
  libadwaita. Never import GTK or Adw in code that the shell loads.

## Tests

```sh
gjs -m tests/run.js
```

The suite covers the core, the theme compiler, the sign-in (PKCE, the local server, the flow and
the token manager, against local servers), the HTTP client, the cache on disk and the checks
that keep secrets out of the repository. Add a test with the code you change.
`tests/harness.js` is a minimal runner: a test that does not finish in 15 seconds fails,
`tmpDir()` gives a folder removed afterwards, and `gjs -m tests/run.js -- <text>` runs only the
tests whose name contains `<text>`.

`tools/check.sh` runs these steps, in this order, and fails if any of them fails:

1. The build: the compiled schema and the catalogs, which some tests read.
2. The unit tests.
3. Cross-process disconnect and private synthetic keyring tests.
4. The syntax of the shell scripts, and of every JavaScript module.
5. ESLint, when the checkout has its local npm dependencies. It detects undefined names and other
   correctness errors using `eslint.config.js`. Without dependencies, this local step reports a skip;
   the separate CI lint job always runs `npm ci --ignore-scripts` and `npm run lint`.
6. **The extension enabled in a headless GNOME Shell.** It reads the extension's state and fails on an
   error. It is skipped when `gnome-shell` is not installed.
7. ShellCheck.
8. The schemas.
9. The translation template and the catalogs, including that every placeholder survives translation.
10. Whitespace.

The local gate also runs `tests/disconnectDisk.sh` and `tests/disconnectSecrets.sh`.
They exercise durable cross-process fencing and exact-scope deletion in a private
state directory, D-Bus session and synthetic keyring. `tests/disconnectSecrets.sh` requires
`bwrap` (bubblewrap), working unprivileged user namespaces, and a supported Secret Service
daemon; it fails closed when these prerequisites are unavailable. Shell syntax and ShellCheck
include these test scripts. Missing prerequisites fail these gates.

Run it before a commit. For preferences or layout changes, also run:

```sh
tools/prefs-smoke.sh states  # isolated fake-controller state checks; not startup
tools/layout-check.sh # popup allocations and mirrored meters in an isolated demo shell
tools/effects-check.sh lifecycle # 100 actual effect cycles, geometry and teardown
tools/effects-check.sh matrix # 264 current policy/resource combinations; no timing claims
tools/effects-check.sh frames # four 60-second serialized CPU/GPU-finish paint samples
```

The preferences probe injects fake account controllers for traversal, counts their subscriptions
and window handlers. Full-window startup uses an in-memory synthetic Secret Service
inside bubblewrap; `startup` and the default `all` require working unprivileged user
namespaces. In `all`, independent checks run before startup, and startup failure is reported.
Stateful GTK checks also cover delayed saves and validation, disposed callbacks, keyring recovery,
account/dialog states and focus. The St probe measures enlarged fonts, horizontal label/action
containment, keyboard focus, RTL meter geometry and tooltip cleanup on an 800px virtual monitor.
It never reads a real keyring or opens a browser. The layout probe uses
`lib/core/pseudoLocale.js` only in its temporary shell. Both commands fail on assertion errors.

The unit tests cannot import the interface modules (`lib/ui`, `extension.js`), because they need the
shell. A mistake there (a name declared twice, one that is not defined) only shows when the extension is
enabled, which is what the shell step of `check.sh` is for. Keep the logic in `lib/core`, where it can be
tested, and the interface thin.

## Running and checking the extension

Three tools, each good for something different:

| Way | Command | Good for |
|---|---|---|
| Unit tests | `gjs -m tests/run.js` | Logic in `lib/core`: severity, pacing, scheduler, themes, formatting. Fast, no shell. |
| Headless shell | `tools/headless-shell.sh` | Scripted checks and screenshots, and finding errors in the shell log. No window. |
| Nested shell | `tools/nested-shell.sh [prefs]` | Looking at the bar and the popup, trying themes, using the preferences window. |

All three leave your session, settings and extensions alone.

### Headless shell

`tools/headless-shell.sh` starts `gnome-shell --headless` on its own D-Bus session,
with a key-file GSettings backend and a temporary `XDG_DATA_HOME` that links
this checkout as the only user extension. It enables the extension, prints its state
and the shell errors that mention it.

All graphical helpers use a temporary HOME and isolate data, configuration, cache, state and runtime;
`XDG_STATE_HOME` must never fall back to the user's disconnect metadata. They also
use a distinct Wayland socket and `GIO_USE_VFS=local`. Set
`GAQ_TEST_MONITORS=1280x800,1600x900` for two virtual monitors. Monitor probes apply
only temporary configurations on that private display.

Run frame profiling without other graphical/scanning jobs. It forces identical
redraw cadence and uses Shell's `glFinish` timestamp, which changes normal
scheduling; this is CPU submission plus GPU-finish wall time, not a pure GPU
timer or presentation latency. The verifier rejects invisible viewports,
insufficient samples and exceeded budgets. Accessibility tools expose partial
metadata/virtual-key evidence and retain explicit limits; they do not certify Orca.

```sh
# Boot, enable the extension, print its state and any shell errors.
tools/headless-shell.sh

# Also evaluate JavaScript inside the shell (org.gnome.Shell.Eval, enabled by
# --unsafe-mode). Scripts run in order, 1.5 seconds apart; sleep:20 waits that
# many seconds, useful for the polling scenarios.
tools/headless-shell.sh tools/demo-connectors-fixture.js open-popup.js sleep:20 screenshot.js

# Seed a private profile and verify Live starts when the extension is enabled.
GAQ_TEST_LIVE_STARTUP=1 tools/headless-shell.sh
```

For an asynchronous private probe, `wait-for:EXPRESSION` polls its completion
flag up to 60 times, with a one-second D-Bus call deadline and a half-second
pause between attempts. Failure stops the owned shell and fails the check.
Set `GAQ_TEST_MANUAL_SERVICE=1` for probes that start and stop their own
configuration process, such as the provider-reporting probe.
The resource matrix and multi-theme focus probe use this bounded completion wait
after their initial delays. Strict result verifiers still check the resource
combinations, keyboard-focus criteria and cleanup.

Useful snippets for the scripts: `Main.panel.statusArea[uuid].menu.open(false)` opens
the popup; a `Shell.Screenshot` call writes a PNG of the virtual monitor; walking
`get_children()` with `get_allocation_box()` and `get_preferred_width(-1)` prints
sizes. Avoid backslashes in the scripts, because `gdbus` parses the argument as a
GVariant string. Set `SKIP_ENABLE=1` to boot without enabling the extension and
compare the shell log against a clean baseline.

### Nested shell

`tools/nested-shell.sh` opens a throwaway GNOME Shell in a window, with the extension
enabled. `tools/nested-shell.sh prefs` also opens the preferences window. Closing
the window ends the session. It stores settings in a key file instead of memory,
because the preferences window is a second process and must see the same values as
the shell. The nested monitor uses a private PipeWire server and WirePlumber policy process.

The graphical helpers accept only `DATA_SOURCE=demo` at startup and do not copy host
provider configuration. Both run in bubblewrap with a read-only checkout, temporary
state, private buses and a separate network namespace. They require `bwrap` and working
unprivileged user namespaces. Secret Service is blocked except in the explicit headless
synthetic-keyring test. The nested shell exposes the parent Wayland compositor socket;
that connection remains a trust boundary. The demo check only applies at startup: do not
switch to live mode or enter real credentials.
The `tools/check.sh` gate runs `synthetic-oauth-probe.js` with `GAQ_TEST_OO7=1`
in the isolated headless harness using an invalid synthetic OAuth credential and a private
keyring. It reports an explicit skip if the oo7 backend is unavailable; `GAQ_REQUIRE_ALL=1`
turns that skip into a failure. The probe must not run in the nested shell.
To run the portable Demo service in the nested window or verify its complete lifecycle:

```sh
tools/nested-shell.sh --demo-service
GAQ_EXPORT_DIR="$PWD/build/mutter-devkit" tools/nested-shell.sh --check-demo
```

`--check-demo` verifies that the service stays stopped until started explicitly,
then tests Demo snapshots, refresh, stale data after stop, restart and release
of the D-Bus name. It also tests the popup and Preferences in the same private
session. The exporter saves light and dark popup captures, a visual test
record and the exit status in a new subdirectory of the export folder.
`GAQ_DEVKIT_SIZE` requests initial nested monitor dimensions. The test record
reports the actual stage dimensions.

### Demo data

Select **Demo data** in Preferences and start the portable service with
`elfvision --demo serve` on the same user bus. The nested harness starts the
service inside its sandbox with `--demo-service` or `--check-demo`.
The provider fixtures still support the steady, flaky and drift scenarios
when instantiated directly by tests.

### Checking a change in a shell

For the interface, run it and look. Methods:

- The bar and popup with portable Demo data: `tools/nested-shell.sh --demo-service`
  (see [Nested shell](#nested-shell)). Close the window to end the private session.
- Scripted checks and screenshots: [`tools/headless-shell.sh`](#headless-shell) with a script. Notes:
  - The `Eval` scope has `Main`, `Gio`, `GLib` and `Shell`, but not `Clutter`.
    Inside an async probe, use `const {default: Clutter} = await import('gi://Clutter')`.
  - A fresh shell shows the Fedora welcome dialog and the overview. Close the dialogs in
    `Main.layoutManager.modalDialogGroup` and call `Main.overview.hide()` first.
  - A virtual pointer that starts at the top-left corner triggers the hot corner. Move it to the middle of
    the screen first.
- One preferences page alone: write a small `gjs -m` program. It builds the page with the settings
  schema and `Gio.memory_settings_backend_new()`, and presents it in an `Adw.PreferencesWindow` inside
  the headless shell. This shows the page without the rest of the window and makes each state easy to
  capture.
- The shell switches an extension off while the screen is locked (it declares no `unlock-dialog`
  session mode), so `Main.screenShield.lock(false)` in a test makes `disable()` run.
- When a change adds a setting, run `tools/build.sh` (or `tools/check.sh`) first: some tests read the
  compiled schema, and an old one does not know the new key.

### Native effect checks

The effect harness needs the same installed GNOME Shell/GJS environment as the
headless shell. Its visual analyzer additionally needs Python Pillow (Fedora:
`python3-pillow`); this is development tooling, not a packaged runtime dependency.

```sh
tools/effects-check.sh quick       # policy, native resources, numbers and lifecycle
tools/effects-check.sh visual      # synthetic backdrop and semantic pixel comparisons
GAQ_EFFECTS_SCHEME=dark tools/effects-check.sh visual
tools/effects-check.sh inventory   # actual 22-theme light/dark native captures
tools/effects-check.sh benchmark   # three separate 60-second measurements
```

These commands start private demo sessions and create their evidence under
`.superpowers/sdd/2026-10-07-post-mvp-execution/`. Captures contain demo data and
synthetic content. Run benchmark without another rendering test at the same time.
The wrapper bounds execution and checks native errors; its temporary session is
removed on exit. Retained screenshots and metrics are ignored by git.

Both Shell helpers use private runtime directories. The interactive nested helper
exposes the parent Wayland socket for display; it does not provide a manual sign-in
workflow.

Pixel comparisons verify local blur, changed backing content and decoration.
Resource policy combinations and screenshot coverage are separate evidence.
Callback elapsed work time, callback cadence and synchronous menu-open work do not measure GPU
frame duration or first-painted latency. Hardware performance, fractional scaling,
multiple monitors, physical keyboard and Orca gates remain explicit in the
[validation record](temp/reviews/2026-10-07-post-mvp-validation.md).

## Static analysis

The checked-in GitHub Actions workflows run on pushes to `main` and pull
requests. Gitleaks and SAST also run weekly; lint has a manual trigger. CodeQL
runs separately through GitHub default setup:

| Workflow | Tool | Looks at |
|---|---|---|
| gitleaks | gitleaks, with `.gitleaks.toml` | secrets in the whole history |
| CodeQL (GitHub's default setup) | CodeQL, extended query suite | the JavaScript, the Python tools and the workflows; results under Security, Code scanning |
| sast (static application security testing) | bandit | the Python tools |
| sast | Semgrep (`p/javascript`, `p/security-audit`, `p/secrets`) | the JavaScript and secrets |
| sast | ShellCheck | the shell scripts and the hook |
| sast | zizmor | the workflows themselves |
| lint | ESLint | GJS modules, tests and Shell Eval probes; no running desktop needed |

`eslint.config.js` uses ESLint's recommended correctness rules with `no-undef` enabled for
`typeof` expressions too. Globals follow the file context: Shell `global` belongs to shell UI
and the theme manager; `Main`, GI shortcuts and `imports` belong to the `tools/*-probe.js` and
`tools/*-verify.js` Eval scripts; `print`, `printerr` and `ARGV` belong to their GJS test runners.
Text codecs and logging are declared only in the module groups that use them. Browser and Node
globals are not granted to runtime modules. GI callback arguments prefixed with `_` may be unused.
Unused caught errors are allowed for deliberate best-effort operations; test fixtures may retain
unused callback parameters. Only the theme validator and alert-text tests allow control-byte regexes,
because those expressions explicitly reject or strip controls.
When adding a script that runs in a different context, declare its actual globals explicitly rather
than enabling a browser or Node environment. Dependencies and Node are development-only;
`tools/pack.sh` does not include the npm manifest, lockfile or `node_modules` in the extension ZIP.

CodeQL is not a workflow file here: the repository uses GitHub's own *default setup* (Settings, Code
security, Code scanning), set to the extended suite for `javascript-typescript`, `python`, and `actions`, with weekly analysis.
GitHub does not accept results from a CodeQL workflow of our own while the default setup is on, so
the repository uses only the default setup. In every tool except CodeQL, a finding fails the job.
Every action is pinned to a commit, workflows get the least permissions they need, and Dependabot (with a one-week cooldown) proposes new versions of the
actions and of the pinned scanners in `.github/requirements-sast.txt`.

`tools/sast.sh` runs the same commands locally (every tool but CodeQL) and skips a tool that is not installed
(`pipx install bandit semgrep zizmor`). When a scanner flags code that is safe, prefer
changing the code so the reason is visible (the HTTP helper in `tools/import-client-ids.py`
uses an opener that only speaks https, rather than an annotation); where an annotation is
right, put the reason in a comment above it.

## Build and check the Plasma widget

Install the [Plasma development prerequisites](install.md#requirements).
Install Qt Test and PlasmaQuick development files to enable the native settings
and notification tests. The applet runtime probe also needs `plasmawindowed`.

```sh
cmake -S desktop/kde -B build/plasmoid
cmake --build build/plasmoid
ctest --test-dir build/plasmoid --output-on-failure
```

In a graphical Plasma session, load a source build with:

```sh
PATH="$PWD:$PATH" QT_PLUGIN_PATH="$PWD/build/plasmoid/bin" plasmawindowed io.github.dandgabr.elfvision
```

Use Demo with a separate test profile for captures and graphical
verification. Capture the running native panel and settings window in
each desktop. Keep personal identifiers and credentials out of the frame.
Replace the four PNGs under `docs/assets/screenshots/` when these views change.

## Package

Run from the repository root:

```sh
tools/pack-desktops.sh
(
    cd dist
    sha256sum --check SHA256SUMS.desktop
)
```

The bundle versions come from the matching GNOME and Plasma metadata. The GNOME
bundle contains the native ZIP. The Plasma bundle ships the source and installer
to compile against the user's system Qt and Plasma SDK. Each has an
`install.sh` with `--check` and `--uninstall` support. Test them from matching
desktop sessions.

`tools/pack.sh` builds the standalone `dist/elfvision-gnome.shell-extension.zip`.
The archive follows the [standard GNOME extension layout](https://gjs.guide/extensions/overview/anatomy.html#extension-zip).
It includes the compiled schema, translations, themes, tool helper and licenses.
`tools/release-assets.sh` stages the ZIP, `build-manifest.json` and its
`SHA256SUMS` from a clean source revision. Use `tools/pack-portable.sh` for
the independent terminal archive. CPack remains available for developers who
need a package for a chosen system prefix.

Before tagging, run the repository gate with
`GAQ_REQUIRE_ALL=1 bash tools/check.sh`, the Plasma CTest suite above and
`tools/sast.sh` with the scanners installed. To build release assets from a
clean checkout of the approved commit, run:

```sh
ELFVISION_PACKAGE_COMMIT="$(git rev-parse HEAD)" tools/pack-desktops.sh
tools/release-assets.sh
tools/pack-portable.sh
(
    cd dist
    sha256sum --check SHA256SUMS.desktop
    sha256sum --check SHA256SUMS
    sha256sum --check SHA256SUMS.portable
)
```

Record the source revision and use the matching changelog for release notes.
Attach both desktop archives and `SHA256SUMS.desktop`, the GNOME ZIP and its
provenance files, and the terminal archive and `SHA256SUMS.portable` to the
same GitHub release after review.

## Signing in to OAuth providers

The sign-in needs the provider's client id in `~/.config/gnome-ai-quota/providers.local.json`
(see [providers.example.json](../providers.example.json)). The retained directory
name preserves existing configuration after the Elfvision rename; `XDG_CONFIG_HOME`
changes its base directory. Preferences use GSettings separately; see the
[configuration locations](usage.md#local-folders).
Plasma can run client discovery from the connector's **Import OAuth client from
local tool…** action. For GNOME, use the terminal helper from an extracted
portable package or checkout and continue in Preferences. Both use the same
`tools/import-client-ids.py` implementation. The helper looks for public client
configuration in the installed AI tool. Codex
can fall back to its official public source; Antigravity checks candidate client
pairs with Google's token endpoint using a made-up authorization code. Process
output is silenced. The helper writes the configuration with mode 0600 without
printing client values. Shell and preferences
read it asynchronously with a 16 KiB streaming limit and a maximum 5-second
cancellation timer for metadata, open, and read operations. Asynchronous stream
closure follows cancellation; the complete promise has no hard 5-second deadline.
Shell callers share one read and cache the result for one minute. The nested
shell does not copy this configuration or support sign-in.

The optional per-connector harness mode reads only the exact credential sources
in ADR 0002. File reads enforce owner, private permissions, regular-file type
and a size limit; keyring reads query one declared service and refuse ambiguous
matches. Values stay transient and never enter the extension keyring. Harness
mode skips extension token refresh and will not retry an OAuth 401 with another
token; the user must renew in the source tool and choose Check now.

## Themes

A theme is a `theme.json` (see [themes.md](themes.md) for the format and
[ADR 0006](adr/0006-theming.md) for the design). All CSS lives in `lib/core/theme.template.css`. Colors, radii, borders,
shadows and fonts are tokens that `lib/core/theme.js` substitutes at compile time,
because St has no `var()`.

### Add a theme

1. Create `themes/builtin/<id>/theme.json`. The id uses lowercase letters, digits
   and dashes, and must match the folder name.
2. Give it both schemes with the eight required colors (`bg`, `surface`, `fg`,
   `muted`, `border`, `accent`, `warn`, `danger`).
3. Add its group and description to `lib/prefs/themeCatalog.js` so the picker can
   translate them, then run `tools/i18n.sh all`.
4. Run the tests. They validate and compile every built-in theme, and one of them
   asserts the exact expected slug set, so update that set when adding a theme.

To try a theme without opening Preferences:

```sh
gsettings --schemadir schemas set org.gnome.shell.extensions.gnome-ai-quota theme linear-saas
gsettings --schemadir schemas set org.gnome.shell.extensions.gnome-ai-quota color-scheme dark
```

For a theme of your own, put it in `~/.local/share/gnome-ai-quota/themes/<id>/`
instead; the picker rescans that folder whenever it opens.

### Generated themes

21 of the 22 built-in themes come from a gallery of visual styles
(`dandgabr/estilos-visuais`). `tools/gen-themes.py` reads the gallery's design
tokens, applies the reviewed per-style `AUTHORED_VARIANTS` and `AUTHORED_GEOMETRY`
definitions for both schemes, and corrects contrast to
WCAG targets (text 7:1, secondary text and status colors 4.5:1, accent 3:1) and
writes one `theme.json` per style. Reviewed effect presets come from
`tools/theme-effect-profiles.json`, independently of the gallery's executable effect
files. The generator validates that canonical source and copies each selected profile
after compiling the tokens. It rejects an invalid profile before writing output, and
exits with status 1 if a scheme still fails contrast.

Generic OKLCH derivation remains a fallback for a new unreviewed style, not the
sole definition of the shipped theme pairs. The individual sources, typography,
light/dark interpretations and acceptance criteria are in the
[theme research](temp/theme-evolution-research.md). Run
`python3 -I tools/test-theme-generation.py` for generator regressions.

```sh
python3 -I tools/gen-themes.py --styles <path to an estilos-visuais clone> \
    --out themes/builtin --only themes/v1.txt
```

`themes/v1.txt` lists the slugs. `sistema-gnome` is written by hand and the tool
does not touch it; keep its manually authored effect profile in agreement with the
canonical source. Do not edit generated JSON by hand: change the reviewed profile
source or the generator, regenerate, then review the diff. `--effect-profiles <file>`
selects an explicit canonical source for developer checks. The generator and its
profile source are development tools; shipped theme files already contain their
validated effect data.

The native evolution matrix is reproducible with:

```sh
tools/popup-evolution-check.sh light
tools/popup-evolution-check.sh dark
# A shorter targeted run:
tools/popup-evolution-check.sh dark holographic-foil-iridescent
```

It uses an isolated headless Shell, explicit synthetic connectors and a patterned
backdrop. Captures and allocation/resource metadata go to `build/popup-evolution`.
Each theme/scheme includes Off/Subtle/Full and material/transparency controls;
inspect the actual images in addition to checking allocation assertions. No real
settings or credentials are imported. Missing local font families are recorded
through the actual Pango-resolved font as well as the requested stack.

Ordinary package replacement and code rollback can be checked against private,
persistent settings with:

```sh
python3 -I tools/upgrade-preservation-check.py previous.shell-extension.zip dist/elfvision-gnome.shell-extension.zip
```

Both packages enable in fresh isolated Shell sessions. The check seeds synthetic
connector identities and preferences, compares their saved values, and verifies
that additive settings and owned data survive installation, reinstallation and
rollback. It never reads the user's settings or credential store.

Review changed character/background color pairs in both schemes, including
focused, hovered, and checked states. The current Cyberpunk light palette and
material corrections are tracked in the
[material diagnosis](temp/reviews/2026-10-08-theme-material-diagnosis.md) and
[manual regression record](temp/reviews/2026-10-08-manual-regressions.md).
Those records distinguish source changes from completed native acceptance.

## Translations

Source strings are English. Every user-visible string goes through `gettext`,
`ngettext` or `pgettext` (see [ADR 0007](adr/0007-internationalization.md)), with
named placeholders instead of concatenation.

```sh
tools/i18n.sh extract   # regenerate po/gnome-ai-quota.pot from the code
tools/i18n.sh update    # merge the template into every po/*.po
tools/i18n.sh compile   # build locale/<lang>/LC_MESSAGES/gnome-ai-quota.mo
tools/i18n.sh all       # all three
```

After `update`, new strings in `po/pt_BR.po` are empty and `msgmerge` may add
fuzzy guesses. `tools/po-fill.py` rebuilds `po/pt_BR.po` from the template: it keeps
the existing translations that are not fuzzy, adds the ones from a JSON file you
give it, and prints the msgids still untranslated.

```sh
python3 -I tools/po-fill.py new-translations.json
```

The JSON maps a msgid to its translation, or to `["singular", "plural"]` for plural
entries. To add a language, add `po/<lang>.po` (`msgmerge` can create it from the
template) and run `tools/i18n.sh compile`. The compiled `locale/` directory is not
committed.

## Logging

Diagnostics go through `lib/core/log.js` and the closed catalog in `lib/core/logEvents.js`
([ADR 0011](adr/0011-logging.md), [guide](logging.md)). To record a new failure path, add an event
to the catalog (a level, typed fields, a one-line meaning), call it with `diag.log('name', {…})`
from a service or through an injected `logger` from a pure module, and run the tests: the table in
`docs/logging.md` must be regenerated from the catalog (the structure test prints the expected rows).
Never pass an error message, an address, a path or an identifier of an account; use an enum field
and `errorName(error)`. `console.*`, `print` and `logError` are rejected by ESLint and by
`tests/structure.test.js`.

## Tools

| Script | What it does |
|---|---|
| `tools/build.sh` | Compiles the schema and the translations. Run it after changing `schemas/` or `po/`. |
| `tools/check.sh` | The checks to run before a commit (see [Tests](#tests)). |
| `tools/sast.sh` | The static analysis that CI runs, locally (see [Static analysis](#static-analysis)). |
| `tools/pack-desktops.sh` | Builds the GNOME and Plasma archives, the matching session installers and the shared checksum file. |
| `tools/pack-portable.sh` | Builds the standalone Linux terminal and service archive. |
| `tools/pack.sh` | Builds the installable zip, including the client-id helper, and fails when a runtime file is missing or a development file ships. |
| `tools/release-assets.sh` | Builds the release ZIP from the current commit and writes `dist/build-manifest.json` and `dist/SHA256SUMS`. Run on a clean checkout. |
| `tools/prefs-smoke.sh`, `tools/layout-check.sh` | Fake-controller state checks, sandboxed synthetic-service startup, and narrow/RTL/long-text checks. |
| `tools/headless-shell.sh`, `tools/nested-shell.sh` | Throwaway GNOME Shells (see [Running and checking](#running-and-checking-the-extension)). |
| `tools/i18n.sh`, `tools/po-fill.py`, `tools/check-po.py` | Translation workflow and its checks (see [Translations](#translations)). |
| `tools/gen-themes.py` | Generates the built-in themes from the style gallery (see [Themes](#themes)). |
| `tools/import-client-ids.py` | Finds the public client id of each installed AI tool, for the sign-in (see [Signing in](#signing-in-to-oauth-providers)). |
| `tools/check-secrets.py` | The secret check of the pre-commit hook and of the tests; `--all` checks every tracked file. |

## Contributing

### Making a change

1. Branch from `main`: `feat/<topic>`, `fix/<topic>`, `docs/<topic>` or `ci/<topic>`.
2. Keep one coherent piece per pull request.
3. Enable the pre-commit hook once per clone with `git config core.hooksPath .githooks`. It always runs
   `tools/check-secrets.py` (credential formats, hashes of known client ids, every value of your local
   file), also runs gitleaks when it is installed, and refuses the commit when it finds something.
4. Run `tools/check.sh` before committing, and `tools/sast.sh` when the change touches a script, a
   workflow or the Python tools.
5. For a change to the interface or to security, get a review before the pull request: a UI, a UX, a
   frontend and a security reviewer each read the change, and the findings are fixed or written down.
6. In the description, say what was checked and what only the owner can check (a lock screen, a real
   account). CI must pass before the merge.

### Adding a setting

1. Add the key to `schemas/*.gschema.xml` with a summary, a description, a default and a range or
   choices where the value is limited.
2. Put it in `RESET_KEYS` or `KEPT_KEYS` in `lib/core/defaults.js` (what Restore configuration does with it).
   A test fails until you do.
3. Run `tools/build.sh`, because some tests read the compiled schema.
4. Add the control in `prefs.js` or `lib/prefs`, with every text through `gettext`, then translate the new
   strings (see [Translations](#translations)).
5. Read the value where it is used, and re-check it there: dconf can be edited by hand.
6. Add a test and document the setting in [Usage and settings](usage.md#settings).

## Conventions

- Use English for code, identifiers, comments, project documentation, commit
  messages, issues, pull requests and source UI strings. Put Brazilian Portuguese
  translations in the GNOME or Plasma message catalog or the locale-specific
  fields in Plasma notification metadata.
- CSS classes start with `gaq-`.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/)
  (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
- Clean up in `disable()` and avoid synchronous I/O in the shell process.
- Never commit credentials. See the security note in the README.

### Complete primary readings and card shadows

`tools/layout-check.sh` checks twelve private native cases: LTR/RTL, normal and
expanded translations, enlarged fonts, and long currency in both shadow-heavy
materials. Primary value and suffix layouts must fit both the width and height
of their actors; disabling ellipsis alone does not prove complete text painting.
Header readings occupy their own rows inside the same focusable card button.

For paired shadow evidence, run the following in a private demo session:

```sh
LOG=/tmp/gaq-card-shadow.log DATA_SOURCE=demo tools/headless-shell.sh tools/demo-connectors-fixture.js \
  tools/card-shadow-probe.js sleep:8 tools/card-shadow-verify.js
python3 tools/card-shadow-image-check.py
```

The paired captures retain geometry and compare left and right strips with the
original shadow versus no shadow. Reject native criticals and failed Eval results
as well as failed pixel checks. Decoration allocation changes are coalesced into
an owned idle source, outside the parent's allocation callback. Inspection counts
that pending source; close and destroy cancel it along with animation sources.

## Reporting connector checks

The administrative reporting parsers are pure; transport adapters use fixed
HTTPS hosts, bounded pagination and keyring credentials. See [provider data and
permissions](providers.md) before adding or changing an endpoint. Never test with
a real billing credential in the automated suite. Use an empty temporary
`XDG_CONFIG_HOME` for checks to prevent local client configuration from being read.

`tools/prefs-smoke.sh connectors` checks add, rename, removal, bulk deletion and
mode isolation with synthetic identities. `tools/prefs-smoke.sh reports` checks
About, fixed report destinations, launcher failure and a disposed deletion view
in a private compositor. Report launches are intercepted, so no issue or security
advisory is created. Both fixtures are included in the broader native workflow
(`connectors` is a separate scenario; reports also runs in `all`).

GitHub loads forms from the default branch after merge. The bug form resides in
`.github/ISSUE_TEMPLATE/bug_report.yml`; the private security form resides in
`.github/VULNERABILITY_REPORT.yml`, not a public issue template.
