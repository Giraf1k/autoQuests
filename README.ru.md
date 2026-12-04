[English](README.md) | **Русский**

# AutoQuests (Vencord Userplugin)

Плагин для [Vencord](https://vencord.dev/), который автоматически принимает и выполняет поддерживаемые Discord Quests в безопасном темпе и отображает компактный виджет прогресса над кнопкой **Друзья**.

## Возможности

- **Автопринятие и выполнение квестов:**
  - `WATCH_VIDEO` / `WATCH_VIDEO_ON_MOBILE` — просмотр видео в реальном времени 1:1 с естественным разбросом (jitter) отправки прогресса.
  - `PLAY_ON_DESKTOP` — эмуляция запуска игры с «хвостом» сессии (1–3 минуты после достижения 100%, без мгновенного закрытия).
  - `STREAM_ON_DESKTOP` — отправка heartbeat в нативном темпе с хвостом сессии 1–3 минуты и корректным `terminal: true`.
  - Квесты с активностями (`PLAY_ACTIVITY`) пропускаются.
- **Фильтр наград Orbs (`rewardMode`):**
  - Можно выбрать выполнение **только квестов с наградой Discord Orbs** (по умолчанию) или всех доступных квестов.
  - Учитывает как базовый `orbQuantity`, так и Nitro-бонус `premiumOrbQuantity` через нативную функцию Discord.
- **Защита от спама и rate limit:**
  - Случайный интервал фоновых проверок (5–10 минут).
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
git clone git@github.com:Giraf1k/autoQuests.git
# или по HTTPS:
# git clone https://github.com/Giraf1k/autoQuests.git
```

Затем соберите Vencord (при необходимости выполните `pnpm inject`):

```bash
cd /путь/к/Vencord
pnpm build --dev
```

Перезапустите Discord и включите **AutoQuests** в `Настройки → Vencord → Plugins`.

## Обновление

```bash
cd /путь/к/Vencord/src/userplugins/autoQuests
git pull
cd /путь/к/Vencord
pnpm build --dev
```

## Лицензия

[GPL-3.0-or-later](LICENSE)
