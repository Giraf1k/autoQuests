/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Logger } from "@utils/Logger";
import { OptionType } from "@utils/types";

export const logger = new Logger("AutoQuests");

export const STANDARD_SUPPORTED_TASKS = [
    "WATCH_VIDEO",
    "PLAY_ON_DESKTOP",
    "STREAM_ON_DESKTOP",
    "WATCH_VIDEO_ON_MOBILE"
] as const;

export const ACTIVITY_ACHIEVEMENT_TASK = "ACHIEVEMENT_IN_ACTIVITY" as const;

export const IGNORED_TASKS = [
    "PLAY_ACTIVITY"
] as const;

let onQuestSettingsChange: (() => void) | null = null;
let onLanguageChange: (() => void) | null = null;

export function setOnQuestSettingsChange(cb: (() => void) | null) {
    onQuestSettingsChange = cb;
}

export function setOnLanguageChange(cb: (() => void) | null) {
    onLanguageChange = cb;
}

export const settings = definePluginSettings({
    language: {
        type: OptionType.SELECT,
        description: "Interface language / Язык интерфейса",
        options: [
            { label: "English", value: "en", default: true },
            { label: "Русский", value: "ru" }
        ],
        onChange: () => {
            onLanguageChange?.();
        }
    },
    rewardMode: {
        type: OptionType.SELECT,
        description: "Which quests to auto-enroll and complete",
        options: [
            { label: "Orbs rewards only (skip decorations, etc.)", value: "orbs", default: true },
            { label: "All available quests", value: "all" }
        ],
        onChange: () => {
            onQuestSettingsChange?.();
        }
    },
    completeActivityQuests: {
        type: OptionType.BOOLEAN,
        description: "Auto-complete Activity achievement quests (ACHIEVEMENT_IN_ACTIVITY) with realistic stepped delays (desktop only, higher detection risk)",
        default: false,
        onChange: () => {
            onQuestSettingsChange?.();
        }
    }
});
