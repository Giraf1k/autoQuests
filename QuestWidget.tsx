/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import ErrorBoundary from "@components/ErrorBoundary";
import { createRoot, React } from "@webpack/common";

import { t } from "./i18n";
import { claimAllQuests } from "./quests";
import { checkAndRunQuests } from "./runners";
import { type TaskKind, useQuestState } from "./state";

let domObserver: MutationObserver | null = null;
let widgetContainer: HTMLElement | null = null;
let reactRoot: ReturnType<typeof createRoot> | null = null;
let mountRafId: number | null = null;

function getTaskLabel(kind?: TaskKind): string {
    const str = t();
    switch (kind) {
        case "video": return str.taskVideo;
        case "play": return str.taskGame;
        case "stream": return str.taskStream;
        case "activity": return str.taskActivity;
        case "tail": return str.taskTail;
        default: return str.taskQuest;
    }
}

function QuestWidget() {
    const state = useQuestState();
    const str = t();
    const hasReady = state.readyCount != null && state.readyCount > 0;
    const percent = state.total ? Math.min(100, Math.floor(((state.progress ?? 0) / state.total) * 100)) : 0;
    const remainingSeconds = state.etaSeconds != null
        ? state.etaSeconds
        : state.total
            ? Math.max(0, state.total - (state.progress ?? 0))
            : 0;
    const isFinishing = state.taskKind === "tail" || (state.total != null && (state.progress ?? 0) >= state.total);

    return (
        <div className={`vc-aquests-card ${state.status === "running" ? "vc-aquests-card-running" : hasReady ? "vc-aquests-card-ready" : ""}`}>
            <div className="vc-aquests-header">
                <span className={`vc-aquests-badge ${state.status === "running" ? "vc-aquests-badge-running" : hasReady ? "vc-aquests-badge-ready" : ""}`}>
                    {state.status === "running" ? "⚡ AutoQuests" : hasReady ? str.badgeRewardsReady(state.readyCount!) : "⚡ AutoQuests"}
                </span>

                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    {state.status === "running" && state.total && (
                        <span className="vc-aquests-time">
                            {isFinishing
                                ? str.finishing
                                : str.etaMin(Math.max(1, Math.ceil(remainingSeconds / 60)))}
                        </span>
                    )}
                    <button
                        className="vc-aquests-refresh-btn"
                        onClick={() => void checkAndRunQuests({ manual: true })}
                        title={str.refreshTooltip}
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
                        <div className="vc-aquests-bar-fill" style={{ width: `${percent}%` }} />
                    </div>

                    <div className="vc-aquests-stats">
                        <span>{getTaskLabel(state.taskKind)}</span>
                        <span>
                            {Math.min(state.progress ?? 0, state.total)}/{state.total}{state.isStepProgress ? "" : str.secondsSuffix} ({percent}%)
                        </span>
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
                        {str.readyDesc}
                    </div>
                </>
            )}

            {state.status === "done" && !hasReady && (
                <div className="vc-aquests-done-text" style={{ margin: "4px 0" }}>
                    {str.allDone}
                </div>
            )}

            {state.status === "idle" && !hasReady && (
                <div className="vc-aquests-idle-text" style={{ margin: "4px 0" }}>
                    {str.searching}
                </div>
            )}

            <button
                className={`vc-aquests-claim-btn ${hasReady ? "" : "vc-aquests-claim-btn-secondary"}`}
                onClick={claimAllQuests}
                title={str.claimTooltip}
            >
                <span>{hasReady ? str.claimAll(state.readyCount!) : str.claimRewards}</span>
            </button>
        </div>
    );
}

const SafeQuestWidget = ErrorBoundary.wrap(QuestWidget, { noop: true });

function mountWidget() {
    const friendsLink = document.querySelector('a[href="/channels/@me"]');
    if (!friendsLink) return;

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

export function startWidgetMount() {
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
}

export function stopWidgetMount() {
    if (domObserver) {
        domObserver.disconnect();
        domObserver = null;
    }
    if (mountRafId !== null) {
        cancelAnimationFrame(mountRafId);
        mountRafId = null;
    }
    if (reactRoot) {
        try { reactRoot.unmount(); } catch { }
        reactRoot = null;
    }
    if (widgetContainer) {
        widgetContainer.remove();
        widgetContainer = null;
    }
}
