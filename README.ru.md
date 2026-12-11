[English](README.md) | **Русский**

# AutoQuests (Vencord Userplugin)

Плагин для [Vencord](https://vencord.dev/), который автоматически принимает и выполняет поддерживаемые Discord Quests в безопасном темпе и отображает компактный виджет прогресса над кнопкой **Друзья**.

## Возможности

- **Отдельные переключатели по типам квестов и наградам в настройках:**
  - **Skip Non-Orbs Rewards** (`skipNonOrbsRewards`, включён по умолчанию) — пропускать декорации/рамки и выполнять только квесты с наградой Discord Orbs (учитывает `orbQuantity` и Nitro-бонус `premiumOrbQuantity`).
  - **Complete Video Quests** (`completeVideoQuests`) — `WATCH_VIDEO` / `WATCH_VIDEO_ON_MOBILE` в реальном времени 1:1 с jitter (~10–14с).
  - **Complete Game Quests** (`completeGameQuests`) — `PLAY_ON_DESKTOP` / `STREAM_ON_DESKTOP` с «хвостом» сессии 1–3 минуты (откладывается, если запущена реальная игра).
  - **Complete Activity Quests** (`completeActivityQuests`, выключен по умолчанию, только десктоп) — фоновое пошаговое выполнение `ACHIEVEMENT_IN_ACTIVITY` через `native.ts` с реальным `User-Agent`, уникальным `instance_id`, реалистичными паузами, хвостом сессии и отложенным автоудалением временного OAuth-токена (через 20–45 минут, сохраняется при перезапуске).
  - Квесты `PLAY_ACTIVITY` пропускаются.
- **Защита от спама и rate limit:**
  - Принимает **только один квест** непосредственно перед его выполнением (без пачечного `enroll`).
  - Случайная пауза 25–60 секунд между последовательными квестами и 5–10 минут между фоновыми проверками.
  - Обработка `HTTP 429` (`retry_after`) при принятии квестов с автоматической паузой.
- **Удобный интерфейс:**
  - Переключение языка интерфейса в настройках (`English` / `Русский`).
  - Карточка статуса и прогресс-бар в боковой панели над пунктом «Друзья».
  - Уведомления о готовых наградах и быстрое открытие подтверждения по `Ctrl+Shift+Q` или `Alt+Q`.

> **Важно:** Использование модификаций для автоматизации Discord Quests нарушает правила Discord и осуществляется на ваш страх и риск.

## Установка на новом компьютере

Предполагается, что у вас уже склонирован и настроен [Vencord](https://docs.vencord.dev/installing/custom-plugins/) из исходников.

```bash
cd /путь/к/Vencord/src/userplugins
git clone https://github.com/Giraf1k/autoQuests.git
# или по SSH:
# git clone git@github.com:Giraf1k/autoQuests.git
```

Затем соберите Vencord (при необходимости выполните `pnpm inject`):

```bash
cd /путь/к/Vencord
pnpm build --dev
```

> **Важно:** Плагин содержит `native.ts` (для опциональных Activity-квестов). После установки или обновления **полностью закройте Discord** (выйдите из системного трея / `Ctrl+Q`, а не `Ctrl+R`) и запустите его заново, затем включите **AutoQuests** в `Настройки → Vencord → Plugins`.

## Обновление

```bash
cd /путь/к/Vencord/src/userplugins/autoQuests
git pull
cd /путь/к/Vencord
pnpm build --dev
```

## Лицензия

[GPL-3.0-or-later](LICENSE)
