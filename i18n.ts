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
        searching: "⏳ Looking for active quests...",
        claimAll: (count: number) => `🎁 Claim all rewards (${count})`,
        claimRewards: "🎁 Claim rewards",
        claimTooltip: "Open human reward confirmation (Ctrl+Shift+Q or Alt+Q)",
        toastCheckingRewards: "Opening Quests page to check rewards...",
        toastOpeningConfirm: (count: number) => `Opening ${count} quest(s) for confirmation...`,
        toastQuestReady: (name: string) => `Quest "${name}" is ready! Press Ctrl+Shift+Q to claim.`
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
        searching: "⏳ Поиск активных квестов...",
        claimAll: (count: number) => `🎁 Забрать все награды (${count})`,
        claimRewards: "🎁 Забрать награды",
        claimTooltip: "Открыть подтверждение наград (Ctrl+Shift+Q или Alt+Q)",
        toastCheckingRewards: "Открываем страницу квестов для проверки наград...",
        toastOpeningConfirm: (count: number) => `Открываем ${count} квест(ов) для подтверждения...`,
        toastQuestReady: (name: string) => `Квест "${name}" готов! Нажмите Ctrl+Shift+Q для подтверждения.`
    }
} as const;

export function getLang(): PluginLanguage {
    return settings.store.language === "ru" ? "ru" : "en";
}

export function t() {
    return STRINGS[getLang()];
}
