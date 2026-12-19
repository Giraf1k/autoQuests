/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Logger } from "@utils/Logger";
import { OptionType } from "@utils/types";

export const logger = new Logger("AutoQuests");

export const VIDEO_TASKS = [
    "WATCH_VIDEO",
    "WATCH_VIDEO_ON_MOBILE"
] as const;

export const GAME_TASKS = [
    "PLAY_ON_DESKTOP",
    "STREAM_ON_DESKTOP",
    "PLAY_ON_XBOX",
    "PLAY_ON_PLAYSTATION"
] as const;

export const CONSOLE_PLAY_TASKS = [
    "PLAY_ON_XBOX",
    "PLAY_ON_PLAYSTATION"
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
    skipNonOrbsRewards: {
        type: OptionType.BOOLEAN,
        description: "Skip quests without Discord Orbs rewards (avatar decorations, profile effects, etc.)",
        default: true,
        onChange: () => {
            onQuestSettingsChange?.();
        }
    },
    completeVideoQuests: {
        type: OptionType.BOOLEAN,
        description: "Auto-complete Video quests (WATCH_VIDEO / WATCH_VIDEO_ON_MOBILE) at 1:1 real-time pace",
        default: true,
        onChange: () => {
            onQuestSettingsChange?.();
        }
    },
    completeGameQuests: {
        type: OptionType.BOOLEAN,
        description: "Auto-complete Game, Console & Stream quests (PLAY_ON_DESKTOP / XBOX / PLAYSTATION / STREAM_ON_DESKTOP) with 1–3 min session tail",
        default: true,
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
    },
    pauseWhilePlaying: {
        type: OptionType.BOOLEAN,
        description: "Pause PLAY_ON_DESKTOP quests while a real (non-hidden) game is running",
        default: false,
        onChange: () => {
            onQuestSettingsChange?.();
        }
    }
});
