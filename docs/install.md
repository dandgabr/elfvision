# Install Elfvision

Choose the archive for the desktop session where you want to use Elfvision.
The installers run as your user and use the tools available in that session.
Keep the extracted directory if you want to use its uninstall command later.

| Session | Download |
|---|---|
| GNOME Shell 50 or 51 | `elfvision-gnome-v0.4.0.tar.gz` |
| KDE Plasma 6.4+ within the Plasma 6 series | `elfvision-kde-v0.4.0.tar.gz` |

## Requirements

| Component | What you need |
|---|---|
| Both desktops | A running graphical session with a user D-Bus session, GJS with GLib and Gio introspection, the Soup 3 and libsecret typelibs, `/usr/bin/flock` from util-linux, and standard shell, tar and checksum tools |
| GNOME | The `gnome-extensions` command and GTK 4/libadwaita introspection for Preferences. GNOME Shell 50 is declared compatible. |
| KDE Plasma | A build environment matching your installed Plasma and Qt, including Python 3, CMake 3.22+, a C++17 compiler, a build tool such as Make or Ninja, Extra CMake Modules, Plasma development files, Qt 6 Core/DBus/GUI/Quick and their development tools, KDE Frameworks 6 CoreAddons/Config/I18n/Notifications/WindowSystem, Gettext and `glib-compile-schemas` |
| Live with a managed credential | An unlocked Secret Service vault, such as GNOME Keyring or KWallet configured to provide the Secret Service API |
| Optional OAuth client discovery | Python 3. Antigravity's isolated discovery uses Bubblewrap and needs a supported local Antigravity tool. |

Package names for these prerequisites vary across distributions. The KDE
installer compiles the widget locally so its native plugin matches the Qt and
Plasma libraries on your system. Run `./install.sh --check` in the extracted
directory to verify requirements before installing. On Plasma, this includes
a CMake configuration check.

## Download and verify

Download the archive for your session and `SHA256SUMS.desktop` from
[GitHub Releases](https://github.com/dandgabr/elfvision/releases). Open a terminal
in their download directory. Verify the selected file using GNU Coreutils:

```sh
sha256sum --check --ignore-missing SHA256SUMS.desktop
```

Confirm that your archive is listed as `OK`. The checksum file also lists
the archive for the other desktop, which you can skip downloading.

## GNOME Shell

```sh
tar -xzf elfvision-gnome-v0.4.0.tar.gz
cd elfvision-gnome-v0.4.0
./install.sh --check
./install.sh
```

The installer uses `gnome-extensions` to install and enable Elfvision. If the
extension is missing or disabled afterward, sign out and back in, then enable
it in the **Extensions** app or use the following commands:

```sh
gnome-extensions enable gnome-ai-quota@dandgabr.github.io
gnome-extensions prefs gnome-ai-quota@dandgabr.github.io
```

The original extension ID is retained so upgrades reuse your GNOME settings.
Once a Live profile exists, the enabled extension starts the monitor at login.
The standard extension ZIP includes the same startup behavior.

### Standard GNOME extension ZIP

If you prefer GNOME's native package, download
`elfvision-gnome.shell-extension.zip`, `build-manifest.json` and `SHA256SUMS`
from the release.
Run the following commands, then sign out and back in before enabling Elfvision.

```sh
sha256sum --check SHA256SUMS
gnome-extensions install --force elfvision-gnome.shell-extension.zip
```

The release's `build-manifest.json` records the source commit used to produce the ZIP.

## KDE Plasma

```sh
tar -xzf elfvision-kde-v0.4.0.tar.gz
cd elfvision-kde-v0.4.0
./install.sh --check
./install.sh
```

The installer uses the user data directory `~/.local/share/elfvision/plasma`
and creates `plasma-workspace/env/elfvision.sh` under your configuration
directory to load the native plugin. It also enables the `elfvision.service`
user unit for the graphical session. Sign out and back in to apply these
changes. Right-click your panel, enter edit mode, choose **Add Widgets** and add
**Elfvision**. Open **Configure Elfvision → Accounts** to set up your profile.

If you previously created your own `elfvision.service`, the installer preserves
it. To switch to the packaged unit, disable the custom unit, move its file
outside the systemd user directory, then rerun the installer.

If you previously installed a Plasma source build, remove that build using its
original installation method before switching. Remove any startup entry you
added for its plugin path so Plasma loads the packaged widget.

## First run and upgrades

- Follow the [Demo tutorial](usage.md#try-demo-first) to preview fictional quotas
  before connecting an account.
- If you are upgrading from a legacy GNOME collector, disable it and close its
  Preferences in every login session. Follow [Import an older GNOME profile](usage.md#import-an-older-gnome-profile)
  after installation.
- For a regular update, stop the Elfvision monitor, close its configuration
  window and run the new installer from its freshly extracted directory. Sign
  out and back in to load the updated code. Live resumes with the existing
  profile and vault bindings when **Start Live monitoring at login** is enabled.
  If the vault starts locked, the monitor retries after it becomes available.
- On KDE Plasma, a system upgrade to a new Qt minor version (for example Qt 6.11
  to 6.12) breaks the private QML ABI (`Qt_6.x_PRIVATE_API`) of the previously
  compiled native plugin, and Plasma reports an invalid package or missing
  library version. Re-run `./install.sh` from the extracted KDE archive (or
  rebuild and reinstall your source build against the updated Qt and Plasma
  development packages), then restart Plasma (`systemctl --user restart
  plasma-plasmashell.service`) or sign out and back in.

OpenRouter and Cursor are unavailable in this version. Existing records and vault
bindings stay in the profile and do not count against the active connector
limit. If you may downgrade, keep a copy of the profile from before upgrading.
Older builds cannot load a profile with more than 32 total connectors per mode.

## Uninstall

Stop collection from account settings first. Remove the Plasma widget from
your panel or disable Elfvision in GNOME Extensions. In the matching
extracted directory, run:

```sh
./install.sh --uninstall
```

For the standalone GNOME ZIP, use
`gnome-extensions uninstall gnome-ai-quota@dandgabr.github.io`. Sign out and
back in to unload any desktop code still in memory. The portable profile and
vault data stay available for other clients. See [Remove accounts or uninstall](usage.md#remove-accounts-or-uninstall)
if you also want to delete Elfvision-managed credentials.

## Build from source

Use the [development setup](development.md#setup) for the target desktop.
Run `tools/pack-desktops.sh` from the repository root to create both installer
archives and `SHA256SUMS.desktop` under `dist/`. The
[development packaging guide](development.md#package) also covers the standard
GNOME ZIP, native Plasma builds and the portable terminal package.
