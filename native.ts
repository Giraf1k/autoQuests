/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { type IpcMainInvokeEvent } from "electron";

export interface ActivityAuthResult {
    token: string | null;
    error: string | null;
    status?: number;
}

export interface ActivityProgressResult {
    success: boolean;
    error: string | null;
    status?: number;
}

const ALLOWED_ORIGINS = new Set([
    "https://discord.com",
    "https://canary.discord.com",
    "https://ptb.discord.com"
]);

const REQUEST_TIMEOUT_MS = 20_000;

function isTrustedSender(event: IpcMainInvokeEvent): boolean {
    if (event.sender.isDestroyed()) return false;
    const frame = event.senderFrame;
    return frame != null && frame === event.sender.mainFrame && ALLOWED_ORIGINS.has(frame.origin);
}

function isSnowflake(value: unknown): value is string {
    return typeof value === "string" && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= 0xffffffffffffffffn;
}

function isAuthCode(value: unknown): value is string {
    return typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value);
}

function isJwtToken(value: unknown): value is string {
    return typeof value === "string" && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);
}

function isProgressNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

function isProxyTicket(value: unknown): value is string | undefined {
    return value === undefined || (typeof value === "string" && /^[A-Za-z0-9+/]+={0,2}\.[A-Za-z0-9+/]+={0,2}$/.test(value));
}

function isInstanceId(value: unknown): value is string {
    return typeof value === "string" && /^[A-Za-z0-9._:-]{6,128}$/.test(value);
}

function buildReferrer(origin: URL, instanceId: string, proxyTicket?: string): string {
    const referrer = new URL(origin);
    referrer.searchParams.set("instance_id", instanceId);
    referrer.searchParams.set("platform", "desktop");
    if (proxyTicket) {
        referrer.searchParams.set("discord_proxy_ticket", proxyTicket);
    }
    return referrer.toString();
}

function buildHeaders(
    questId: string,
    referrer: string,
    userAgent?: string,
    authToken = ""
): Record<string, string> {
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "Accept": "*/*",
        "X-Auth-Token": authToken,
        "X-Discord-Quest-ID": questId,
        "Referer": referrer
    };

    if (typeof userAgent === "string" && userAgent.trim().length > 0 && userAgent.length <= 512) {
        headers["User-Agent"] = userAgent.trim();
    }

    return headers;
}

export async function authorizeActivity(
    event: IpcMainInvokeEvent,
    appId: string,
    authCode: string,
    questId: string,
    instanceId: string,
    proxyTicket?: string,
    userAgent?: string
): Promise<ActivityAuthResult> {
    if (!isTrustedSender(event)) {
        return { token: null, error: "Untrusted sender" };
    }

    if (!isSnowflake(appId) || !isSnowflake(questId) || !isAuthCode(authCode) || !isInstanceId(instanceId) || !isProxyTicket(proxyTicket)) {
        return { token: null, error: "Invalid authorization arguments" };
    }

    const origin = new URL(`https://${appId}.discordsays.com/`);
    const referrer = buildReferrer(origin, instanceId, proxyTicket);

    try {
        const res = await fetch(new URL("/.proxy/acf/authorize", origin), {
            method: "POST",
            headers: buildHeaders(questId, referrer, userAgent),
            body: JSON.stringify({ code: authCode }),
            redirect: "error",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });

        if (!res.ok) {
            await res.body?.cancel().catch(() => { });
            return { token: null, error: `HTTP ${res.status}`, status: res.status };
        }

        const data: unknown = await res.json();
        if (data == null || typeof data !== "object" || !("token" in data) || !isJwtToken(data.token)) {
            return { token: null, error: "Invalid authorization response" };
        }

        return { token: data.token, error: null, status: res.status };
    } catch (err) {
        return { token: null, error: err instanceof Error ? err.message : "Authorization request failed" };
    }
}

export async function sendActivityProgress(
    event: IpcMainInvokeEvent,
    appId: string,
    authToken: string,
    progressValue: number,
    questId: string,
    instanceId: string,
    proxyTicket?: string,
    userAgent?: string
): Promise<ActivityProgressResult> {
    if (!isTrustedSender(event)) {
        return { success: false, error: "Untrusted sender" };
    }

    if (
        !isSnowflake(appId) ||
        !isSnowflake(questId) ||
        !isJwtToken(authToken) ||
        !isProgressNumber(progressValue) ||
        !isInstanceId(instanceId) ||
        !isProxyTicket(proxyTicket)
    ) {
        return { success: false, error: "Invalid progress arguments" };
    }

    const origin = new URL(`https://${appId}.discordsays.com/`);
    const referrer = buildReferrer(origin, instanceId, proxyTicket);

    try {
        const res = await fetch(new URL("/.proxy/acf/quest/progress", origin), {
            method: "POST",
            headers: buildHeaders(questId, referrer, userAgent, authToken),
            body: JSON.stringify({ progress: progressValue, quest_id: questId }),
            redirect: "error",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });

        const text = await res.text();
        let data: unknown = null;
        try {
            data = JSON.parse(text);
        } catch { }

        if (res.ok && data != null && typeof data === "object" && "status" in data && data.status === "ok") {
            return { success: true, error: null, status: res.status };
        }

        return {
            success: false,
            error: `HTTP ${res.status}`,
            status: res.status
        };
    } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : "Progress request failed" };
    }
}
