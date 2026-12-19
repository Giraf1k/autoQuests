/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { find, findByCodeLazy, findLazy } from "@webpack";
import { NavigationRouter, showToast, UserStore } from "@webpack/common";

import { t } from "./i18n";
import {
    ACTIVITY_ACHIEVEMENT_TASK,
    CONSOLE_PLAY_TASKS,
    GAME_TASKS,
    IGNORED_TASKS,
    logger,
    settings,
    VIDEO_TASKS
} from "./settings";
import type { TaskKind } from "./state";

export interface QuestTaskInfo {
    target?: number;
    durationSeconds?: number;
    goal?: number;
    applications?: Array<{ id?: string; }>;
}

export interface QuestReward {
    type?: number;
    orbQuantity?: number;
    premiumOrbQuantity?: number | null;
    applicationId?: string;
    messages?: {
        name?: string;
        nameWithArticle?: string;
    };
}

export interface DiscordQuest {
    id: string;
    config?: {
        expiresAt?: string;
        application?: { id?: string; name?: string; };
        messages?: {
            questName?: string;
            gameTitle?: string;
        };
        taskConfig?: {
            taskType?: string;
            joinOperator?: string;
            tasks?: Record<string, QuestTaskInfo>;
        };
        taskConfigV2?: {
            taskType?: string;
            joinOperator?: string;
            tasks?: Record<string, QuestTaskInfo>;
        };
        rewardsConfig?: {
            rewards?: QuestReward[];
        };
    };
    userStatus?: {
        enrolledAt?: string | null;
        completedAt?: string | null;
        claimedAt?: string | null;
        progress?: Record<string, { value?: number; progress?: number; }>;
    };
}

export interface QuestMeta {
    questName: string;
    taskName: string;
    taskKind: TaskKind;
    target: number;
    progress: number;
    appId: string;
    appName: string;
}

const QuestModalUtils = findLazy(m => m?.openClaimModal || m?.openQuestModal || m?.openQuestClaimModal);
const getQuestOrbQuantity = findByCodeLazy("premiumOrbQuantity??", "orbQuantity") as (
    config: DiscordQuest["config"],
    user: unknown
) => number | null;
const fetchCurrentQuestsNative = findByCodeLazy("QUESTS_FETCH_CURRENT_QUESTS_BEGIN") as (() => Promise<unknown>);

let cachedQuestsStore: any = null;
let storeChangeHandler: (() => void) | null = null;
let isStoreListenerAttached = false;
const failedActivityQuests = new Set<string>();

export function markActivityQuestFailed(questId: string) {
    failedActivityQuests.add(questId);
}

export function clearFailedActivityQuests() {
    failedActivityQuests.clear();
}

function canRunActivityQuests(): boolean {
    return settings.store.completeActivityQuests
        && Boolean(VencordNative?.pluginHelpers?.AutoQuests?.authorizeActivity);
}

function getSupportedTasks(): string[] {
    const tasks: string[] = [];
    if (settings.store.completeVideoQuests) tasks.push(...VIDEO_TASKS);
    if (settings.store.completeGameQuests) tasks.push(...GAME_TASKS);
    if (canRunActivityQuests()) tasks.push(ACTIVITY_ACHIEVEMENT_TASK);
    return tasks;
}

export function getQuestsStore(): any {
    if (cachedQuestsStore) return cachedQuestsStore;

    try {
        const store = find((m: any) => m?.getQuest != null || m?.__proto__?.getQuest != null);
        if (store) {
            cachedQuestsStore = store;
            attachPendingListener();
            return store;
        }
    } catch { }

    try {
        const store = find((m: any) => m?.quests instanceof Map);
        if (store) {
            cachedQuestsStore = store;
            attachPendingListener();
            return store;
        }
    } catch { }

    return null;
}

function attachPendingListener() {
    if (!isStoreListenerAttached && storeChangeHandler && typeof cachedQuestsStore?.addChangeListener === "function") {
        isStoreListenerAttached = true;
        cachedQuestsStore.addChangeListener(storeChangeHandler);
    }
}

export function subscribeQuestsStore(handler: () => void) {
    unsubscribeQuestsStore();
    storeChangeHandler = handler;
    getQuestsStore();
    attachPendingListener();
}

export function unsubscribeQuestsStore() {
    if (isStoreListenerAttached && storeChangeHandler && typeof cachedQuestsStore?.removeChangeListener === "function") {
        cachedQuestsStore.removeChangeListener(storeChangeHandler);
    }
    isStoreListenerAttached = false;
    storeChangeHandler = null;
    cachedQuestsStore = null;
}

export async function refreshQuestsFromServer(): Promise<void> {
    try {
        await Promise.race([
            Promise.resolve(fetchCurrentQuestsNative()),
            new Promise<void>(resolve => setTimeout(resolve, 3500))
        ]);
    } catch { }
}

export function getAllQuests(): DiscordQuest[] {
    try {
        const store = getQuestsStore();
        if (!store) return [];

        if (store.quests instanceof Map) return [...store.quests.values()];
        if (typeof store.getQuests === "function") {
            const q = store.getQuests();
            if (q instanceof Map) return [...q.values()];
            if (Array.isArray(q)) return q;
            if (q && typeof q === "object") return Object.values(q);
        }
        if (Array.isArray(store.quests)) return store.quests;
        if (store.quests && typeof store.quests === "object") return Object.values(store.quests);
    } catch (e) {
        logger.warn("Error in getAllQuests:", e);
    }
    return [];
}

export function getReadyQuests(): DiscordQuest[] {
    return getAllQuests().filter(q => Boolean(q.userStatus?.completedAt && !q.userStatus?.claimedAt));
}

export function hasOrbsReward(quest: DiscordQuest): boolean {
    const currentUser = UserStore.getCurrentUser();

    try {
        const nativeOrbCount = getQuestOrbQuantity(quest.config, currentUser);
        if (typeof nativeOrbCount === "number" && Number.isFinite(nativeOrbCount)) {
            return nativeOrbCount > 0;
        }
    } catch { }

    const rewards = quest.config?.rewardsConfig?.rewards ?? [];
    if (rewards.length === 0) return false;

    const hasNitro = Boolean(currentUser?.premiumType);

    return rewards.some(r => {
        if (typeof r?.orbQuantity === "number" && r.orbQuantity > 0) return true;
        if (hasNitro && typeof r?.premiumOrbQuantity === "number" && r.premiumOrbQuantity > 0) return true;
        // type === 4 corresponds to virtual currency (Discord Orbs)
        if (r?.type === 4) return true;
        const name = `${r?.messages?.name ?? ""} ${r?.messages?.nameWithArticle ?? ""}`.toLowerCase();
        return name.includes("orb") || name.includes("орб");
    });
}

export function getQuestTaskConfig(quest: DiscordQuest) {
    const v2 = quest.config?.taskConfigV2;
    if (v2?.tasks && Object.keys(v2.tasks).length > 0) return v2;
    const v1 = quest.config?.taskConfig;
    if (v1?.tasks && Object.keys(v1.tasks).length > 0) return v1;
    return v2 ?? v1 ?? {};
}

export function getQuestTasks(quest: DiscordQuest): Record<string, QuestTaskInfo> {
    return getQuestTaskConfig(quest).tasks ?? {};
}

export function getPrimaryTaskName(quest: DiscordQuest): string {
    const tasks = getQuestTasks(quest);
    const supported = getSupportedTasks();
    return supported.find(t => tasks[t] != null) ?? Object.keys(tasks)[0] ?? "";
}

export function isIgnoredQuest(quest: DiscordQuest): boolean {
    const taskConfig = getQuestTaskConfig(quest);
    const tasks = taskConfig.tasks ?? {};
    const taskKeys = Object.keys(tasks);
    const supported = getSupportedTasks();
    const hasSupportedTask = supported.some(t => tasks[t] != null);

    // Reject AND-quests only if they require an unsupported/ignored task; for OR-quests allow any supported task
    const isAndJoin = taskConfig.joinOperator?.toLowerCase() === "and" && taskKeys.length > 1;
    if (isAndJoin && taskKeys.some(t => !supported.includes(t))) return true;

    if (!hasSupportedTask) {
        if (taskKeys.some(t => (IGNORED_TASKS as readonly string[]).includes(t))) return true;
        if (taskConfig.taskType === "PLAY_ACTIVITY") return true;
    }

    const primaryTask = getPrimaryTaskName(quest);
    if (primaryTask === ACTIVITY_ACHIEVEMENT_TASK) {
        if (!canRunActivityQuests() || failedActivityQuests.has(quest.id)) return true;
    } else if (!hasSupportedTask) {
        const gameTitle = quest.config?.messages?.gameTitle?.toLowerCase() ?? "";
        if (gameTitle.includes("activity")) return true;
    }

    if (settings.store.skipNonOrbsRewards && !hasOrbsReward(quest)) {
        return true;
    }

    return false;
}

export function isQuestSupported(quest: DiscordQuest): boolean {
    const tasks = getQuestTasks(quest);
    return getSupportedTasks().some(t => tasks[t] != null);
}

export function isQuestExpired(quest: DiscordQuest): boolean {
    const expiresAt = quest.config?.expiresAt;
    return !expiresAt || new Date(expiresAt).getTime() <= Date.now();
}

export function isQuestEnrollable(quest: DiscordQuest): boolean {
    return !isIgnoredQuest(quest)
        && !quest.userStatus?.enrolledAt
        && !isQuestExpired(quest)
        && isQuestSupported(quest);
}

export function isQuestRunnable(quest: DiscordQuest): boolean {
    return !isIgnoredQuest(quest)
        && Boolean(quest.userStatus?.enrolledAt)
        && !quest.userStatus?.completedAt
        && !isQuestExpired(quest)
        && isQuestSupported(quest);
}

export function getQuestMeta(quest: DiscordQuest): QuestMeta {
    const tasks = getQuestTasks(quest);
    const taskName = getPrimaryTaskName(quest);
    const taskObj = tasks[taskName] ?? {};

    let taskKind: TaskKind = "play";
    if (taskName === "WATCH_VIDEO" || taskName === "WATCH_VIDEO_ON_MOBILE") taskKind = "video";
    else if (taskName === "STREAM_ON_DESKTOP") taskKind = "stream";
    else if (taskName === ACTIVITY_ACHIEVEMENT_TASK) taskKind = "activity";

    const defaultTarget = taskKind === "activity" ? 1 : 900;
    const target = taskObj.target ?? taskObj.durationSeconds ?? taskObj.goal ?? defaultTarget;
    const progress = quest.userStatus?.progress?.[taskName]?.value
        ?? quest.userStatus?.progress?.[taskName]?.progress
        ?? 0;

    // For activity and console tasks the platform-specific app ID lives on task.applications[0]
    const preferTaskAppId = taskKind === "activity" || (CONSOLE_PLAY_TASKS as readonly string[]).includes(taskName);
    const appId = preferTaskAppId
        ? (taskObj.applications?.[0]?.id ?? quest.config?.application?.id ?? quest.id)
        : (quest.config?.application?.id
            ?? taskObj.applications?.[0]?.id
            ?? quest.config?.rewardsConfig?.rewards?.[0]?.applicationId
            ?? quest.id);

    const appName = quest.config?.application?.name
        ?? quest.config?.messages?.gameTitle
        ?? quest.config?.messages?.questName
        ?? "Game";

    return {
        questName: quest.config?.messages?.questName ?? appName,
        taskName,
        taskKind,
        target,
        progress,
        appId,
        appName
    };
}

export function openQuestsPage() {
    const questLink = document.querySelector<HTMLElement>('a[href="/quest-home"], a[href="/quests"]');
    if (questLink) {
        questLink.click();
        return;
    }

    try {
        NavigationRouter.transitionTo("/quest-home");
    } catch {
        try { NavigationRouter.transitionTo("/quests"); } catch { }
    }
}

export function claimAllQuests() {
    const str = t();
    try {
        const readyQuests = getReadyQuests();

        if (readyQuests.length === 0) {
            showToast({ text: str.toastCheckingRewards });
            openQuestsPage();
            return;
        }

        showToast({
            text: str.toastOpeningConfirm(readyQuests.length),
            variant: "success"
        });

        if (QuestModalUtils?.openClaimModal) {
            try {
                for (const quest of readyQuests) {
                    QuestModalUtils.openClaimModal({ quest });
                }
            } catch (e) {
                logger.warn("openClaimModal failed:", e);
            }
        }

        openQuestsPage();

        setTimeout(() => {
            const claimButtons = Array.from(document.querySelectorAll<HTMLElement>("button"))
                .filter(btn => {
                    const text = (btn.innerText || btn.textContent || "").toLowerCase();
                    return (
                        text.includes("claim") ||
                        text.includes("забрати") ||
                        text.includes("забрать") ||
                        text.includes("получить")
                    );
                });

            if (claimButtons.length > 0) {
                claimButtons[0].scrollIntoView({ behavior: "smooth", block: "center" });
                claimButtons[0].click();
            }
        }, 600);
    } catch (e) {
        logger.error("claimAllQuests failed:", e);
        openQuestsPage();
    }
}
