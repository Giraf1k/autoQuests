/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { settings } from "./settings";

export type PluginLanguage = "en" | "ru";

const STRINGS = {
    en: {
        taskGame: "Game",
        taskVideo: "Video",
        taskStream: "Stream",
        taskActivity: "Activity",
        taskTail: "Session tail",
        taskQuest: "Quest",
        badgeRewardsReady: (count: number) => `🎁 Rewards ready (${count})`,
        finishing: "Finishing",
        etaMin: (mins: number) => `~${mins}m`,
        secondsSuffix: "s",
        refreshTooltip: "Refresh quests list",
        readyDesc: "Click to open reward confirmation.",
        allDone: "✨ All matching quests completed",
        pausedGame: (gameName: string) => `⏸ Paused (playing ${gameName})`,
        searching: "⏳ Looking for active quests...",
        claimAll: (count: number) => `🎁 Claim all rewards (${count})`,
        claimRewards: "🎁 Claim rewards",
        claimTooltip: "Open human reward confirmation (Ctrl+Shift+Q or Alt+Q)",
        toastCheckingRewards: "Opening Quests page to check rewards...",
        toastOpeningConfirm: (count: number) => `Opening ${count} quest(s) for confirmation...`,
        toastQuestReady: (name: string) => `Quest "${name}" is ready! Press Ctrl+Shift+Q to claim.`,
        toastRateLimited: (sec: number) => `Quest enrollment is rate-limited, retry in ~${sec}s.`,
        toastPausedByGame: (name: string) => `Paused while "${name}" is running (disable "Pause While Playing" to override).`,
        settingsActiveModules: "Active quest types & filter",
        settingsChipVideo: "Video",
        settingsChipGames: "Games & Streams",
        settingsChipActivity: "Activities",
        settingsChipOrbsOnly: "Orbs only",
        settingsChipAllRewards: "All rewards",
        settingsStatusLabel: "Current status",
        settingsStatusRunning: (name: string) => `Running: ${name}`,
        settingsStatusReady: (count: number) => `Ready to claim: ${count}`,
        settingsStatusDone: "Idle — no pending quests",
        settingsStatusIdle: "Waiting for next check",
        settingsNativeRestartHint: "Restart Discord completely to activate the native module for Activity quests.",
        settingsBtnRefresh: "Check quests now",
        settingsBtnOpenQuests: "Open Quests page"
    },
    ru: {
        taskGame: "Игра",
        taskVideo: "Видео",
        taskStream: "Стрим",
        taskActivity: "Активность",
        taskTail: "Хвост сессии",
        taskQuest: "Квест",
        badgeRewardsReady: (count: number) => `🎁 Награды готовы (${count})`,
        finishing: "Завершение",
        etaMin: (mins: number) => `~${mins} мин`,
        secondsSuffix: "с",
        refreshTooltip: "Обновить список квестов",
        readyDesc: "Нажмите для открытия подтверждения наград.",
        allDone: "✨ Все подходящие квесты выполнены",
        pausedGame: (gameName: string) => `⏸ Пауза (запущена ${gameName})`,
        searching: "⏳ Поиск активных квестов...",
        claimAll: (count: number) => `🎁 Забрать все награды (${count})`,
        claimRewards: "🎁 Забрать награды",
        claimTooltip: "Открыть подтверждение наград (Ctrl+Shift+Q или Alt+Q)",
        toastCheckingRewards: "Открываем страницу квестов для проверки наград...",
        toastOpeningConfirm: (count: number) => `Открываем ${count} квест(ов) для подтверждения...`,
        toastQuestReady: (name: string) => `Квест "${name}" готов! Нажмите Ctrl+Shift+Q для подтверждения.`,
        toastRateLimited: (sec: number) => `Лимит Discord на принятие квестов, повтор через ~${sec}с.`,
        toastPausedByGame: (name: string) => `Пауза из-за запущенной игры «${name}» (отключите Pause While Playing в настройках).`,
        settingsActiveModules: "Активные типы квестов и фильтр",
        settingsChipVideo: "Видео",
        settingsChipGames: "Игры и стримы",
        settingsChipActivity: "Активности",
        settingsChipOrbsOnly: "Только Orbs",
        settingsChipAllRewards: "Все награды",
        settingsStatusLabel: "Текущий статус",
        settingsStatusRunning: (name: string) => `Выполняется: ${name}`,
        settingsStatusReady: (count: number) => `Готово к сбору: ${count}`,
        settingsStatusDone: "Ожидание — подходящих квестов нет",
        settingsStatusIdle: "Ожидание следующей проверки",
        settingsNativeRestartHint: "Полностью перезапустите Discord, чтобы активировать native-модуль для Activity-квестов.",
        settingsBtnRefresh: "Проверить квесты сейчас",
        settingsBtnOpenQuests: "Открыть страницу квестов"
    }
} as const;

export function getLang(): PluginLanguage {
    return settings.store.language === "ru" ? "ru" : "en";
}

export function t() {
    return STRINGS[getLang()];
}
