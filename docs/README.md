# Documentation

Start with the [Elfvision README](../README.md) for desktop integration status,
installation, providers and account setup. These guides cover the GNOME Shell
and KDE Plasma integrations and their shared Linux service.

| Document | Purpose |
|---|---|
| [Usage and settings](usage.md#settings) | Setup, Live and Demo accounts, alerts, vaults and local data |
| [Configuration v1 API](contracts/configuration-v1.md) | D-Bus wire contract, document fields, actions, asynchronous operations, and private input |
| [Configuration service architecture](configuration.md) | Components, ownership, credential handling, packages, and verification |
| [Providers](providers.md) | Supported endpoints, authentication permissions, monetary semantics and unavailable data |
| [Themes](themes.md) | Custom theme format, tokens, validation and native effect profiles |
| [Development](development.md) | Build, package, test, try changes in isolated shells, add themes or translations and contribute |
| [Pitfalls](pitfalls.md) | GNOME widget, layout and lifecycle problems to avoid while developing |
| [Logging](logging.md) | Reading the diagnostic journal, the level and every event |
| [Changelog](../CHANGELOG.md) | What changed in each release |
| [Security policy](../SECURITY.md) | Supported builds and private reporting |
| [Architecture decisions](adr/README.md) | Why the code is shaped the way it is |

Internal design records are indexed under [ADRs](adr/README.md). Plans and review
evidence live under `temp/`; those records distinguish completed automated checks
from outstanding real-account and human observations.
Historical snapshots retain the former Gnome AI Quota name and original version
claims. Current product documentation and links use Elfvision.
