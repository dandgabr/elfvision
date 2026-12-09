# Usage and settings

Elfvision's GNOME Shell extension and KDE Plasma applet share one local
configuration service. See [Getting started](../README.md#getting-started) for
installation. The top-bar and theme controls described below are specific to
GNOME.

## Reading the top bar

Each item represents one connector. It shows the provider icon, the highest used
percentage among that connector's quota windows (by default; **General → Top bar → Main metric** can pin the session or week window), a window suffix (`5h`, `W` or
`M`) and a small progress bar. Monetary connectors show the reported amount;
progress bars appear only when a cap is known. Hover for
the state and time until reset. Color has a matching symbol:

| Mark | Meaning |
|---|---|
| `▲` | Warning: at least 80% used by default |
| `!` in a bordered pill | Critical: at least 95% used by default |
| `~` | Data is stale |
| `⚠` | Fetch or account problem |

Click the indicator to see a separate card for each connected account. The
provider name and local connector label distinguish accounts; quotas are never
combined. Each card shows the available plan,
state, usage windows, progress bars and reset times. The pacing tick marks the usage
expected at an even rate across the window; it is a guide, not a prediction.

The bar prioritizes connectors that need attention. The popup uses one list in the
order chosen under **General → Popup → Connector order and visibility**. Cards
hidden there still update, notify and may appear in the bar. Resume paused
connectors from the account setup page. Use **?** for the indicator legend,
**Refresh** to request fresh data and **Preferences** to change settings.

## Settings

The Plasma panel can show several accounts at a glance. Right-click the widget
and choose **Items in the panel…** to set the maximum, pick accounts, and reorder
them without opening the quota window. The `+N` label counts other active
accounts. **Quota window** controls card order, visibility, and sizing. Session
appears before Week when both are available. The window labels the last reading
when collection is unavailable.

**Appearance** offers the Plasma theme and Elfvision themes, materials,
transparency, effects, and an optional installation of suggested fonts. Use the
light and dark preview to check a theme before applying it. **Subtle** shows
static textures and optical details. **Full** also animates compatible themes,
such as falling leaves in Organic and Solarpunk, when Plasma animations are on.
**Off** keeps the selected material. Frosted glass uses KWin's Blur effect and
falls back to decorative glass when blur is unavailable.

The widget follows the Plasma session language and regional formats. **Alerts**
contains a separate Plasma notification switch and a test action. **Help and reset**
can restore presentation defaults for the current widget.

Plasma reads local theme files from the same user theme folder as GNOME.
Use **Reload themes** after editing a file. Local theme declarations use
static surfaces. Font installation uses the reviewed Elfvision manifest and
may require reopening the Plasma session before the new fonts appear.

Open **Preferences → Account setup** in GNOME or **Configure Elfvision** in the
Plasma widget menu. On GNOME, you can also open Preferences with
`gnome-extensions prefs gnome-ai-quota@dandgabr.github.io`.

1. Start the configuration service from the settings window. Merely opening the
   window checks whether the service is running.
2. Choose **Create profile** for a new installation, or import the legacy GNOME
   settings. Disable the old collecting extension in every session before
   migrating. The migration keeps existing account identities, pauses, order,
   consent and alert settings.
3. In the Live accounts section, choose **Add account** and select a provider.
   Rename the connector if you have several accounts with the same provider.
4. Set the API key, connect through your browser, or bind an existing
   credential. For OAuth, configure the provider's OAuth client when prompted.
   When the browser cannot return to Elfvision on its own, use the sign-in
   dialog to submit the callback or authorization code.
5. Start the Live monitor. The service can also start Demo with built-in
   fictional accounts. Stop the monitor when you want collection to end.

In Plasma, the account menu includes **Enter OAuth client details…** and
**Import OAuth client from local tool…** for supported OAuth providers.
Both set up the OAuth application details for a separate Elfvision sign-in.
**Use read-only tool credential** uses the current tool session and leaves its
renewal to the tool. **Link existing vault credential** reconnects an Elfvision
entry already saved for the same account. **Recover accounts** restores missing
account entries from vault metadata so you can link their credentials afterward.

The service remains available for configuration when the monitor is stopped.
You can also start an idle service with `elfvision configure-service`, or start
it with a running monitor using `elfvision serve` or `elfvision --demo serve`.
When a configuration service is already running, start collection from that
service's settings window.

### Accounts and vaults

| Action | Behavior |
|---|---|
| Add, rename and reorder | The connector ID stays fixed when its display name or position changes. Multiple connectors can use the same provider. |
| Pause and resume | Pause stops collection for the connector and keeps its credential. Resume restarts it. |
| Bind or move a credential | Pick a vault. A move verifies the destination before publishing the new binding. After publication, choose whether to delete the original credential or keep it and finish the move. Cancel an unfinished transfer from the connector's actions. |
| Recover accounts | Restores missing records from identity metadata in the vault. Bind existing credentials afterward. |
| Borrow a local-tool credential | Available for providers with a supported local source. The tool continues to manage renewal. |
| Remove accounts | Confirm the individual or bulk operation. Live removal acts on configured connectors and their managed credentials. A partially successful bulk operation leaves its completed removals in place. |
| Configure Demo | Add fictional accounts or change their connection state, order and scenario. The initial examples appear for untouched profiles. Explicitly removed examples stay removed. |

The configuration service reports related problems in the settings window.
When another client updates the profile, reload the current account state
before repeating an edit that was opened against the previous revision.
For a locked vault, unlock it and retry. For an outdated binding, choose an
existing credential in the correct vault.

### Verify a Live connector

Start with one connector in the desktop and vault you normally use. If the
account already has a saved credential, try binding it before signing in again.
Choose an account you are allowed to use with the selected provider integration.

1. Confirm that the correct account label and provider appear in Live settings.
2. Bind the existing credential, enter the API key in the masked field, or
   complete browser sign-in. Use one authentication path per connector.
3. Start Live and request a refresh. Check the connector's status, the freshness
   and the quota windows or costs the provider makes available.
4. Pause and resume tracking. Check that the existing credential still works
   and that other configured connectors continue updating.
5. Stop and start the monitor. Check that the connector and its vault binding
   remain available after restart.

For a bug report, record the desktop, provider, authentication path, step, and
visible error or connection state. Keep API keys, browser callback URLs, account
identifiers and OAuth client secrets out of the report. Vault moves and deletions
are separate operations. Exercise them with a disposable account or vault item.

### Display settings

Color scheme and clock format follow explicitly saved values in the shared
profile. When an older profile lacks either value, GNOME keeps its local
choice. Start the configuration service to edit the shared controls.
The GNOME popup layout, theme and panel controls use the extension's own
settings.

| Page and group | Option | What it does |
|---|---|---|
| General, Top bar | Position | Puts the items in the left, center or right box of the panel. Default: right. |
| General, Top bar | Providers on the bar | Shows up to this many connector items, from 1 to 5, prioritizing those that need attention. Two accounts with the same provider take two slots. Default: 3. |
| General, Top bar | Connectors on the bar | Choose which connectors take the slots. Automatic (default) shows the most used ones; a chosen list shows those, and if more are chosen than there are slots the first in the list win. A choice that shows nothing falls back to automatic. |
| General, Top bar | Main metric | Which window the bar number shows: Most used (default), Session or Week. If a service has no such window, the other one is shown. Warning and critical states still follow the most used window. |
| General, Popup | Main metric | The same choice for the headline number of each card. Rows inside a card always run from the shortest window to the longest. |
| General, Top bar | Compact mode | Automatic shrinks the bar only when space runs out; always compact drops the `%` and the suffix; never compact hides providers instead. |
| General, Colors and theme | Light or dark | Follows the system, or forces light or dark for the popup. The top bar is always dark. |
| General, Colors and theme | Theme | Opens the theme picker. Default: System (GNOME). |
| General, Colors and theme | Your themes | Opens the folder for your own themes. |
| GSettings | `log-level` | Controls diagnostic messages in the journal. See [Logging](logging.md). |
| General, Suggested fonts | Install suggested fonts… | Reviews pinned, licensed fonts used by all built-in themes before an optional download. When Preferences opens, the row reports how many suggested font files this user already has and offers **Check again**, which re-reads Fontconfig and the Shell without downloading anything that is already installed. The expanded coverage list shows, for each theme, where each font comes from (user or system), a fallback in use, a family that is missing, or a system font that is not part of the suggested set (shown with its generic fallback). Cancel is the default; theme selection never installs fonts. |
| General, Colors and theme | Effects | Off stops motion and textures while preserving the selected material. Subtle allows short interactions and static decoration; Full permits compatible ambient motion. Default: Subtle. System animation settings take precedence. |
| General, Colors and theme | Transparency | Allows transparent backgrounds. Off keeps reading surfaces and backgrounds opaque. Default: on. |
| General, Colors and theme | Material | Follows the theme or selects Translucent, Decorative glass, or Frosted glass where supported by the built-in theme. Turn Transparency off for an opaque background. Default: follow the theme. |
| General, Popup | Clock | Follows the GNOME clock setting, or forces 12 or 24 hours for reset times. |
| General, Popup | Automatic width / Popup width | Automatic starts at 420 logical pixels. Turn it off to choose a width. The monitor clamps the displayed size without rewriting the requested value. |
| General, Popup | Automatic height / Maximum popup height | Automatic limits the whole popup to 70% of the current monitor's work area. A custom limit includes the footer and native chrome; a short list may use less height. |
| General, Popup | Connector order and visibility | Show/hide cards and move them up/down. These choices are separate for Live and Demo; hiding never pauses collection, alerts or panel eligibility. New connectors append to the order. |
| General, Popup | Time until reset | Writes the countdown as `1h 20min` or `1h20`. |
| General, Popup | Open cards that need attention | Opens cards in a warning, critical or error state on their own. A card you open or close by hand keeps that choice until its state changes. |
| General, Advanced | Data source | Selects the data shown by the GNOME panel. Start and stop collection in Account setup. |
| General, About | About | Shows the version, the license and project links. |
| General, Notifications | Show desktop notifications | Enables presentation of service alerts on GNOME. |
| General, Notifications | Send a test notification | Checks banner delivery and Do Not Disturb. |
| Alerts | Session, week, month, credits | Set critical and optional warning thresholds. The warning must be below the critical threshold. |
| Alerts | Connection alerts, rearm margin, publish monitor alerts | Configure connection warnings, usage reduction needed to rearm a threshold, and alert publication to terminal and desktop clients. |

Custom size controls start at 320 pixels wide and 240 pixels high. The runtime
also keeps space for measured native chrome and at least 40 pixels of scrolling
content, subject to the monitor's available space. This prevents unusably small
saved values from hiding the controls; it never rewrites the saved preference.

## Notifications

Enable **Publish monitor alerts** in the shared Alerts settings to make
service alerts available to clients. The GNOME switch **Show desktop
notifications** controls whether the extension presents those events as banners.
In GNOME, **Reload alert rules** discards the unfinished draft and loads the
latest rules when another client changed them during editing.

The extension sends a system notification when a quota reaches its threshold (95% by default, set
separately for the 5-hour, weekly, monthly and credit quotas) and when an account is rejected or its
data stops arriving. The rules keep it quiet:

- Each enabled warning/critical level notifies once on crossing. A jump over both sends only critical; a later critical crossing can follow a warning. Each level rearms after usage falls 3 points below its threshold or the quota resets. Existing high values, migrated records and configuration changes establish a quiet baseline. Warning notices are opt-in; existing critical thresholds and notification choices are preserved.
- At most three quota notifications are sent an hour. The rest become one "several quotas need
  attention".
- A rejected sign-in notifies after ten minutes. Missing data notifies after at least fifteen minutes
  and three poll intervals. Each problem notifies once, and never for a provider you stopped tracking
  or for a locked keyring. After the computer wakes up, the connection alert stays quiet for 90 seconds.
- The text is fixed and translated: the trusted provider name, the window, the percentage, and the time to
  reset. It omits local connector labels, account identities, plans, and errors.
  Crossing/outage state is independent per connector; a notification action opens
  that connector's account or the popup.
- Do Not Disturb holds the banner, and the notification waits in the list. The **Send a test
  notification** button on the Notifications page lets you check this.

## Lock screen and suspend

GNOME disables the extension while the screen is locked. Notifications do not arrive
then, and an unread extension notification can disappear when you unlock. A quota
that crossed its threshold while locked is checked after unlocking. The indicator
and popup continue to show the current state. Connection alerts wait 90 seconds
after resume to allow networking to recover.

## Remove accounts or uninstall

Use **Remove account** in the selected connector's settings, or the bulk
removal command where available. Pausing leaves credentials available to
resume collection. Removing a Live account removes its local managed
credential association. To revoke remote access, use the provider's own
account settings. A borrowed credential stays under the provider tool's control.

Removing the applet or extension leaves the portable profile and vault entries
available for another client. If you want to remove those accounts, use the
account setup actions first while Elfvision is still installed. Stop collection
before uninstalling the desktop package.

## Local folders

The table assumes the default XDG directories. On GNOME the existing UUID
`gnome-ai-quota@dandgabr.github.io` and schema
`org.gnome.shell.extensions.gnome-ai-quota` are preserved.

| Content | Default location |
|---|---|
| Portable connector, alert and appearance profile | `~/.config/elfvision/profile.json` |
| Profile location and process lease | `~/.local/state/elfvision/profile-location.json`, `profile.lock` |
| Last known Live or Demo readings and alert state | `~/.cache/elfvision/live/<profile>/snapshots.json`, `~/.cache/elfvision/demo/default/snapshots.json`, with `alerts.json` alongside |
| OAuth client configuration | `~/.config/gnome-ai-quota/providers.local.json`, a private file that may contain a provider client secret |
| Account keys and OAuth tokens | The selected Secret Service vault |
| GNOME custom themes and fonts | `~/.local/share/gnome-ai-quota/themes/`, `~/.local/share/fonts/gnome-ai-quota/` |
| GNOME local settings | GSettings under `/org/gnome/shell/extensions/gnome-ai-quota/` |

The profile locator retains the canonical profile when a program starts with
a different `XDG_CONFIG_HOME`. See the
[configuration service architecture](configuration.md) for storage and lease
details.

## Provider capabilities and reporting

See [Providers](providers.md) for API permissions, monetary semantics and supported
endpoints. Connection icons distinguish API keys from OAuth 2. Gemini and Z.ai
are deferred to future versions and do not appear in the provider selector. Demo includes synthetic templates for all listed
providers; every demo connector is removable.

The theme picker describes each validated built-in theme's default background.
Its transparency icon names the default material; its effects icon names motion
and static decoration and explains which Effects mode displays them. Compatible
material overrides and interaction-only transitions do not qualify for icons.
Current settings do not change the description of the theme's defaults; custom
themes do not acquire built-in effect permissions.

General contains About, the Daniel G. Araujo GitHub link, Report a bug and Report a
vulnerability. Reports open in your browser for review and submission; no logs,
credentials or account configuration are collected automatically. Bugs use public
issues; vulnerabilities use the private GitHub security channel.
