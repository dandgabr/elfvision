# Usage and settings

The GNOME Shell extension and KDE Plasma widget use one local configuration
service. Follow the [installation guide](install.md) to install or update
either desktop integration.

## Try Demo first

1. In GNOME open **Preferences → Account setup** and press **Configure** in
   **Local service**. In Plasma right-click Elfvision and choose
   **Configure Elfvision → Accounts → Start configuration service**.
2. Start the Demo monitor. In GNOME use the **Start Demo monitor** row. In Plasma
   find **Start Demo monitor** under **Demo settings**.
3. Open Elfvision from the panel. Expand a provider card to check its windows
   and reset times. Select **Refresh** to update the fictional readings.
4. In GNOME use **General → Top bar** and **Popup** to adjust the display.
   In Plasma right-click and choose **Items in the panel…**, or open **Quota
   window** in widget settings. Select the Demo account list when editing
   mode-specific choices.
5. Return to account settings to stop Demo. To edit the sample accounts or
   scenario, create a profile and select the Demo account settings.

Demo uses fictional data and does not require a provider account, browser or vault.

## Reading the top bar

In GNOME, each top-bar item represents one connector. It shows the provider icon, the highest used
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

### Plasma panel and quota window

The Plasma panel can show several accounts at a glance. Right-click the widget
and choose **Items in the panel…** to set the maximum, pick accounts, and reorder
them without opening the quota window. The `+N` label counts other active
accounts. **Quota window** controls card order, visibility, and sizing. Session
appears before Week when both are available. The window labels the last reading
when collection is unavailable.

**Appearance** offers the Plasma theme and Elfvision themes, materials,
transparency, effects, and an optional installation of suggested fonts. Use the
light and dark preview to check a theme before applying it. **Subtle** shows
static textures and optical details. **Full** also animates compatible themes when Plasma animations are on.
The Organic theme displays falling leaves.
**Off** keeps the selected material. Frosted glass uses KWin's Blur effect and
falls back to decorative glass when blur is unavailable.

The widget follows the Plasma session language and regional formats. **Alerts**
contains a separate Plasma notification switch and a test action. **Help and reset**
can restore presentation defaults for the current widget.

Plasma reads local theme files from the same user theme folder as GNOME.
Use **Reload themes** after editing a file. Local theme declarations use
static surfaces. Font installation uses the reviewed Elfvision manifest and
may require reopening the Plasma session before the new fonts appear.

| GNOME Preferences | Plasma widget settings |
|---|---|
| ![Display and alert preferences in GNOME](assets/screenshots/gnome-settings.png) | ![Appearance settings in Plasma with an Organic theme preview](assets/screenshots/kde-settings.png) |

Open **Preferences → Account setup** in GNOME or **Configure Elfvision → Accounts**
in Plasma. You can also open GNOME Preferences using
`gnome-extensions prefs gnome-ai-quota@dandgabr.github.io`.

### Connect a Live account

1. Start the configuration service. The settings window checks whether it is
   already running.
2. Choose **Create profile** to set up a new profile, or
   [import an older GNOME profile](#import-an-older-gnome-profile).
3. Select the Live account list and choose **Add account**, then select a
   provider. If you add several accounts for the same provider, give each
   connector a distinctive label. For OpenAI API, Anthropic API and Google AI
   Studio, the setup shows the required credentials and links to the provider's
   settings alongside the current step.
4. Set the API key, use one of the [OAuth options](#oauth-and-local-tool-options)
   or link an existing vault credential. If the browser cannot return to Elfvision
   on its own, enter the requested callback address or authorization code in the
   open sign-in dialog.
5. Select **Start Live monitor**. If Demo is running, choose the option to
   switch to Live. Open Elfvision from the panel and request a refresh.

Live monitoring starts at graphical login for an existing profile by default.
Change **Start Live monitoring at login** in **Accounts** to control future
logins. **Stop monitor** stops the current monitor and leaves the service
available for configuration. Start Demo manually from **Accounts**. Use
`elfvision configure-service` to start an idle service from a terminal, or
`elfvision serve` and `elfvision --demo serve` to start a monitor. If the
configuration service is already running, start collection from its settings.

### OAuth and local tool options

| What you want to do | Where to do it |
|---|---|
| Set up a browser sign-in with OAuth client details you already have | In GNOME choose **Configure OAuth client** on the connector. In Plasma choose **Enter OAuth client details…** in the account menu. After saving, connect in your browser. |
| Get the OAuth application details from a supported installed tool | In Plasma choose **Import OAuth client from local tool…**. From a checkout or the extracted portable terminal package you can also run `python3 -I tools/import-client-ids.py PROVIDER`, then return to the desktop to connect with the browser. |
| Use the tool's current sign-in | Choose **Use tool credential** in GNOME or **Use read-only tool credential** in Plasma. The installed tool manages sign-in and renewal. If the credential expires, sign in again there and refresh Elfvision. |
| Reuse a credential previously saved by Elfvision for this account | Choose **Bind to vault** in GNOME or **Link existing vault credential** in Plasma. Select the vault with the saved credential. A `credential_missing` result means the selected vault has no saved Elfvision credential for that account. |
| Rebuild a missing account list | Use **Recover accounts** to restore records from Elfvision's vault metadata. Link the corresponding credentials afterward. |

OAuth client import saves the application's client ID and any required client
secret for browser authorization. The read-only option uses the local tool's
current credential independently of that setup. See the [provider access conditions](../README.md#provider-access-and-consent)
before proceeding.

### Import an older GNOME profile

1. Disable the legacy collecting extension in every GNOME session and close
   its Preferences. Keep the previous ZIP if you might need to roll back.
2. With the current Elfvision installed, open account settings and start the
   configuration service. In GNOME use **Import the legacy GNOME profile**.
   In Plasma choose **Import GNOME profile**. The import needs access to the
   existing GNOME configuration schema.
3. Check the imported IDs, order, pauses, consent and alert rules. Use
   **Bind to vault** in GNOME or **Link existing vault credential** in Plasma
   for each existing managed credential. Reconnect accounts whose credential
   is unavailable. Start the Live monitor after checking the account list.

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
Plasma stores its indicator, quota window and theme choices per widget. The
following table describes the GNOME extension settings.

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
On Plasma, use the desktop notification switch in **Alerts** and send a test
notification there. In GNOME, **Reload alert rules** discards the unfinished draft and loads the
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
before [uninstalling the desktop package](install.md#uninstall).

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
| Custom themes and suggested fonts | `~/.local/share/gnome-ai-quota/themes/`, `~/.local/share/fonts/gnome-ai-quota/` |
| GNOME local settings | GSettings under `/org/gnome/shell/extensions/gnome-ai-quota/` |
| Plasma widget presentation | This widget instance in Plasma's applet settings |

The profile locator retains the canonical profile when a program starts with
a different `XDG_CONFIG_HOME`. See the
[configuration service architecture](configuration.md) for storage and lease
details.

## Provider capabilities and reporting

See [Providers](providers.md) for API permissions, monetary semantics and supported
endpoints. Connection icons distinguish API keys from OAuth 2. To add configured
model limits to an OpenAI API account, open its settings and enter its OpenAI
project ID. Clear the field to return to organization spending alone. To track
Gemini quotas, add **Google AI Studio** in the Plasma or GNOME Accounts page and
follow the guided Google Cloud setup. Demo includes synthetic templates for the
supported providers.

The theme picker describes each validated built-in theme's default background.
Its transparency icon names the default material; its effects icon names motion
and static decoration and explains which Effects mode displays them. Compatible
material overrides and interaction-only transitions do not qualify for icons.
Current settings do not change the description of the theme's defaults; custom
themes do not acquire built-in effect permissions.

Find project and reporting links in GNOME **General → About** or Plasma
**Help and reset**. Reports open in your browser for review and submission.
The links send no diagnostics or account data. Use public issues for bugs
and the [private GitHub security channel](../SECURITY.md) for vulnerabilities.
