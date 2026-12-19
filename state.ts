/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { useEffect, useReducer } from "@webpack/common";

import { t } from "./i18n";
import { getReadyQuests } from "./quests";

export type TaskKind = "video" | "play" | "stream" | "activity" | "tail";

export interface QuestState {
    status: "running" | "ready" | "done" | "idle";
    questName?: string;
    pausedGameName?: string;
    progress?: number;
    total?: number;
    etaSeconds?: number;
    isStepProgress?: boolean;
    taskKind?: TaskKind;
    readyCount?: number;
    readyQuestNames?: string[];
}

let currentState: QuestState = { status: "idle" };
const stateListeners = new Set<() => void>();

export function notifyStateListeners() {
    for (const cb of stateListeners) {
        try { cb(); } catch { }
    }
}

export function getQuestState(): QuestState {
    return currentState;
}

export function setQuestState(state: QuestState) {
    currentState = state;
    notifyStateListeners();
}

export function resetQuestState() {
    setQuestState({ status: "idle" });
}

export function setRunningProgress(
    questName: string,
    progress: number,
    total: number,
    taskKind: TaskKind,
    options: { etaSeconds?: number; isStepProgress?: boolean; } = {}
) {
    const readyQuests = getReadyQuests();
    const fallbackName = t().taskQuest;
    setQuestState({
        status: "running",
        questName,
        progress,
        total,
        etaSeconds: options.etaSeconds,
        isStepProgress: options.isStepProgress,
        taskKind,
        readyCount: readyQuests.length,
        readyQuestNames: readyQuests.map(q => q.config?.messages?.questName ?? fallbackName)
    });
}

export function syncReadyState() {
    const readyQuests = getReadyQuests();
    const readyCount = readyQuests.length;
    const fallbackName = t().taskQuest;
    const readyQuestNames = readyQuests.map(q => q.config?.messages?.questName ?? fallbackName);

    if (currentState.status === "running") {
        if (currentState.readyCount !== readyCount) {
            setQuestState({ ...currentState, readyCount, readyQuestNames });
        }
        return;
    }

    if (readyCount > 0) {
        setQuestState({ status: "ready", readyCount, readyQuestNames });
    } else if (currentState.status === "ready") {
        setQuestState({ status: "done", readyCount: 0, readyQuestNames: [] });
    }
}

export function useQuestState(): QuestState {
    const [, forceUpdate] = useReducer(x => x + 1, 0);

    useEffect(() => {
        stateListeners.add(forceUpdate);
        return () => { stateListeners.delete(forceUpdate); };
    }, []);

    return currentState;
}
