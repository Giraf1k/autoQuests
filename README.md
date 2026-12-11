**English** | [Русский](README.ru.md)

# AutoQuests (Vencord Userplugin)

A [Vencord](https://vencord.dev/) userplugin that automatically enrolls in and completes supported Discord Quests at a natural pace, displaying a compact progress widget above the **Friends** tab.

## Features

- **Automatic enrollment & completion:**
  - `WATCH_VIDEO` / `WATCH_VIDEO_ON_MOBILE` — 1:1 real-time video pacing with randomized progress report jitter (~10–14s).
  - `PLAY_ON_DESKTOP` — desktop game emulation with a randomized 1–3 minute session tail after reaching 100% (automatically deferred if you are already playing a real game).
  - `STREAM_ON_DESKTOP` — native-paced heartbeat reporting with a 1–3 minute session tail and clean `terminal: true` shutdown.
  - `ACHIEVEMENT_IN_ACTIVITY` (optional toggle, off by default, desktop only) — stepped background completion via `native.ts` with real client `User-Agent`, unique session `instance_id`, realistic per-step delays, session tail, and no suspicious instant OAuth token revocation.
  - `PLAY_ACTIVITY` quests are skipped.
- **Orbs reward filter (`rewardMode`):**
  - Choose between completing **Discord Orbs quests only** (default) or **all available quests**.
  - Accurately resolves both standard `orbQuantity` and Nitro `premiumOrbQuantity` via Discord's native helper.
- **Rate-limit & anti-spam safeguards:**
  - Enrolls in **one quest at a time** right before running it (no batch enrollment).
  - Randomized 25–60s cooldown between consecutive quests, 5–10 minute idle checks, and debounced `QuestsStore` reactivity.
  - Respects `HTTP 429` (`retry_after`) responses when enrolling in quests.
- **Sidebar widget & shortcuts:**
  - Built-in language switcher (`English` / `Русский`) in plugin settings.
  - Compact status card with progress bar, ETA, manual refresh button, and claim trigger.
  - Quick reward claim dialog via `Ctrl+Shift+Q` or `Alt+Q`.

> **Disclaimer:** Automating Discord Quests violates Discord's Terms of Service. Use at your own risk.

## Installation

Make sure you have a source build of [Vencord](https://docs.vencord.dev/installing/custom-plugins/) set up.

```bash
cd /path/to/Vencord/src/userplugins
git clone https://github.com/Giraf1k/autoQuests.git
# or via SSH:
# git clone git@github.com:Giraf1k/autoQuests.git
```

Build Vencord (and run `pnpm inject` if you haven't injected yet):

```bash
cd /path/to/Vencord
pnpm build --dev
```

> **Important:** Because this plugin includes `native.ts` for optional Activity quests, **fully quit Discord** (exit from the system tray / `Ctrl+Q`, not `Ctrl+R`) and launch it again after installing or updating, then enable **AutoQuests** in `Settings → Vencord → Plugins`.

## Updating

```bash
cd /path/to/Vencord/src/userplugins/autoQuests
git pull
cd /path/to/Vencord
pnpm build --dev
```

## License

[GPL-3.0-or-later](LICENSE)
