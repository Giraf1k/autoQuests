/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { type PluginNative } from "@utils/types";
import { findByCodeLazy, findByPropsLazy, findLazy } from "@webpack";
import { FluxDispatcher, RestAPI, showToast, UserStore } from "@webpack/common";

import { t } from "./i18n";
import {
    type DiscordQuest,
    getAllQuests,
    getPrimaryTaskName,
    getQuestMeta,
    getReadyQuests,
    isQuestEnrollable,
    isQuestRunnable,
    markActivityQuestFailed,
    type QuestMeta,
    refreshQuestsFromServer
} from "./quests";
import { ACTIVITY_ACHIEVEMENT_TASK, CONSOLE_PLAY_TASKS, logger, settings } from "./settings";
import { setQuestState, setRunningProgress, syncReadyState } from "./state";

const RunningGameStore = findByPropsLazy("getRunningGames", "getGameForPID");
const ChannelStore = findLazy(m => m?.__proto__?.getAllThreadsForParent || m?.getSortedPrivateChannels);
const GuildChannelStore = findByPropsLazy("getSFWDefaultChannel", "getAllGuilds");
const getApplicationProxyTicket = findByCodeLazy(".expiresAt>", ".ticket;") as (
    applicationId: string,
    channelId?: string
) => Promise<{ prefetched: boolean; ticket: string; }>;

let isRunning = false;
let isChecking = false;
let isStopped = false;
let checkTimeoutId: ReturnType<typeof setTimeout> | null = null;
let storeDebounceId: ReturnType<typeof setTimeout> | null = null;
let deauthTimeoutId: ReturnType<typeof setTimeout> | null = null;
let activeAbort: AbortController | null = null;
let activeActivityAppId: string | null = null;
let enrollBlockedUntil = 0;
const notifiedQuests = new Set<string>();

interface PendingDeauthEntry {
    userId: string;
    appId: string;
    revokeAfter: number;
}

const PENDING_DEAUTH_STORAGE_KEY = "vc-autoquests-pending-deauth";
const DEAUTH_MIN_DELAY_MS = 20 * 60_000;
const DEAUTH_MAX_DELAY_MS = 45 * 60_000;
const DEAUTH_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

function getNative(): PluginNative<typeof import("./native")> | undefined {
    return VencordNative?.pluginHelpers?.AutoQuests as PluginNative<typeof import("./native")> | undefined;
}

function randomInt(min: number, max: number): number {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function generateInstanceId(): string {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
    return `cl-${Date.now()}-${hex}`;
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

function getActiveRealGameName(): string | null {
    if (!settings.store.pauseWhilePlaying) return null;
    try {
        const games = RunningGameStore?.getRunningGames?.();
        if (!Array.isArray(games)) return null;
        const visibleGame = games.find((g: any) => g && !g.hidden);
        return visibleGame ? String(visibleGame.name || visibleGame.processName || "Game") : null;
    } catch {
        return null;
    }
}

function canRunQuestNow(quest: DiscordQuest, pausedGameName: string | null): boolean {
    if (pausedGameName && getPrimaryTaskName(quest) === "PLAY_ON_DESKTOP") {
        return false;
    }
    return true;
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

async function enrollSingleQuest(quest: DiscordQuest, signal?: AbortSignal): Promise<boolean> {
    if (isStopped || signal?.aborted || Date.now() < enrollBlockedUntil) return false;

    try {
        await RestAPI.post({
            url: `/quests/${quest.id}/enroll`,
            body: { location: 11, is_targeted: false }
        });
        // Brief natural delay before starting the enrolled quest
        await sleep(randomInt(2000, 4200), signal);
        return true;
    } catch (err: any) {
        const status = err?.status ?? err?.httpStatus ?? null;
        const retryAfter = getRetryAfterSeconds(err);

        if (status === 429 || retryAfter !== null) {
            const cooldownMs = (retryAfter ?? 60) * 1000 + randomInt(1000, 3000);
            enrollBlockedUntil = Math.max(enrollBlockedUntil, Date.now() + cooldownMs);
            logger.warn(`Rate limit (429) on quest enroll, pausing for ${Math.ceil(cooldownMs / 1000)}s`);
        } else {
            logger.warn(`Failed to enroll in quest ${quest.id}:`, err);
        }
        return false;
    }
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
    if (getActiveRealGameName()) return;

    const pid = randomInt(1000, 31000);
    const res = await RestAPI.get({ url: `/applications/public?application_ids=${meta.appId}` });
    if (signal.aborted || getActiveRealGameName()) return;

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

    const hadOwnGetRunningGames = Object.prototype.hasOwnProperty.call(RunningGameStore, "getRunningGames");
    const hadOwnGetGameForPID = Object.prototype.hasOwnProperty.call(RunningGameStore, "getGameForPID");
    const originalGetRunningGames = RunningGameStore.getRunningGames;
    const originalGetGameForPID = RunningGameStore.getGameForPID;
    const getRealGames = (): any[] => {
        try {
            const list = originalGetRunningGames.call(RunningGameStore);
            return Array.isArray(list) ? list.filter((g: any) => g && g.pid !== pid) : [];
        } catch {
            return [];
        }
    };

    RunningGameStore.getRunningGames = () => [...getRealGames(), fakeGame];
    RunningGameStore.getGameForPID = (p: number) => (p === pid ? fakeGame : originalGetGameForPID.call(RunningGameStore, p));

    FluxDispatcher.dispatch({
        type: "RUNNING_GAMES_CHANGE",
        removed: [],
        added: [fakeGame],
        games: RunningGameStore.getRunningGames()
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

            if (hadOwnGetRunningGames) RunningGameStore.getRunningGames = originalGetRunningGames;
            else delete RunningGameStore.getRunningGames;

            if (hadOwnGetGameForPID) RunningGameStore.getGameForPID = originalGetGameForPID;
            else delete RunningGameStore.getGameForPID;

            const restoredGames = getRealGames();
            FluxDispatcher.dispatch({
                type: "RUNNING_GAMES_CHANGE",
                removed: [fakeGame],
                added: [],
                games: restoredGames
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

async function runConsolePlayQuest(quest: DiscordQuest, meta: QuestMeta, signal: AbortSignal): Promise<void> {
    let sentHeartbeat = false;

    try {
        while (!signal.aborted) {
            const res = await RestAPI.post({
                url: `/quests/${quest.id}/heartbeat`,
                body: { application_id: meta.appId, terminal: false }
            });
            sentHeartbeat = true;

            const progress = Math.floor(res.body?.progress?.[meta.taskName]?.value ?? 0);
            const completed = Boolean(res.body?.completed_at) || progress >= meta.target;

            if (completed) {
                // Session tail (1-3 min) before ending console heartbeat session
                const tailEndAt = Date.now() + randomInt(60_000, 180_000);
                setRunningProgress(meta.questName, meta.target, meta.target, "tail");

                while (Date.now() < tailEndAt && !signal.aborted) {
                    const waitMs = Math.min(randomInt(55_000, 65_000), Math.max(1000, tailEndAt - Date.now()));
                    await sleep(waitMs, signal);
                    if (signal.aborted || Date.now() >= tailEndAt) break;
                    await RestAPI.post({
                        url: `/quests/${quest.id}/heartbeat`,
                        body: { application_id: meta.appId, terminal: false }
                    });
                }
                break;
            }

            setRunningProgress(meta.questName, progress, meta.target, meta.taskKind);
            // Native ~60s heartbeat interval with slight jitter
            const remainingMs = Math.max(1000, (meta.target - progress) * 1000);
            const intervalMs = remainingMs <= 60_000 ? remainingMs + randomInt(1000, 3000) : randomInt(55_000, 65_000);
            await sleep(intervalMs, signal);
        }
    } finally {
        if (sentHeartbeat) {
            await RestAPI.post({
                url: `/quests/${quest.id}/heartbeat`,
                body: { application_id: meta.appId, terminal: true }
            }).catch(() => { });
        }
    }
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

async function waitWithCountdown(
    totalSeconds: number,
    onTick: (remainingSeconds: number) => void,
    signal: AbortSignal
): Promise<void> {
    const endAt = Date.now() + totalSeconds * 1000;
    while (!signal.aborted) {
        const remaining = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
        onTick(remaining);
        if (remaining <= 0) break;
        await sleep(Math.min(1000, Math.max(100, endAt - Date.now())), signal);
    }
}

async function fetchOAuthTokens(): Promise<Array<{ id?: string; application?: { id?: string; }; }>> {
    try {
        const res = await RestAPI.get({ url: "/oauth2/tokens" });
        return Array.isArray(res?.body) ? res.body : [];
    } catch {
        return [];
    }
}

async function getApplicationGrantId(appId: string): Promise<string | null> {
    const tokens = await fetchOAuthTokens();
    const match = tokens.find(t => t?.application?.id === appId && typeof t?.id === "string");
    return match?.id ?? null;
}

function loadPendingDeauths(): PendingDeauthEntry[] {
    try {
        const raw = localStorage.getItem(PENDING_DEAUTH_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((e): e is PendingDeauthEntry =>
            e != null &&
            typeof e.userId === "string" &&
            typeof e.appId === "string" &&
            typeof e.revokeAfter === "number" &&
            Number.isFinite(e.revokeAfter)
        );
    } catch {
        return [];
    }
}

function savePendingDeauths(entries: PendingDeauthEntry[]) {
    try {
        if (entries.length === 0) localStorage.removeItem(PENDING_DEAUTH_STORAGE_KEY);
        else localStorage.setItem(PENDING_DEAUTH_STORAGE_KEY, JSON.stringify(entries));
    } catch { }
}

function queueDeferredDeauth(appId: string) {
    const userId = UserStore.getCurrentUser()?.id;
    if (!userId) return;

    const revokeAfter = Date.now() + randomInt(DEAUTH_MIN_DELAY_MS, DEAUTH_MAX_DELAY_MS);
    const entries = loadPendingDeauths().filter(e => !(e.userId === userId && e.appId === appId));
    entries.push({ userId, appId, revokeAfter });
    savePendingDeauths(entries);
    scheduleDeauthCheck();
}

function scheduleDeauthCheck(explicitDelayMs?: number) {
    if (isStopped) return;
    if (deauthTimeoutId) {
        clearTimeout(deauthTimeoutId);
        deauthTimeoutId = null;
    }

    const userId = UserStore.getCurrentUser()?.id;
    if (!userId && explicitDelayMs == null) return;

    let delay = explicitDelayMs;
    if (delay == null) {
        const mine = loadPendingDeauths().filter(e => e.userId === userId);
        if (mine.length === 0) return;
        const earliest = Math.min(...mine.map(e => e.revokeAfter));
        delay = Math.max(5000, earliest - Date.now());
    }

    deauthTimeoutId = setTimeout(() => {
        deauthTimeoutId = null;
        void processPendingDeauths();
    }, delay);
}

async function processPendingDeauths(): Promise<void> {
    if (isStopped) return;
    const userId = UserStore.getCurrentUser()?.id;
    if (!userId) return;

    const now = Date.now();
    const allEntries = loadPendingDeauths().filter(e => now - e.revokeAfter < DEAUTH_MAX_AGE_MS);
    const due = allEntries.filter(e => e.userId === userId && e.revokeAfter <= now && e.appId !== activeActivityAppId);

    if (due.length === 0) {
        savePendingDeauths(allEntries);
        scheduleDeauthCheck();
        return;
    }

    const tokens = await fetchOAuthTokens();
    const processedKeys = new Set<string>();

    for (const entry of due) {
        if (isStopped) break;
        const key = `${entry.userId}:${entry.appId}`;
        const grantId = tokens.find(tok => tok?.application?.id === entry.appId && typeof tok?.id === "string")?.id;

        if (!grantId) {
            processedKeys.add(key);
            continue;
        }

        try {
            await RestAPI.del({ url: `/oauth2/tokens/${encodeURIComponent(grantId)}` });
            processedKeys.add(key);
            await sleep(randomInt(2000, 4000));
        } catch (err) {
            logger.warn(`Deferred OAuth token cleanup failed for app ${entry.appId}:`, err);
        }
    }

    const remaining = allEntries.filter(e => !processedKeys.has(`${e.userId}:${e.appId}`));
    savePendingDeauths(remaining);
    scheduleDeauthCheck();
}

async function runAchievementQuest(quest: DiscordQuest, meta: QuestMeta, signal: AbortSignal): Promise<void> {
    const native = getNative();
    if (!native?.authorizeActivity || !native?.sendActivityProgress) {
        logger.warn("AutoQuests native helper unavailable; restart Discord completely to enable Activity quests.");
        return;
    }

    const appId = meta.appId;
    if (!/^[1-9]\d{0,19}$/.test(appId)) {
        logger.warn(`Invalid activity appId for quest "${meta.questName}": ${appId}`);
        markActivityQuestFailed(quest.id);
        return;
    }

    const totalSteps = Math.max(1, Math.round(meta.target));
    const currentStep = Math.max(0, Math.min(totalSteps, Math.floor(meta.progress)));
    if (currentStep >= totalSteps) return;

    const remainingSteps = totalSteps - currentStep;
    const stepDelays = Array.from({ length: remainingSteps }, (_, idx) => {
        if (totalSteps === 1) return randomInt(65, 145);
        return idx === 0 ? randomInt(40, 80) : randomInt(45, 100);
    });
    const tailSeconds = randomInt(25, 55);

    const instanceId = generateInstanceId();
    const userAgent = navigator.userAgent;

    activeActivityAppId = appId;
    let hadAuthorization = true;
    let createdNewAuthorization = false;

    try {
        hadAuthorization = (await getApplicationGrantId(appId)) !== null;
        if (signal.aborted) return;

        let proxyTicket: string | undefined;
        try {
            proxyTicket = (await getApplicationProxyTicket(appId))?.ticket;
        } catch { }
        if (signal.aborted) return;

        let authCode: string | null = null;
        try {
            const query = new URLSearchParams({
                client_id: appId,
                response_type: "code",
                scope: "identify applications.entitlements",
                state: ""
            });
            const authRes = await RestAPI.post({
                url: `/oauth2/authorize?${query.toString()}`,
                body: { authorize: true }
            });
            const location = authRes?.body?.location;
            authCode = location ? new URL(location).searchParams.get("code") : null;
            createdNewAuthorization = Boolean(authCode) && !hadAuthorization;
        } catch (err) {
            logger.warn(`Activity OAuth2 authorization failed for "${meta.questName}":`, err);
            markActivityQuestFailed(quest.id);
            return;
        }

        if (!authCode || signal.aborted) {
            if (!signal.aborted) markActivityQuestFailed(quest.id);
            return;
        }

        const authResult = await native.authorizeActivity(appId, authCode, quest.id, instanceId, proxyTicket, userAgent);
        if (signal.aborted) return;

        if (!authResult.token) {
            logger.warn(`Activity backend auth failed for "${meta.questName}": ${authResult.error}`);
            // Mark unsupported/custom backends so we don't retry them in a loop
            if (authResult.status && authResult.status >= 400 && authResult.status < 500) {
                markActivityQuestFailed(quest.id);
            }
            return;
        }

        // Send progress step-by-step with realistic play intervals instead of 0 -> 100% instantly
        let completedStep = currentStep;
        for (let i = 0; i < stepDelays.length; i++) {
            if (signal.aborted) return;

            const nextStep = currentStep + i + 1;
            const futureStepsSeconds = stepDelays.slice(i + 1).reduce((a, b) => a + b, 0) + tailSeconds;

            await waitWithCountdown(stepDelays[i], rem => {
                setRunningProgress(meta.questName, completedStep, totalSteps, "activity", {
                    etaSeconds: rem + futureStepsSeconds,
                    isStepProgress: true
                });
            }, signal);

            if (signal.aborted) return;

            const progressRes = await native.sendActivityProgress(
                appId,
                authResult.token,
                nextStep,
                quest.id,
                instanceId,
                proxyTicket,
                userAgent
            );

            if (!progressRes.success) {
                logger.warn(`Activity progress step ${nextStep}/${totalSteps} failed for "${meta.questName}": ${progressRes.error}`);
                if (progressRes.status && progressRes.status >= 400 && progressRes.status < 500) {
                    markActivityQuestFailed(quest.id);
                }
                return;
            }

            completedStep = nextStep;
            setRunningProgress(meta.questName, completedStep, totalSteps, "activity", {
                etaSeconds: futureStepsSeconds,
                isStepProgress: true
            });
        }

        // Natural session tail after reaching 100%
        if (!signal.aborted) {
            await waitWithCountdown(tailSeconds, rem => {
                setRunningProgress(meta.questName, totalSteps, totalSteps, "tail", {
                    etaSeconds: rem,
                    isStepProgress: true
                });
            }, signal);
        }
    } finally {
        if (activeActivityAppId === appId) activeActivityAppId = null;
        // Schedule deferred OAuth cleanup (20-45 min later) instead of revoking immediately
        if (createdNewAuthorization) {
            queueDeferredDeauth(appId);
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

    // React to newly arrived quests in the store without spamming network requests (2.5s debounce)
    if (isStopped || isRunning || isChecking) return;
    const pausedGameName = getActiveRealGameName();
    const hasPending = getAllQuests().some(q => (isQuestEnrollable(q) || isQuestRunnable(q)) && canRunQuestNow(q, pausedGameName));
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

        const readyQuests = notifyReadyQuests();

        if (isRunning) {
            syncReadyState();
            scheduleNextCheck();
            return;
        }

        const pausedGameName = getActiveRealGameName();

        // 1. Prefer an already enrolled quest we can safely run right now
        let activeQuest = allQuests.find(q => isQuestRunnable(q) && canRunQuestNow(q, pausedGameName));

        // 2. Otherwise enroll only the single next quest we intend to run now (no batch enrolling)
        if (!activeQuest) {
            const nextToEnroll = allQuests.find(q => isQuestEnrollable(q) && canRunQuestNow(q, pausedGameName));
            if (nextToEnroll) {
                if (Date.now() < enrollBlockedUntil) {
                    if (options.manual) {
                        const waitSec = Math.max(1, Math.ceil((enrollBlockedUntil - Date.now()) / 1000));
                        showToast({ text: t().toastRateLimited(waitSec) });
                    }
                } else {
                    const enrolled = await enrollSingleQuest(nextToEnroll);
                    if (isStopped) return;
                    if (enrolled) {
                        allQuests = getAllQuests();
                        activeQuest = allQuests.find(q => q.id === nextToEnroll.id && isQuestRunnable(q));
                        // If gateway hasn't updated QuestsStore yet, pull fresh quest state explicitly
                        if (!activeQuest) {
                            await refreshQuestsFromServer();
                            if (isStopped) return;
                            allQuests = getAllQuests();
                            activeQuest = allQuests.find(q => q.id === nextToEnroll.id && isQuestRunnable(q))
                                ?? allQuests.find(q => isQuestRunnable(q) && canRunQuestNow(q, getActiveRealGameName()));
                        }
                    }
                }
            }
        }

        if (!activeQuest) {
            const str = t();
            const hasPausedGameQuest = Boolean(pausedGameName) && allQuests.some(q => isQuestEnrollable(q) || isQuestRunnable(q));
            if (options.manual && hasPausedGameQuest && pausedGameName) {
                showToast({ text: str.toastPausedByGame(pausedGameName) });
            }

            const readyQuestNames = readyQuests.map(q => q.config?.messages?.questName ?? str.taskQuest);
            setQuestState(readyQuests.length > 0
                ? { status: "ready", readyCount: readyQuests.length, readyQuestNames }
                : { status: "done", readyCount: 0, readyQuestNames: [], pausedGameName: hasPausedGameQuest ? (pausedGameName ?? undefined) : undefined }
            );
            scheduleNextCheck();
            return;
        }

        const meta = getQuestMeta(activeQuest);
        const controller = new AbortController();
        activeAbort = controller;
        isRunning = true;
        isChecking = false;

        setRunningProgress(meta.questName, meta.progress, meta.target, meta.taskKind, {
            isStepProgress: meta.taskKind === "activity"
        });

        try {
            if (meta.taskName === "WATCH_VIDEO" || meta.taskName === "WATCH_VIDEO_ON_MOBILE") {
                await runVideoQuest(activeQuest, meta, controller.signal);
            } else if (meta.taskName === "PLAY_ON_DESKTOP") {
                await runPlayQuest(activeQuest, meta, controller.signal);
            } else if ((CONSOLE_PLAY_TASKS as readonly string[]).includes(meta.taskName)) {
                await runConsolePlayQuest(activeQuest, meta, controller.signal);
            } else if (meta.taskName === "STREAM_ON_DESKTOP") {
                await runStreamQuest(activeQuest, meta, controller.signal);
            } else if (meta.taskName === ACTIVITY_ACHIEVEMENT_TASK) {
                await runAchievementQuest(activeQuest, meta, controller.signal);
            }
        } catch (e) {
            logger.error("Quest execution failed:", e);
        } finally {
            if (activeAbort === controller) activeAbort = null;
            isRunning = false;
            // Randomized pause up to 1 minute between consecutive quests
            if (!isStopped) scheduleNextCheck(randomInt(25_000, 60_000));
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
    scheduleDeauthCheck(randomInt(12_000, 22_000));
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
    if (deauthTimeoutId) {
        clearTimeout(deauthTimeoutId);
        deauthTimeoutId = null;
    }
    activeAbort?.abort();
    activeAbort = null;
    activeActivityAppId = null;
    isRunning = false;
    isChecking = false;
}
