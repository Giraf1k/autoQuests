/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import definePlugin, { OptionType } from "@utils/types";
import { find, findByCodeLazy, findByPropsLazy, findLazy } from "@webpack";
import { createRoot, FluxDispatcher, NavigationRouter, React, RestAPI, showToast, useEffect, useReducer, UserStore } from "@webpack/common";

const RunningGameStore = findByPropsLazy("getRunningGames", "getGameForPID");
const ChannelStore = findLazy(m => m?.__proto__?.getAllThreadsForParent || m?.getSortedPrivateChannels);
const GuildChannelStore = findByPropsLazy("getSFWDefaultChannel", "getAllGuilds");
const QuestModalUtils = findLazy(m => m?.openClaimModal || m?.openQuestModal || m?.openQuestClaimModal);
const getQuestOrbQuantity = findByCodeLazy("premiumOrbQuantity??", "orbQuantity") as (
    config: any,
    user: any
) => number | null;

// Исключаем PLAY_ACTIVITY: квесты с активностями требуют реального ручного участия пользователя
const supportedTasks = [
    "WATCH_VIDEO",
    "PLAY_ON_DESKTOP",
    "STREAM_ON_DESKTOP",
    "WATCH_VIDEO_ON_MOBILE"
];

const ignoredTasks = [
    "PLAY_ACTIVITY"
];

const settings = definePluginSettings({
    rewardMode: {
        type: OptionType.SELECT,
        description: "Какие квесты автоматически принимать и выполнять",
        options: [
            { label: "Только с наградой Orbs (пропускать рамки и т. п.)", value: "orbs", default: true },
            { label: "Все доступные квесты", value: "all" }
        ],
        onChange: () => {
            setTimeout(checkAndRunQuests, 500);
        }
    }
});

interface QuestState {
    status: "running" | "ready" | "done" | "idle";
    questName?: string;
    progress?: number;
    total?: number;
    taskType?: string;
    readyCount?: number;
    readyQuestNames?: string[];
}

let currentState: QuestState = { status: "idle" };
let isRunning = false;
let isStopped = false;
let checkTimeoutId: ReturnType<typeof setTimeout> | null = null;
let domObserver: MutationObserver | null = null;
let widgetContainer: HTMLElement | null = null;
let reactRoot: ReturnType<typeof createRoot> | null = null;
let cachedQuestsStore: any = null;
let attachedStoreListener = false;
let mountRafId: number | null = null;
let activeCleanup: (() => void) | null = null;
let enrollBlockedUntil = 0;
const notifiedQuests = new Set<string>();
const stateListeners = new Set<() => void>();

function randomInt(min: number, max: number): number {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function onQuestsStoreChange() {
    const readyQuests = getReadyQuests();
    const readyCount = readyQuests.length;
    const readyQuestNames = readyQuests.map((q: any) => q.config?.messages?.questName);

    if (currentState.status === "running") {
        if (currentState.readyCount !== readyCount) {
            setState({ ...currentState, readyCount, readyQuestNames });
        }
        return;
    }

    if (readyCount > 0) {
        setState({ status: "ready", readyCount, readyQuestNames });
    } else if (currentState.status === "ready") {
        setState({ status: "done", readyCount: 0, readyQuestNames: [] });
    }
}

function attachStoreListener(store: any) {
    if (!attachedStoreListener && typeof store?.addChangeListener === "function") {
        attachedStoreListener = true;
        store.addChangeListener(onQuestsStoreChange);
    }
}

function getQuestsStore(): any {
    if (cachedQuestsStore) return cachedQuestsStore;

    try {
        const store = find((m: any) => m?.getQuest != null || m?.__proto__?.getQuest != null);
        if (store) {
            cachedQuestsStore = store;
            attachStoreListener(store);
            return store;
        }
    } catch { }

    try {
        const store = find((m: any) => m?.quests instanceof Map);
        if (store) {
            cachedQuestsStore = store;
            attachStoreListener(store);
            return store;
        }
    } catch { }

    return null;
}

function getRetryAfterSeconds(error: any): number | null {
    const retryAfter = error?.body?.retry_after
        ?? error?.body?.retryAfter
        ?? error?.retry_after
        ?? error?.retryAfter;

    return typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter
        : null;
}

function hasOrbsReward(quest: any): boolean {
    const currentUser = UserStore.getCurrentUser();

    try {
        const nativeOrbCount = getQuestOrbQuantity(quest?.config, currentUser);
        if (typeof nativeOrbCount === "number" && Number.isFinite(nativeOrbCount)) {
            return nativeOrbCount > 0;
        }
    } catch { }

    const rewards: any[] = quest?.config?.rewardsConfig?.rewards ?? [];
    if (rewards.length === 0) return false;

    const hasNitro = Boolean(currentUser?.premiumType);

    return rewards.some((r: any) => {
        if (typeof r?.orbQuantity === "number" && r.orbQuantity > 0) return true;
        if (hasNitro && typeof r?.premiumOrbQuantity === "number" && r.premiumOrbQuantity > 0) return true;
        // type === 4 соответствует виртуальной валюте (Discord Orbs)
        if (r?.type === 4) return true;
        const name = `${r?.messages?.name ?? ""} ${r?.messages?.nameWithArticle ?? ""}`.toLowerCase();
        return name.includes("orb") || name.includes("орб");
    });
}

function isIgnoredQuest(quest: any): boolean {
    const taskConfig = quest?.config?.taskConfig ?? quest?.config?.taskConfigV2 ?? {};
    const tasks = taskConfig.tasks ?? {};
    const taskKeys = Object.keys(tasks);

    if (taskKeys.some(t => ignoredTasks.includes(t))) return true;
    if (taskConfig.taskType === "PLAY_ACTIVITY") return true;

    const gameTitle = quest?.config?.messages?.gameTitle?.toLowerCase?.() || "";
    if (gameTitle.includes("activity")) return true;

    if (settings.store.rewardMode === "orbs" && !hasOrbsReward(quest)) {
        return true;
    }

    return false;
}

function getAllQuests(): any[] {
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
        console.warn("[AutoQuests] Error in getAllQuests:", e);
    }
    return [];
}

function getReadyQuests(): any[] {
    return getAllQuests().filter(
        (q: any) => q.userStatus?.completedAt && !q.userStatus?.claimedAt
    );
}

function setState(state: QuestState) {
    currentState = state;
    for (const cb of stateListeners) {
        try { cb(); } catch { }
    }
}

function useQuestState(): QuestState {
    const [, forceUpdate] = useReducer(x => x + 1, 0);

    useEffect(() => {
        stateListeners.add(forceUpdate);
        return () => { stateListeners.delete(forceUpdate); };
    }, []);

    return currentState;
}

function getQuestMeta(quest: any) {
    const taskConfig = quest.config?.taskConfig ?? quest.config?.taskConfigV2 ?? {};
    const tasks = taskConfig.tasks ?? {};
    const taskName = supportedTasks.find(x => tasks[x] != null) || Object.keys(tasks)[0];
    const taskObj = tasks[taskName] ?? {};

    const target = taskObj.target ?? taskObj.durationSeconds ?? taskObj.goal ?? 900;
    const progress = quest.userStatus?.progress?.[taskName]?.value
        ?? quest.userStatus?.progress?.[taskName]?.progress
        ?? 0;

    const appId = quest.config?.application?.id
        ?? taskObj.applications?.[0]?.id
        ?? quest.config?.rewardsConfig?.rewards?.[0]?.applicationId
        ?? quest.id;

    const appName = quest.config?.application?.name
        ?? quest.config?.messages?.gameTitle
        ?? quest.config?.messages?.questName
        ?? "Game";

    return { taskName, target, progress, appId, appName };
}

function openQuestsPage() {
    const questLink = document.querySelector('a[href="/quest-home"], a[href="/quests"]') as HTMLElement;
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

// ────────────────────────────────────────────────
// Сбор наград и открытие для подтверждения человеком
// ────────────────────────────────────────────────
function claimAllQuests() {
    try {
        const readyQuests = getReadyQuests();

        if (readyQuests.length === 0) {
            showToast({ text: "Открываем страницу квестов для проверки наград..." });
            openQuestsPage();
            return;
        }

        showToast({
            text: `Открываем ${readyQuests.length} квест(ов) для подтверждения...`,
            variant: "success"
        });

        if (QuestModalUtils?.openClaimModal) {
            try {
                for (const quest of readyQuests) {
                    QuestModalUtils.openClaimModal({ quest });
                }
            } catch (e) {
                console.warn("[AutoQuests] Ошибка openClaimModal:", e);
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
        console.error("[AutoQuests] Ошибка claimAllQuests:", e);
        openQuestsPage();
    }
}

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

function scheduleNextCheck(delayMs?: number) {
    if (isStopped) return;
    if (checkTimeoutId) clearTimeout(checkTimeoutId);
    const delay = delayMs ?? randomInt(300_000, 600_000);
    checkTimeoutId = setTimeout(checkAndRunQuests, delay);
}

// ────────────────────────────────────────────────
// Логика автоматического выполнения квестов
// ────────────────────────────────────────────────
async function checkAndRunQuests() {
    if (isStopped) return;

    if (!isRunning) {
        try {
            FluxDispatcher.dispatch({ type: "QUESTS_FETCH_CURRENT_QUESTS" });
        } catch { }
    }

    const allQuests = getAllQuests();
    if (allQuests.length === 0) {
        scheduleNextCheck();
        return;
    }

    // 1. Авто-принятие новых доступных квестов (игнорируем активности и ненужные награды)
    if (Date.now() >= enrollBlockedUntil) {
        for (const q of allQuests) {
            if (isStopped) return;
            if (Date.now() < enrollBlockedUntil) break;
            if (isIgnoredQuest(q)) continue;

            const isExpired = new Date(q.config?.expiresAt).getTime() <= Date.now();
            const tasks = q.config?.taskConfig?.tasks || q.config?.taskConfigV2?.tasks || {};
            const isSupported = supportedTasks.some(t => Object.keys(tasks).includes(t));

            if (!q.userStatus?.enrolledAt && !isExpired && isSupported) {
                try {
                    await RestAPI.post({
                        url: `/quests/${q.id}/enroll`,
                        body: { location: 11, is_targeted: false }
                    });
                    // Естественная пауза перед следующими действиями
                    await sleep(randomInt(1200, 2800));
                } catch (err: any) {
                    const status = err?.status ?? err?.httpStatus ?? null;
                    const retryAfter = getRetryAfterSeconds(err);

                    if (status === 429 || retryAfter !== null) {
                        const cooldownMs = (retryAfter ?? 60) * 1000 + randomInt(1000, 3000);
                        enrollBlockedUntil = Math.max(enrollBlockedUntil, Date.now() + cooldownMs);
                        console.warn(`[AutoQuests] Rate limit (429) при принятии квеста, пауза ${Math.ceil(cooldownMs / 1000)}с`);
                        break;
                    }
                }
            }
        }
    }

    // 2. Проверка готовых к сбору квестов
    const readyQuests = getReadyQuests();
    for (const q of readyQuests) {
        if (!notifiedQuests.has(q.id)) {
            notifiedQuests.add(q.id);
            showToast({
                text: `Квест "${q.config?.messages?.questName}" готов! Нажмите Ctrl+Shift+Q для подтверждения.`,
                variant: "success"
            });
        }
    }

    if (isRunning) {
        onQuestsStoreChange();
        scheduleNextCheck();
        return;
    }

    // 3. Поиск активного квеста
    const activeQuest = allQuests.find((q: any) => {
        if (isIgnoredQuest(q)) return false;

        const tasks = q.config?.taskConfig?.tasks || q.config?.taskConfigV2?.tasks || {};
        return (
            q.userStatus?.enrolledAt &&
            !q.userStatus?.completedAt &&
            new Date(q.config?.expiresAt).getTime() > Date.now() &&
            supportedTasks.some(t => Object.keys(tasks).includes(t))
        );
    });

    const readyQuestNames = readyQuests.map((q: any) => q.config?.messages?.questName);

    if (!activeQuest) {
        if (readyQuests.length > 0) {
            setState({
                status: "ready",
                readyCount: readyQuests.length,
                readyQuestNames
            });
        } else {
            setState({
                status: "done",
                readyCount: 0,
                readyQuestNames: []
            });
        }
        scheduleNextCheck();
        return;
    }

    isRunning = true;
    const questName = activeQuest.config?.messages?.questName;
    const { taskName, target: secondsNeeded, progress: initialDone, appId: applicationId, appName: applicationName } = getQuestMeta(activeQuest);
    let secondsDone = initialDone;
    const pid = randomInt(1000, 31000);

    let friendlyTaskType = "Игра";
    if (taskName === "WATCH_VIDEO" || taskName === "WATCH_VIDEO_ON_MOBILE") friendlyTaskType = "Видео";
    else if (taskName === "STREAM_ON_DESKTOP") friendlyTaskType = "Стрим";

    setState({
        status: "running",
        questName,
        progress: secondsDone,
        total: secondsNeeded,
        taskType: friendlyTaskType,
        readyCount: readyQuests.length,
        readyQuestNames
    });

    try {
        if (taskName === "WATCH_VIDEO" || taskName === "WATCH_VIDEO_ON_MOBILE") {
            // Реальный темп просмотра 1:1 с официальным интервалом отправки (~10–14 сек с jitter)
            const watchStartMs = Date.now();
            const baseProgress = secondsDone;
            let nextReportAt = Date.now() + randomInt(9500, 13500);

            while (secondsDone < secondsNeeded && !isStopped) {
                const realElapsed = Math.floor((Date.now() - watchStartMs) / 1000);
                const liveSeconds = Math.min(secondsNeeded, baseProgress + realElapsed);
                secondsDone = liveSeconds;

                const currentReady = getReadyQuests();
                setState({
                    status: "running",
                    questName,
                    progress: secondsDone,
                    total: secondsNeeded,
                    taskType: friendlyTaskType,
                    readyCount: currentReady.length,
                    readyQuestNames: currentReady.map((q: any) => q.config?.messages?.questName)
                });

                if (Date.now() >= nextReportAt || liveSeconds >= secondsNeeded) {
                    const jitterFraction = liveSeconds >= secondsNeeded ? 0 : Math.random() * 0.4;
                    await RestAPI.post({
                        url: `/quests/${activeQuest.id}/video-progress`,
                        body: { timestamp: Math.min(secondsNeeded, liveSeconds + jitterFraction) }
                    });
                    nextReportAt = Date.now() + randomInt(9500, 14000);
                }

                if (liveSeconds >= secondsNeeded) break;
                await sleep(1000);
            }

            isRunning = false;
            if (!isStopped) scheduleNextCheck(randomInt(2000, 4500));
        }
        else if (taskName === "PLAY_ON_DESKTOP") {
            const res = await RestAPI.get({ url: `/applications/public?application_ids=${applicationId}` });
            const appData = res.body?.[0];
            const resolvedName = appData?.name || applicationName;
            const resolvedId = appData?.id || applicationId;
            const exeName = appData?.executables?.find((x: any) => x.os === "win32")?.name?.replace(">", "")
                || `${resolvedName.replace(/[^a-zA-Z0-9]/g, "")}.exe`;

            const fakeGame = {
                cmdLine: `C:\\Program Files\\${resolvedName}\\${exeName}`,
                exeName,
                exePath: `c:/program files/${resolvedName.toLowerCase()}/${exeName}`,
                hidden: false,
                isLauncher: false,
                id: resolvedId,
                name: resolvedName,
                pid,
                pidPath: [pid],
                processName: resolvedName,
                start: Date.now(),
            };

            const originalGetRunningGames = RunningGameStore.getRunningGames;
            const originalGetGameForPID = RunningGameStore.getGameForPID;
            const realGames = RunningGameStore.getRunningGames();

            RunningGameStore.getRunningGames = () => [fakeGame];
            RunningGameStore.getGameForPID = (p: number) => (p === pid ? fakeGame : undefined);

            FluxDispatcher.dispatch({
                type: "RUNNING_GAMES_CHANGE",
                removed: realGames,
                added: [fakeGame],
                games: [fakeGame]
            });

            let tailTimer: ReturnType<typeof setTimeout> | null = null;
            let tailStarted = false;
            let cleaned = false;

            const cleanupGame = () => {
                if (cleaned) return;
                cleaned = true;
                if (tailTimer) {
                    clearTimeout(tailTimer);
                    tailTimer = null;
                }
                RunningGameStore.getRunningGames = originalGetRunningGames;
                RunningGameStore.getGameForPID = originalGetGameForPID;
                FluxDispatcher.dispatch({
                    type: "RUNNING_GAMES_CHANGE",
                    removed: [fakeGame],
                    added: [],
                    games: []
                });
                FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);
                if (activeCleanup === cleanupGame) activeCleanup = null;
                isRunning = false;
            };

            const onHeartbeat = (data: any) => {
                const progress = Math.floor(data.userStatus?.progress?.PLAY_ON_DESKTOP?.value || 0);
                const currentReady = getReadyQuests();

                if (progress >= secondsNeeded && !tailStarted) {
                    tailStarted = true;
                    FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);

                    // Хвост сессии (1–3 мин): не закрываем игру мгновенно после достижения 100%
                    const tailMs = randomInt(60_000, 180_000);
                    setState({
                        status: "running",
                        questName,
                        progress: secondsNeeded,
                        total: secondsNeeded,
                        taskType: "Хвост сессии",
                        readyCount: currentReady.length,
                        readyQuestNames: currentReady.map((q: any) => q.config?.messages?.questName)
                    });

                    tailTimer = setTimeout(() => {
                        cleanupGame();
                        if (!isStopped) scheduleNextCheck(randomInt(2000, 5000));
                    }, tailMs);
                    return;
                }

                if (!tailStarted) {
                    setState({
                        status: "running",
                        questName,
                        progress,
                        total: secondsNeeded,
                        taskType: friendlyTaskType,
                        readyCount: currentReady.length,
                        readyQuestNames: currentReady.map((q: any) => q.config?.messages?.questName)
                    });
                }
            };

            activeCleanup = cleanupGame;
            FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);
        }
        else if (taskName === "STREAM_ON_DESKTOP") {
            const channelId = ChannelStore.getSortedPrivateChannels()[0]?.id
                ?? (Object.values(GuildChannelStore.getAllGuilds()) as any[])
                    .find(x => x != null && x.VOCAL?.length > 0)?.VOCAL[0]?.channel.id;
            const streamKey = `call:${channelId}:1`;

            while (!isStopped) {
                const res = await RestAPI.post({
                    url: `/quests/${activeQuest.id}/heartbeat`,
                    body: { stream_key: streamKey, terminal: false }
                });
                const progress = res.body?.progress?.STREAM_ON_DESKTOP?.value || 0;
                const currentReady = getReadyQuests();

                if (progress >= secondsNeeded) {
                    // Хвост сессии (1–3 мин) перед завершением стрима
                    const tailEndAt = Date.now() + randomInt(60_000, 180_000);
                    setState({
                        status: "running",
                        questName,
                        progress: secondsNeeded,
                        total: secondsNeeded,
                        taskType: "Хвост сессии",
                        readyCount: currentReady.length,
                        readyQuestNames: currentReady.map((q: any) => q.config?.messages?.questName)
                    });

                    while (Date.now() < tailEndAt && !isStopped) {
                        const waitMs = Math.min(randomInt(24_000, 32_000), Math.max(1000, tailEndAt - Date.now()));
                        await sleep(waitMs);
                        if (isStopped || Date.now() >= tailEndAt) break;
                        await RestAPI.post({
                            url: `/quests/${activeQuest.id}/heartbeat`,
                            body: { stream_key: streamKey, terminal: false }
                        });
                    }

                    if (!isStopped) {
                        await RestAPI.post({
                            url: `/quests/${activeQuest.id}/heartbeat`,
                            body: { stream_key: streamKey, terminal: true }
                        });
                    }
                    break;
                }

                setState({
                    status: "running",
                    questName,
                    progress,
                    total: secondsNeeded,
                    taskType: friendlyTaskType,
                    readyCount: currentReady.length,
                    readyQuestNames: currentReady.map((q: any) => q.config?.messages?.questName)
                });

                // Официальный темп heartbeat с небольшим разбросом (24–32 сек)
                await sleep(randomInt(24_000, 32_000));
            }
            isRunning = false;
            if (!isStopped) scheduleNextCheck(randomInt(2000, 5000));
        }
    } catch (e) {
        console.error("[AutoQuests] Ошибка выполнения квеста:", e);
        activeCleanup?.();
        isRunning = false;
        if (!isStopped) scheduleNextCheck();
    }
}

// ────────────────────────────────────────────────
// Компонент плашки квестов в сайдбаре
// ────────────────────────────────────────────────
function QuestWidget() {
    const state = useQuestState();
    const hasReady = state.readyCount != null && state.readyCount > 0;

    return (
        <div className={`vc-aquests-card ${state.status === "running" ? "vc-aquests-card-running" : hasReady ? "vc-aquests-card-ready" : ""}`}>
            <div className="vc-aquests-header">
                <span className={`vc-aquests-badge ${state.status === "running" ? "vc-aquests-badge-running" : hasReady ? "vc-aquests-badge-ready" : ""}`}>
                    {state.status === "running" ? "⚡ AutoQuests" : hasReady ? `🎁 Награды готовы (${state.readyCount})` : "⚡ AutoQuests"}
                </span>

                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    {state.status === "running" && state.total && (
                        <span className="vc-aquests-time">
                            {state.progress && state.progress >= state.total
                                ? "Завершение"
                                : `~${Math.max(1, Math.ceil((state.total - (state.progress ?? 0)) / 60))} мин`}
                        </span>
                    )}
                    <button
                        className="vc-aquests-refresh-btn"
                        onClick={() => checkAndRunQuests()}
                        title="Обновить список квестов"
                    >
                        🔄
                    </button>
                </div>
            </div>

            {state.status === "running" && state.questName && state.total && (
                <>
                    <div className="vc-aquests-name" title={state.questName}>
                        {state.questName}
                    </div>

                    <div className="vc-aquests-bar-bg">
                        <div
                            className="vc-aquests-bar-fill"
                            style={{ width: `${Math.min(100, Math.floor(((state.progress ?? 0) / state.total) * 100))}%` }}
                        />
                    </div>

                    <div className="vc-aquests-stats">
                        <span>{state.taskType ?? "Квест"}</span>
                        <span>{Math.min(state.progress ?? 0, state.total)}/{state.total}с ({Math.min(100, Math.floor(((state.progress ?? 0) / state.total) * 100))}%)</span>
                    </div>
                </>
            )}

            {state.status === "ready" && state.readyQuestNames && state.readyQuestNames.length > 0 && (
                <>
                    <div className="vc-aquests-name" title={state.readyQuestNames.join(", ")}>
                        {state.readyQuestNames[0]}
                        {state.readyQuestNames.length > 1 && ` (+${state.readyQuestNames.length - 1})`}
                    </div>
                    <div className="vc-aquests-ready-desc">
                        Нажмите для открытия подтверждения наград.
                    </div>
                </>
            )}

            {state.status === "done" && !hasReady && (
                <div className="vc-aquests-done-text" style={{ margin: "4px 0" }}>
                    ✨ Все подходящие квесты выполнены
                </div>
            )}

            {state.status === "idle" && !hasReady && (
                <div className="vc-aquests-idle-text" style={{ margin: "4px 0" }}>
                    ⏳ Поиск активных квестов...
                </div>
            )}

            <button
                className={`vc-aquests-claim-btn ${hasReady ? "" : "vc-aquests-claim-btn-secondary"}`}
                onClick={claimAllQuests}
                title="Открыть подтверждение наград человека (Ctrl+Shift+Q или Alt+Q)"
            >
                <span>{hasReady ? `🎁 Забрать все награды (${state.readyCount})` : "🎁 Забрать награды"}</span>
            </button>
        </div>
    );
}

const SafeQuestWidget = ErrorBoundary.wrap(QuestWidget, { noop: true });

// ────────────────────────────────────────────────
// Встраивание виджета строго над вкладкой "Друзья"
// ────────────────────────────────────────────────
function mountWidget() {
    const friendsLink = document.querySelector('a[href="/channels/@me"]');
    if (!friendsLink) {
        return;
    }

    const friendsRow = friendsLink.closest("li") || friendsLink.parentElement;
    if (!friendsRow || !friendsRow.parentElement) return;

    const listParent = friendsRow.parentElement;

    if (!widgetContainer) {
        widgetContainer = document.createElement("li");
        widgetContainer.id = "vc-auto-quests-sidebar-widget";
    }

    if (widgetContainer.parentElement !== listParent || widgetContainer.nextElementSibling !== friendsRow) {
        listParent.insertBefore(widgetContainer, friendsRow);
    }

    if (!reactRoot) {
        reactRoot = createRoot(widgetContainer);
    }
    reactRoot.render(<SafeQuestWidget />);
}

function unmountWidget() {
    if (reactRoot) {
        try { reactRoot.unmount(); } catch { }
        reactRoot = null;
    }
    if (widgetContainer) {
        widgetContainer.remove();
        widgetContainer = null;
    }
}

export default definePlugin({
    name: "AutoQuests",
    description: "Автоматически принимает и выполняет квесты с защитой (реальный темп, хвост сессии, фильтр наград Orbs). Ctrl+Shift+Q / Alt+Q — сбор наград.",
    authors: [{ name: "Giraf1k", id: 831099667050922035n }],
    settings,

    start() {
        isStopped = false;
        window.addEventListener("keydown", handleKeydown, true);

        domObserver = new MutationObserver(() => {
            if (widgetContainer?.isConnected || mountRafId !== null) return;
            mountRafId = requestAnimationFrame(() => {
                mountRafId = null;
                if (!widgetContainer?.isConnected && document.querySelector('a[href="/channels/@me"]')) {
                    mountWidget();
                }
            });
        });
        domObserver.observe(document.body, { childList: true, subtree: true });

        mountWidget();
        scheduleNextCheck(randomInt(2500, 4000));
    },

    stop() {
        isStopped = true;
        window.removeEventListener("keydown", handleKeydown, true);
        if (domObserver) domObserver.disconnect();
        if (mountRafId !== null) {
            cancelAnimationFrame(mountRafId);
            mountRafId = null;
        }
        if (checkTimeoutId) {
            clearTimeout(checkTimeoutId);
            checkTimeoutId = null;
        }
        activeCleanup?.();
        unmountWidget();
        if (attachedStoreListener && typeof cachedQuestsStore?.removeChangeListener === "function") {
            cachedQuestsStore.removeChangeListener(onQuestsStoreChange);
        }
        attachedStoreListener = false;
        cachedQuestsStore = null;
        isRunning = false;
        currentState = { status: "idle" };
    }
});
