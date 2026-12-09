# 0001. GNOME integration stack and repository conventions

Status: accepted; GNOME-specific stack scope clarified for Elfvision on 2026-10-08

## Context

A GNOME Shell panel extension runs inside the `gnome-shell` process, is written in
GJS and draws with St and Clutter. GTK 4 cannot draw in the panel; it appears only
in the preferences window, which runs in a separate process. A native library loaded
into the shell is discouraged, and a crash in it takes the whole session down.

## Decision

The GJS, St/Clutter, GTK and GNOME Shell choices below govern Elfvision's GNOME
integration. KDE Plasma uses a native Qt/QML applet and the shared
[configuration service](../configuration.md). English source text and the
project license apply across integrations. Existing GNOME installation and storage identifiers remain
stable during the rename so account data and upgrades retain their identity.

- **GJS only**, as ES modules, with no JavaScript compilation step.
  `tools/build.sh` compiles schemas and translation catalogs.
- Preferences use GTK 4 and libadwaita (`prefs.js`).
- Plain JavaScript with JSDoc types where they help.
- Target: GNOME Shell 50 and 51; GNOME Shell 50 is declared compatible but has not been tested.
- **English** is the source language for code, identifiers, comments,
  documentation, commit messages, issues, pull requests and the interface.
  Brazilian Portuguese translations live in the GNOME and Plasma message
  catalogs and the locale-specific fields in Plasma notification metadata.
- CSS classes start with `gaq-`. The extension uuid is
  `gnome-ai-quota@dandgabr.github.io` and user directories use `gnome-ai-quota`.
- License: [AGPL-3.0](../../LICENSE).

## Consequences

- Installing is linking or copying the folder after `tools/build.sh`, which
  compiles the schema and the translations.
- The `msgid` strings in code are English; translations are catalog entries.
- Reload cycles use the nested shell (`tools/nested-shell.sh`).
- The project is not published to extensions.gnome.org (ADR 0003), so the review
  rules of that site do not bind it. They are still followed as good practice:
  clean up in `disable()` and avoid synchronous I/O.
