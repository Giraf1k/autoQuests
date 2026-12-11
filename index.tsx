/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import definePlugin from "@utils/types";

import { claimAllQuests, clearFailedActivityQuests, subscribeQuestsStore, unsubscribeQuestsStore } from "./quests";
import { SettingsOverview, startWidgetMount, stopWidgetMount } from "./QuestWidget";
import { handleQuestsStoreChange, scheduleNextCheck, startRunner, stopRunner } from "./runners";
import { setOnLanguageChange, setOnQuestSettingsChange, settings } from "./settings";
import { notifyStateListeners, resetQuestState } from "./state";

function handleKeydown(e: KeyboardEvent) {
    const isQKey = e.code === "KeyQ" || e.key?.toLowerCase() === "q" || e.key?.toLowerCase() === "й";
    const isCtrlShiftQ = (e.ctrlKey || e.metaKey) && e.shiftKey && isQKey;
    const isAltQ = e.altKey && !e.ctrlKey && isQKey;

    if (isCtrlShiftQ || isAltQ) {
        e.preventDefault();
        e.stopPropagation();
        claimAllQuests();
    }
}

export default definePlugin({
    name: "AutoQuests",
    description: "Automatically enrolls in and completes Discord Quests at a natural pace (session tail, 429 backoff, Orbs filter, per-type toggles). Ctrl+Shift+Q / Alt+Q to claim rewards.",
    authors: [{ name: "Giraf1k", id: 831099667050922035n }],
    settings,
    settingsAboutComponent: () => <SettingsOverview />,

    start() {
        setOnQuestSettingsChange(() => scheduleNextCheck(500));
        setOnLanguageChange(() => notifyStateListeners());
        window.addEventListener("keydown", handleKeydown, true);
        subscribeQuestsStore(handleQuestsStoreChange);
        startWidgetMount();
        startRunner();
    },

    stop() {
        setOnQuestSettingsChange(null);
        setOnLanguageChange(null);
        window.removeEventListener("keydown", handleKeydown, true);
        stopRunner();
        stopWidgetMount();
        unsubscribeQuestsStore();
        clearFailedActivityQuests();
        resetQuestState();
    }
});
