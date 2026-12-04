/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { findByPropsLazy, findLazy } from "@webpack";
import { FluxDispatcher, RestAPI, showToast } from "@webpack/common";

import { t } from "./i18n";
import {
    type DiscordQuest,
    getAllQuests,
    getQuestMeta,
    getReadyQuests,
    isQuestEnrollable,
    isQuestRunnable,
    type QuestMeta,
    refreshQuestsFromServer
} from "./quests";
import { logger } from "./settings";
import { setQuestState, setRunningProgress, syncReadyState } from "./state";

const RunningGameStore = findByPropsLazy("getRunningGames", "getGameForPID");
const ChannelStore = findLazy(m => m?.__proto__?.getAllThreadsForParent || m?.getSortedPrivateChannels);
const GuildChannelStore = findByPropsLazy("getSFWDefaultChannel", "getAllGuilds");

let isRunning = false;
let isChecking = false;
let isStopped = false;
let checkTimeoutId: ReturnType<typeof setTimeout> | null = null;
let storeDebounceId: ReturnType<typeof setTimeout> | null = null;
let activeAbort: AbortController | null = null;
let enrollBlockedUntil = 0;
const notifiedQuests = new Set<string>();

function randomInt(min: number, max: number): number {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.resolve();

    return new Promise(resolve => {
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);

        function onAbort() {
            clearTimeout(timer);
            resolve();
        }

        signal?.addEventListener("abort", onAbort, { once: true });
    });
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

async function enrollAvailableQuests(quests: DiscordQuest[], signal?: AbortSignal): Promise<boolean> {
    if (Date.now() < enrollBlockedUntil) return false;
    let enrolledAny = false;

    for (const q of quests) {
        if (isStopped || signal?.aborted || Date.now() < enrollBlockedUntil) break;
        if (!isQuestEnrollable(q)) continue;

        try {
            await RestAPI.post({
                url: `/quests/${q.id}/enroll`,
                body: { location: 11, is_targeted: false }
            });
            enrolledAny = true;
            await sleep(randomInt(1200, 2800), signal);
        } catch (err: any) {
            const status = err?.status ?? err?.httpStatus ?? null;
            const retryAfter = getRetryAfterSeconds(err);

            if (status === 429 || retryAfter !== null) {
                const cooldownMs = (retryAfter ?? 60) * 1000 + randomInt(1000, 3000);
                enrollBlockedUntil = Math.max(enrollBlockedUntil, Date.now() + cooldownMs);
                logger.warn(`Rate limit (429) on quest enroll, pausing for ${Math.ceil(cooldownMs / 1000)}s`);
                break;
            }
        }
    }

    return enrolledAny;
}

function notifyReadyQuests(): DiscordQuest[] {
    const str = t();
    const readyQuests = getReadyQuests();
    for (const q of readyQuests) {
        if (!notifiedQuests.has(q.id)) {
            notifiedQuests.add(q.id);
            showToast({
                text: str.toastQuestReady(q.config?.messages?.questName ?? str.taskQuest),
                variant: "success"
            });
        }
    }
    return readyQuests;
}

async function runVideoQuest(quest: DiscordQuest, meta: QuestMeta, signal: AbortSignal): Promise<void> {
    // 1:1 real-time video pacing with jittered progress reports (~10-14s)
    const watchStartMs = Date.now();
    const baseProgress = meta.progress;
    let secondsDone = meta.progress;
    let nextReportAt = Date.now() + randomInt(9500, 13500);

    while (secondsDone < meta.target && !signal.aborted) {
        const realElapsed = Math.floor((Date.now() - watchStartMs) / 1000);
        const liveSeconds = Math.min(meta.target, baseProgress + realElapsed);
        secondsDone = liveSeconds;

        setRunningProgress(meta.questName, secondsDone, meta.target, meta.taskKind);

        if (Date.now() >= nextReportAt || liveSeconds >= meta.target) {
            const jitterFraction = liveSeconds >= meta.target ? 0 : Math.random() * 0.4;
            await RestAPI.post({
                url: `/quests/${quest.id}/video-progress`,
                body: { timestamp: Math.min(meta.target, liveSeconds + jitterFraction) }
            });
            nextReportAt = Date.now() + randomInt(9500, 14000);
        }

        if (liveSeconds >= meta.target) break;
        await sleep(1000, signal);
    }
}

async function runPlayQuest(quest: DiscordQuest, meta: QuestMeta, signal: AbortSignal): Promise<void> {
    const pid = randomInt(1000, 31000);
    const res = await RestAPI.get({ url: `/applications/public?application_ids=${meta.appId}` });
    if (signal.aborted) return;

    const appData = res.body?.[0];
    const resolvedName = appData?.name || meta.appName;
    const resolvedId = appData?.id || meta.appId;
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
        start: Date.now()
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

    await new Promise<void>(resolve => {
        let tailTimer: ReturnType<typeof setTimeout> | null = null;
        let tailStarted = false;
        let cleaned = false;

        const cleanup = () => {
            if (cleaned) return;
            cleaned = true;
            if (tailTimer) {
                clearTimeout(tailTimer);
                tailTimer = null;
            }
            signal.removeEventListener("abort", cleanup);
            FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);
            RunningGameStore.getRunningGames = originalGetRunningGames;
            RunningGameStore.getGameForPID = originalGetGameForPID;
            FluxDispatcher.dispatch({
                type: "RUNNING_GAMES_CHANGE",
                removed: [fakeGame],
                added: realGames,
                games: realGames
            });
            resolve();
        };

        const onHeartbeat = (data: any) => {
            if (data?.questId && data.questId !== quest.id) return;
            const progress = Math.floor(data?.userStatus?.progress?.PLAY_ON_DESKTOP?.value ?? 0);

            if (progress >= meta.target && !tailStarted) {
                tailStarted = true;
                FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);

                // Session tail (1-3 min): keep game active briefly after reaching 100%
                const tailMs = randomInt(60_000, 180_000);
                setRunningProgress(meta.questName, meta.target, meta.target, "tail");
                tailTimer = setTimeout(cleanup, tailMs);
                return;
            }

            if (!tailStarted) {
                setRunningProgress(meta.questName, progress, meta.target, meta.taskKind);
            }
        };

        signal.addEventListener("abort", cleanup, { once: true });
        FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);
    });
}

async function runStreamQuest(quest: DiscordQuest, meta: QuestMeta, signal: AbortSignal): Promise<void> {
    const channelId = ChannelStore.getSortedPrivateChannels()?.[0]?.id
        ?? (Object.values(GuildChannelStore.getAllGuilds() ?? {}) as any[])
            .find(x => x != null && x.VOCAL?.length > 0)?.VOCAL[0]?.channel?.id;

    if (!channelId) {
        logger.warn(`No available channel to stream for quest "${meta.questName}"`);
        return;
    }

    const streamKey = `call:${channelId}:1`;
    let sentHeartbeat = false;

    try {
        while (!signal.aborted) {
            const res = await RestAPI.post({
                url: `/quests/${quest.id}/heartbeat`,
                body: { stream_key: streamKey, terminal: false }
            });
            sentHeartbeat = true;
            const progress = res.body?.progress?.STREAM_ON_DESKTOP?.value ?? 0;

            if (progress >= meta.target) {
                // Session tail (1-3 min) before ending stream
                const tailEndAt = Date.now() + randomInt(60_000, 180_000);
                setRunningProgress(meta.questName, meta.target, meta.target, "tail");

                while (Date.now() < tailEndAt && !signal.aborted) {
                    const waitMs = Math.min(randomInt(24_000, 32_000), Math.max(1000, tailEndAt - Date.now()));
                    await sleep(waitMs, signal);
                    if (signal.aborted || Date.now() >= tailEndAt) break;
                    await RestAPI.post({
                        url: `/quests/${quest.id}/heartbeat`,
                        body: { stream_key: streamKey, terminal: false }
                    });
                }
                break;
            }

            setRunningProgress(meta.questName, progress, meta.target, meta.taskKind);
            // Native heartbeat interval with slight jitter (24-32s)
            await sleep(randomInt(24_000, 32_000), signal);
        }
    } finally {
        if (sentHeartbeat) {
            await RestAPI.post({
                url: `/quests/${quest.id}/heartbeat`,
                body: { stream_key: streamKey, terminal: true }
            }).catch(() => { });
        }
    }
}

export function scheduleNextCheck(delayMs?: number) {
    if (isStopped) return;
    if (checkTimeoutId) clearTimeout(checkTimeoutId);
    const delay = delayMs ?? randomInt(300_000, 600_000);
    checkTimeoutId = setTimeout(() => {
        void checkAndRunQuests();
    }, delay);
}

export function handleQuestsStoreChange() {
    syncReadyState();

    // Реагируем на появление новых доступных квестов в сторе без сетевого спама (debounce 2.5с)
    if (isStopped || isRunning || isChecking) return;
    const hasPending = getAllQuests().some(q => isQuestEnrollable(q) || isQuestRunnable(q));
    if (!hasPending) return;

    if (storeDebounceId) clearTimeout(storeDebounceId);
    storeDebounceId = setTimeout(() => {
        storeDebounceId = null;
        if (!isStopped && !isRunning && !isChecking) {
            void checkAndRunQuests();
        }
    }, 2500);
}

export async function checkAndRunQuests(options: { manual?: boolean; } = {}): Promise<void> {
    if (isStopped || isChecking) return;
    isChecking = true;

    try {
        if (options.manual && !isRunning) {
            await refreshQuestsFromServer();
        }

        let allQuests = getAllQuests();
        if (allQuests.length === 0) {
            scheduleNextCheck();
            return;
        }

        const enrolledAny = await enrollAvailableQuests(allQuests);
        if (isStopped) return;

        // Перечитываем стор после enroll, чтобы сразу увидеть принятые квесты
        if (enrolledAny) {
            await sleep(500);
            allQuests = getAllQuests();
        }

        const readyQuests = notifyReadyQuests();

        if (isRunning) {
            syncReadyState();
            scheduleNextCheck();
            return;
        }

        const activeQuest = allQuests.find(isQuestRunnable);
        if (!activeQuest) {
            const fallbackName = t().taskQuest;
            const readyQuestNames = readyQuests.map(q => q.config?.messages?.questName ?? fallbackName);
            setQuestState(readyQuests.length > 0
                ? { status: "ready", readyCount: readyQuests.length, readyQuestNames }
                : { status: "done", readyCount: 0, readyQuestNames: [] }
            );
            scheduleNextCheck();
            return;
        }

        const meta = getQuestMeta(activeQuest);
        const controller = new AbortController();
        activeAbort = controller;
        isRunning = true;
        isChecking = false;

        setRunningProgress(meta.questName, meta.progress, meta.target, meta.taskKind);

        try {
            if (meta.taskName === "WATCH_VIDEO" || meta.taskName === "WATCH_VIDEO_ON_MOBILE") {
                await runVideoQuest(activeQuest, meta, controller.signal);
            } else if (meta.taskName === "PLAY_ON_DESKTOP") {
                await runPlayQuest(activeQuest, meta, controller.signal);
            } else if (meta.taskName === "STREAM_ON_DESKTOP") {
                await runStreamQuest(activeQuest, meta, controller.signal);
            }
        } catch (e) {
            logger.error("Quest execution failed:", e);
        } finally {
            if (activeAbort === controller) activeAbort = null;
            isRunning = false;
            if (!isStopped) scheduleNextCheck(randomInt(2000, 5000));
        }
    } catch (e) {
        logger.error("checkAndRunQuests failed:", e);
        if (!isStopped) scheduleNextCheck();
    } finally {
        isChecking = false;
    }
}

export function startRunner() {
    isStopped = false;
    scheduleNextCheck(randomInt(2500, 4000));
}

export function stopRunner() {
    isStopped = true;
    if (checkTimeoutId) {
        clearTimeout(checkTimeoutId);
        checkTimeoutId = null;
    }
    if (storeDebounceId) {
        clearTimeout(storeDebounceId);
        storeDebounceId = null;
    }
    activeAbort?.abort();
    activeAbort = null;
    isRunning = false;
    isChecking = false;
}
