import { requestUrl, RequestUrlResponse } from "obsidian";
import { t } from "./i18n";

// OAuth 2.0 for a "Desktop app" client, with PKCE.
// Google only accepts a loopback redirect for this client type. Mobile apps
// cannot listen on it, so the user pastes the redirected address back.
export const REDIRECT_URI = "http://127.0.0.1";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";
// Narrowest scopes: read the calendar list, read/write events.
const SCOPES = [
	"https://www.googleapis.com/auth/calendar.calendarlist.readonly",
	"https://www.googleapis.com/auth/calendar.events",
].join(" ");

export interface ClientCreds { clientId: string; clientSecret: string }

export interface PendingAuth { url: string; state: string; verifier: string }

function randomString(bytes: number): string {
	const a = new Uint8Array(bytes);
	crypto.getRandomValues(a);
	return base64url(a);
}

function base64url(a: Uint8Array): string {
	let s = "";
	a.forEach((b) => (s += String.fromCharCode(b)));
	return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function startAuth(creds: ClientCreds): Promise<PendingAuth> {
	const verifier = randomString(48);
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	const state = randomString(16);
	const p = new URLSearchParams({
		client_id: creds.clientId,
		redirect_uri: REDIRECT_URI,
		response_type: "code",
		scope: SCOPES,
		access_type: "offline",
		prompt: "consent",
		state,
		code_challenge: base64url(new Uint8Array(digest)),
		code_challenge_method: "S256",
	});
	return { url: `${AUTH_URL}?${p}`, state, verifier };
}

async function post(url: string, form: Record<string, string>): Promise<RequestUrlResponse> {
	try {
		return await requestUrl({
			url, method: "POST", throw: false,
			contentType: "application/x-www-form-urlencoded",
			body: new URLSearchParams(form).toString(),
		});
	} catch (e) {
		throw new Error(t("err.network", { error: (e as Error).message }));
	}
}

interface TokenResponse { access_token?: string; refresh_token?: string; expires_in?: number }
interface ErrorResponse { error_description?: string; error?: string | { message?: string } }

function errorText(res: RequestUrlResponse): string {
	try {
		const j = res.json as ErrorResponse | null;
		const err = j?.error;
		return j?.error_description || (typeof err === "object" ? err?.message : err) || res.text.slice(0, 200);
	} catch {
		return res.text.slice(0, 200);
	}
}

/** Exchanges the pasted redirect address for a refresh token and the account e-mail. */
export async function finishAuth(creds: ClientCreds, pending: PendingAuth, pasted: string):
	Promise<{ email: string; refreshToken: string }> {
	let params: URLSearchParams;
	try {
		params = new URL(pasted.trim()).searchParams;
	} catch {
		params = new URLSearchParams(pasted.trim().replace(/^[^?]*\?/, ""));
	}
	const code = params.get("code");
	if (!code) throw new Error(t("connect.noCode"));
	if (params.get("state") !== pending.state) throw new Error(t("connect.badState"));

	const res = await post(TOKEN_URL, {
		code, client_id: creds.clientId, client_secret: creds.clientSecret,
		redirect_uri: REDIRECT_URI, grant_type: "authorization_code", code_verifier: pending.verifier,
	});
	if (res.status >= 300) throw new Error(t("err.google", { status: res.status, error: errorText(res) }));
	const tok = res.json as TokenResponse;
	if (!tok.refresh_token || !tok.access_token) throw new Error(t("connect.noRefresh"));

	const list = await apiCall<{ items: CalendarEntry[] }>(tok.access_token, "GET", "/users/me/calendarList?minAccessRole=owner");
	const primary = list.items.find((c) => c.primary);
	return { email: primary?.id ?? "account", refreshToken: tok.refresh_token };
}

export interface CalendarEntry { id: string; summary: string; primary?: boolean; accessRole: string }

export interface GTime { dateTime?: string; date?: string }
export interface GEvent {
	id: string; summary?: string; description?: string; location?: string;
	htmlLink?: string; start?: GTime; end?: GTime; status?: string;
	reminders?: { useDefault: boolean; overrides?: { method: string; minutes: number }[] };
}

async function apiCall<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
	let res: RequestUrlResponse;
	try {
		res = await requestUrl({
			url: API + path, method, throw: false,
			headers: { Authorization: `Bearer ${token}` },
			contentType: "application/json",
			body: body === undefined ? undefined : JSON.stringify(body),
		});
	} catch (e) {
		throw new Error(t("err.network", { error: (e as Error).message }));
	}
	if (res.status >= 300) throw Object.assign(new Error(t("err.google", { status: res.status, error: errorText(res) })), { status: res.status });
	return res.json as T;
}

/** One Google account: keeps the access token in memory, refreshes it when needed. */
export class GoogleAccount {
	private token = "";
	private expires = 0;

	constructor(private creds: ClientCreds, readonly email: string, private refreshToken: string) {}

	private async accessToken(): Promise<string> {
		if (this.token && Date.now() < this.expires - 60_000) return this.token;
		const res = await post(TOKEN_URL, {
			client_id: this.creds.clientId, client_secret: this.creds.clientSecret,
			refresh_token: this.refreshToken, grant_type: "refresh_token",
		});
		if (res.status === 400 || res.status === 401) {
			throw new Error(`${t("err.expired", { email: this.email })} ${t("err.testing")}`);
		}
		if (res.status >= 300) throw new Error(t("err.google", { status: res.status, error: errorText(res) }));
		const tok = res.json as TokenResponse;
		this.token = tok.access_token ?? "";
		this.expires = Date.now() + (tok.expires_in ?? 3600) * 1000;
		return this.token;
	}

	async call<T>(method: string, path: string, body?: unknown): Promise<T> {
		return apiCall<T>(await this.accessToken(), method, path, body);
	}

	async calendars(): Promise<CalendarEntry[]> {
		const r = await this.call<{ items: CalendarEntry[] }>("GET", "/users/me/calendarList?minAccessRole=writer");
		return r.items;
	}

	async upcoming(calendar: string, days: number): Promise<GEvent[]> {
		const now = Date.now();
		const p = new URLSearchParams({
			timeMin: new Date(now - 12 * 3600_000).toISOString(),
			timeMax: new Date(now + days * 86400_000).toISOString(),
			singleEvents: "true", orderBy: "startTime", maxResults: "250",
		});
		const r = await this.call<{ items: GEvent[] }>("GET", `/calendars/${encodeURIComponent(calendar)}/events?${p}`);
		return r.items.filter((e) => e.status !== "cancelled" && e.start);
	}

	async getEvent(calendar: string, id: string): Promise<GEvent> {
		return this.call<GEvent>("GET", `/calendars/${encodeURIComponent(calendar)}/events/${encodeURIComponent(id)}`);
	}

	async patchDescription(calendar: string, id: string, description: string): Promise<GEvent> {
		return this.call<GEvent>("PATCH", `/calendars/${encodeURIComponent(calendar)}/events/${encodeURIComponent(id)}`, { description });
	}

	async insert(calendar: string, ev: Partial<GEvent>): Promise<GEvent> {
		return this.call<GEvent>("POST", `/calendars/${encodeURIComponent(calendar)}/events`, ev);
	}
}
