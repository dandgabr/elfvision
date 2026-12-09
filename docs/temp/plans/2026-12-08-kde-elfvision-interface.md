# Elfvision Plasma Interface Implementation Plan

> **For agentic workers:** Use subagent-driven-development or executing-plans. Verify each step before integration.

**Goal.** Bring the GNOME Elfvision reading hierarchy to KDE Plasma and install a tested local build.

**Architecture.** Keep the shared Configuration v1 service. Present its snapshots as compact indicators and expandable native Plasma cards. Organize settings around accounts, alerts and appearance. Preserve specific safe credential states across desktop views and avoid redundant single-window details.

**Design.** Follow the approved GNOME reference and KDE prototype from the UX and UI review. Keep one headline metric per account, disclose supporting details, preserve stable order and show status-specific actions.

- [x] Establish focused regression evidence for decision rules and settings behavior.
- [x] Implement and exercise the compact indicator, account cards, timestamp, status, refresh and recovery actions.
- [x] Simplify settings, separate Demo, and tune GNOME detail and credential copy.
- [x] Build, run KDE and shared integration checks, and review the coherent proposed commit.
- [x] Commit the UI and the pending dependencies needed to build it, excluding unrelated local work. Install at the existing user prefix and verify Plasma discovery and service mode.

Commit `ee5952a`. Strict repository gate exited 0 with 661 unit tests. KDE CTest passed all four checks. The installed Plasma plugin passed its own smoke test. The current session loaded the plugin and resumed Live.
