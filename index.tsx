/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import definePlugin from "@utils/types";

import { claimAllQuests, subscribeQuestsStore, unsubscribeQuestsStore } from "./quests";
import { startWidgetMount, stopWidgetMount } from "./QuestWidget";
import { handleQuestsStoreChange, scheduleNextCheck, startRunner, stopRunner } from "./runners";
import { setOnLanguageChange, setOnRewardModeChange, settings } from "./settings";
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
    description: "Automatically enrolls in and completes Discord Quests at a natural pace (session tail, 429 backoff, Orbs filter). Ctrl+Shift+Q / Alt+Q to claim rewards.",
    authors: [{ name: "Giraf1k", id: 831099667050922035n }],
    settings,

    start() {
        setOnRewardModeChange(() => scheduleNextCheck(500));
        setOnLanguageChange(() => notifyStateListeners());
        window.addEventListener("keydown", handleKeydown, true);
        subscribeQuestsStore(handleQuestsStoreChange);
        startWidgetMount();
        startRunner();
    },

    stop() {
        setOnRewardModeChange(null);
        setOnLanguageChange(null);
        window.removeEventListener("keydown", handleKeydown, true);
        stopRunner();
        stopWidgetMount();
        unsubscribeQuestsStore();
        resetQuestState();
    }
});
