**English** | [Русский](README.ru.md)

# AutoQuests (Vencord Userplugin)

A [Vencord](https://vencord.dev/) userplugin that automatically enrolls in and completes supported Discord Quests at a natural pace, displaying a compact progress widget above the **Friends** tab.

## Features

- **Automatic enrollment & completion:**
  - `WATCH_VIDEO` / `WATCH_VIDEO_ON_MOBILE` — 1:1 real-time video pacing with randomized progress report jitter (~10–14s).
  - `PLAY_ON_DESKTOP` — desktop game emulation with a randomized 1–3 minute session tail after reaching 100%.
  - `STREAM_ON_DESKTOP` — native-paced heartbeat reporting with a 1–3 minute session tail and clean `terminal: true` shutdown.
  - Activity quests (`PLAY_ACTIVITY`) are automatically skipped.
- **Orbs reward filter (`rewardMode`):**
  - Choose between completing **Discord Orbs quests only** (default) or **all available quests**.
  - Accurately resolves both standard `orbQuantity` and Nitro `premiumOrbQuantity` via Discord's native helper.
- **Rate-limit & anti-spam safeguards:**
  - Randomized 5–10 minute background check intervals and debounced `QuestsStore` reactivity.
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
git clone git@github.com:Giraf1k/autoQuests.git
# or via HTTPS:
# git clone https://github.com/Giraf1k/autoQuests.git
```

Build Vencord (and run `pnpm inject` if you haven't injected yet):

```bash
cd /path/to/Vencord
pnpm build --dev
```

Restart Discord and enable **AutoQuests** in `Settings → Vencord → Plugins`.

## Updating

```bash
cd /path/to/Vencord/src/userplugins/autoQuests
git pull
cd /path/to/Vencord
pnpm build --dev
```

## License

[GPL-3.0-or-later](LICENSE)
