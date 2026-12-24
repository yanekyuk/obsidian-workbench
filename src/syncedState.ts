import { normalizeSessionRef } from "./conversationBriefs";
import {
	DEFAULT_PROJECT_CATALOG,
	normalizeProjectCatalog,
	normalizeProjectKey,
	type ProjectCatalogConfig,
} from "./projectScope";

export type ExecutionTarget = "local" | "remote";

export const SYNCED_STATE_FILENAME = "shared-state.json";

export interface StampedValue<T> {
	value: T;
	updatedAt: number;
	device?: string;
}

export interface KnownHostEntry {
	/** Non-secret LAN/Tailscale ws:// URL advertised by the host; tokens are never stored here. */
	url?: string;
	updatedAt: number;
}

export interface SyncedWorkbenchState {
	version: 1;
	updatedAt: number;
	projectCatalog: ProjectCatalogConfig;
	projectCatalogUpdatedAt: number;
	/** Keyed by normalizeSessionRef(sessionFile) -> canonical project key (null = cleared tombstone). */
	sessionProjects: Record<string, StampedValue<string | null>>;
	/** Keyed by Agy session UUID (without "acp:" prefix) -> custom title (null = cleared tombstone). */
	acpSessionTitles: Record<string, StampedValue<string | null>>;
	/** Keyed by normalizeSessionRef(sessionFile) -> execution host name (e.g. "yanek-desktop"). */
	sessionHosts: Record<string, StampedValue<string | null>>;
	/** Keyed by normalizeSessionRef(sessionFile) -> true when archived/hidden from UI (false = unarchived tombstone). */
	archivedSessions: Record<string, StampedValue<boolean>>;
	/** Non-secret host registry so clients can recognize host names and optionally prefill URLs. */
	knownHosts: Record<string, KnownHostEntry>;
}

export function createEmptySyncedState(): SyncedWorkbenchState {
	return {
		version: 1,
		updatedAt: 0,
		projectCatalog: normalizeProjectCatalog(DEFAULT_PROJECT_CATALOG),
		projectCatalogUpdatedAt: 0,
		sessionProjects: {},
		acpSessionTitles: {},
		sessionHosts: {},
		archivedSessions: {},
		knownHosts: {},
	};
}

export function normalizeHostName(raw: string | null | undefined): string {
	return (raw ?? "").trim().replace(/\s+/g, "-").slice(0, 64);
}

function normalizeStampedStringMap(
	raw: unknown,
	normalizeKey: (k: string) => string,
	normalizeVal: (v: string) => string | null,
): Record<string, StampedValue<string | null>> {
	const out: Record<string, StampedValue<string | null>> = {};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
	for (const [k, entry] of Object.entries(raw as Record<string, unknown>)) {
		const nk = normalizeKey(k);
		if (!nk) continue;
		if (typeof entry === "string") {
			const nv = normalizeVal(entry);
			if (nv) out[nk] = { value: nv, updatedAt: 1 };
			continue;
		}
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
		const obj = entry as Record<string, unknown>;
		const updatedAt = typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0;
		const rawVal = obj.value;
		const value = rawVal === null ? null : typeof rawVal === "string" ? normalizeVal(rawVal) : null;
		const device = typeof obj.device === "string" ? normalizeHostName(obj.device) : "";
		const existing = out[nk];
		if (!existing || updatedAt > existing.updatedAt) {
			out[nk] = device ? { value, updatedAt, device } : { value, updatedAt };
		}
	}
	return out;
}

function normalizeStampedBoolMap(
	raw: unknown,
	normalizeKey: (k: string) => string,
): Record<string, StampedValue<boolean>> {
	const out: Record<string, StampedValue<boolean>> = {};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
	for (const [k, entry] of Object.entries(raw as Record<string, unknown>)) {
		const nk = normalizeKey(k);
		if (!nk) continue;
		if (typeof entry === "boolean") {
			out[nk] = { value: entry, updatedAt: 1 };
			continue;
		}
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
		const obj = entry as Record<string, unknown>;
		if (typeof obj.value !== "boolean") continue;
		const updatedAt = typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0;
		const device = typeof obj.device === "string" ? normalizeHostName(obj.device) : "";
		const existing = out[nk];
		if (!existing || updatedAt > existing.updatedAt) {
			out[nk] = device ? { value: obj.value, updatedAt, device } : { value: obj.value, updatedAt };
		}
	}
	return out;
}

function normalizeKnownHosts(raw: unknown): Record<string, KnownHostEntry> {
	const out: Record<string, KnownHostEntry> = {};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
	for (const [k, entry] of Object.entries(raw as Record<string, unknown>)) {
		const name = normalizeHostName(k);
		if (!name || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
		const obj = entry as Record<string, unknown>;
		const updatedAt = typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0;
		const url = typeof obj.url === "string" && obj.url.trim() ? obj.url.trim() : undefined;
		out[name] = url ? { url, updatedAt } : { updatedAt };
	}
	return out;
}

export function normalizeSyncedState(raw: unknown): SyncedWorkbenchState {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return createEmptySyncedState();
	const obj = raw as Record<string, unknown>;
	const updatedAt = typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0;
	const projectCatalogUpdatedAt =
		typeof obj.projectCatalogUpdatedAt === "number" && Number.isFinite(obj.projectCatalogUpdatedAt)
			? obj.projectCatalogUpdatedAt
			: 0;
	return {
		version: 1,
		updatedAt,
		projectCatalog: normalizeProjectCatalog(obj.projectCatalog),
		projectCatalogUpdatedAt,
		sessionProjects: normalizeStampedStringMap(obj.sessionProjects, normalizeSessionRef, (v) => normalizeProjectKey(v)),
		acpSessionTitles: normalizeStampedStringMap(
			obj.acpSessionTitles,
			(k) => (k.startsWith("acp:") ? k.slice(4) : k).trim(),
			(v) => v.trim() || null,
		),
		sessionHosts: normalizeStampedStringMap(obj.sessionHosts, normalizeSessionRef, (v) => normalizeHostName(v) || null),
		archivedSessions: normalizeStampedBoolMap(obj.archivedSessions, normalizeSessionRef),
		knownHosts: normalizeKnownHosts(obj.knownHosts),
	};
}

function mergeStampedMap(
	a: Record<string, StampedValue<string | null>>,
	b: Record<string, StampedValue<string | null>>,
): Record<string, StampedValue<string | null>> {
	const out: Record<string, StampedValue<string | null>> = {};
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
	for (const key of keys) {
		const va = a[key];
		const vb = b[key];
		if (!va) {
			out[key] = { ...vb };
		} else if (!vb) {
			out[key] = { ...va };
		} else if (vb.updatedAt > va.updatedAt) {
			out[key] = { ...vb };
		} else if (va.updatedAt > vb.updatedAt) {
			out[key] = { ...va };
		} else {
			// Deterministic tie-breaker: prefer non-null over null, then lexicographically higher device/value.
			const preferB =
				(va.value === null && vb.value !== null) ||
				(Boolean(va.value) === Boolean(vb.value) &&
					`${vb.device ?? ""}:${vb.value ?? ""}` > `${va.device ?? ""}:${va.value ?? ""}`);
			out[key] = { ...(preferB ? vb : va) };
		}
	}
	return out;
}

function mergeStampedBoolMap(
	a: Record<string, StampedValue<boolean>>,
	b: Record<string, StampedValue<boolean>>,
): Record<string, StampedValue<boolean>> {
	const out: Record<string, StampedValue<boolean>> = {};
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
	for (const key of keys) {
		const va = a[key];
		const vb = b[key];
		if (!va) {
			out[key] = { ...vb };
		} else if (!vb) {
			out[key] = { ...va };
		} else if (vb.updatedAt > va.updatedAt) {
			out[key] = { ...vb };
		} else if (va.updatedAt > vb.updatedAt) {
			out[key] = { ...va };
		} else {
			// Deterministic tie-breaker: prefer value === true (archived), then lexicographically higher device.
			const preferB =
				(!va.value && vb.value) ||
				(va.value === vb.value && (vb.device ?? "") > (va.device ?? ""));
			out[key] = { ...(preferB ? vb : va) };
		}
	}
	return out;
}

function mergeKnownHosts(
	a: Record<string, KnownHostEntry>,
	b: Record<string, KnownHostEntry>,
): Record<string, KnownHostEntry> {
	const out: Record<string, KnownHostEntry> = {};
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
	for (const key of keys) {
		const va = a[key];
		const vb = b[key];
		if (!va) out[key] = { ...vb };
		else if (!vb) out[key] = { ...va };
		else if (vb.updatedAt > va.updatedAt) out[key] = { url: vb.url ?? va.url, updatedAt: vb.updatedAt };
		else out[key] = { url: va.url ?? vb.url, updatedAt: va.updatedAt };
	}
	return out;
}

function catalogHasData(catalog: ProjectCatalogConfig): boolean {
	return (
		catalog.loaded.length > 0 ||
		catalog.custom.length > 0 ||
		catalog.groups.length > 0 ||
		Object.keys(catalog.projectLabels).length > 0 ||
		Object.keys(catalog.labelSkills).length > 0 ||
		Object.keys(catalog.projectSkills).length > 0 ||
		catalog.hidden.length > 0 ||
		Object.keys(catalog.labels).length > 0 ||
		Object.keys(catalog.merges).length > 0
	);
}

export function mergeSyncedStates(localRaw: SyncedWorkbenchState, incomingRaw: SyncedWorkbenchState): SyncedWorkbenchState {
	const a = normalizeSyncedState(localRaw);
	const b = normalizeSyncedState(incomingRaw);

	let projectCatalog = a.projectCatalog;
	let projectCatalogUpdatedAt = a.projectCatalogUpdatedAt;
	if (b.projectCatalogUpdatedAt > a.projectCatalogUpdatedAt) {
		projectCatalog = b.projectCatalog;
		projectCatalogUpdatedAt = b.projectCatalogUpdatedAt;
	} else if (b.projectCatalogUpdatedAt === a.projectCatalogUpdatedAt && catalogHasData(b.projectCatalog)) {
		projectCatalog = normalizeProjectCatalog({
			loaded: [...a.projectCatalog.loaded, ...b.projectCatalog.loaded],
			custom: [...a.projectCatalog.custom, ...b.projectCatalog.custom],
			groups: [...a.projectCatalog.groups, ...b.projectCatalog.groups],
			projectLabels: { ...a.projectCatalog.projectLabels, ...b.projectCatalog.projectLabels },
			labelSkills: { ...a.projectCatalog.labelSkills, ...b.projectCatalog.labelSkills },
			projectSkills: { ...a.projectCatalog.projectSkills, ...b.projectCatalog.projectSkills },
			hidden: [...a.projectCatalog.hidden, ...b.projectCatalog.hidden],
			labels: { ...a.projectCatalog.labels, ...b.projectCatalog.labels },
			merges: { ...a.projectCatalog.merges, ...b.projectCatalog.merges },
		});
	}

	const sessionProjects = mergeStampedMap(a.sessionProjects, b.sessionProjects);
	const acpSessionTitles = mergeStampedMap(a.acpSessionTitles, b.acpSessionTitles);
	const sessionHosts = mergeStampedMap(a.sessionHosts, b.sessionHosts);
	const archivedSessions = mergeStampedBoolMap(a.archivedSessions, b.archivedSessions);
	const knownHosts = mergeKnownHosts(a.knownHosts, b.knownHosts);

	let maxTs = Math.max(a.updatedAt, b.updatedAt, projectCatalogUpdatedAt);
	for (const map of [sessionProjects, acpSessionTitles, sessionHosts, archivedSessions]) {
		for (const entry of Object.values(map)) {
			if (entry.updatedAt > maxTs) maxTs = entry.updatedAt;
		}
	}
	for (const host of Object.values(knownHosts)) {
		if (host.updatedAt > maxTs) maxTs = host.updatedAt;
	}

	return {
		version: 1,
		updatedAt: maxTs,
		projectCatalog,
		projectCatalogUpdatedAt,
		sessionProjects,
		acpSessionTitles,
		sessionHosts,
		archivedSessions,
		knownHosts,
	};
}

export function seedSyncedStateFromLegacy(
	state: SyncedWorkbenchState,
	legacy: {
		projectCatalog?: ProjectCatalogConfig;
		sessionProjects?: Record<string, string>;
		acpSessionTitles?: Record<string, string>;
	},
	now = Date.now(),
	device?: string,
): { state: SyncedWorkbenchState; changed: boolean } {
	const norm = normalizeSyncedState(state);
	const dev = normalizeHostName(device) || undefined;
	let changed = false;

	if (legacy.projectCatalog && norm.projectCatalogUpdatedAt === 0 && !catalogHasData(norm.projectCatalog)) {
		const legacyCatalog = normalizeProjectCatalog(legacy.projectCatalog);
		if (catalogHasData(legacyCatalog)) {
			norm.projectCatalog = legacyCatalog;
			norm.projectCatalogUpdatedAt = now;
			norm.updatedAt = Math.max(norm.updatedAt, now);
			changed = true;
		}
	}

	if (legacy.sessionProjects) {
		for (const [k, v] of Object.entries(legacy.sessionProjects)) {
			const ref = normalizeSessionRef(k);
			const proj = normalizeProjectKey(v);
			if (!ref || !proj || ref in norm.sessionProjects) continue;
			norm.sessionProjects[ref] = dev ? { value: proj, updatedAt: now, device: dev } : { value: proj, updatedAt: now };
			norm.updatedAt = Math.max(norm.updatedAt, now);
			changed = true;
		}
	}

	if (legacy.acpSessionTitles) {
		for (const [k, v] of Object.entries(legacy.acpSessionTitles)) {
			const id = (k.startsWith("acp:") ? k.slice(4) : k).trim();
			const title = v.trim();
			if (!id || !title || id in norm.acpSessionTitles) continue;
			norm.acpSessionTitles[id] = dev ? { value: title, updatedAt: now, device: dev } : { value: title, updatedAt: now };
			norm.updatedAt = Math.max(norm.updatedAt, now);
			changed = true;
		}
	}

	return { state: norm, changed };
}

export function projectMapFromSyncedState(state: SyncedWorkbenchState): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [ref, entry] of Object.entries(state.sessionProjects)) {
		if (entry.value) out[ref] = entry.value;
	}
	return out;
}

export function acpTitlesFromSyncedState(state: SyncedWorkbenchState): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [id, entry] of Object.entries(state.acpSessionTitles)) {
		if (entry.value) out[id] = entry.value;
	}
	return out;
}

export function sessionHostsFromSyncedState(state: SyncedWorkbenchState): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [ref, entry] of Object.entries(state.sessionHosts)) {
		if (entry.value) out[ref] = entry.value;
	}
	return out;
}

export function archivedSessionsFromSyncedState(state: SyncedWorkbenchState): Set<string> {
	const out = new Set<string>();
	for (const [ref, entry] of Object.entries(state.archivedSessions ?? {})) {
		if (entry?.value) {
			const norm = normalizeSessionRef(ref);
			if (norm) out.add(norm);
		}
	}
	return out;
}

export function setSyncedSessionArchived(
	state: SyncedWorkbenchState,
	sessionFile: string,
	archived: boolean,
	now = Date.now(),
	device?: string,
): SyncedWorkbenchState {
	const ref = normalizeSessionRef(sessionFile);
	if (!ref) return state;
	const prev = state.archivedSessions?.[ref];
	const ts = Math.max(now, (prev?.updatedAt ?? 0) + 1);
	const dev = normalizeHostName(device) || undefined;
	return {
		...state,
		updatedAt: Math.max(state.updatedAt, ts),
		archivedSessions: {
			...(state.archivedSessions ?? {}),
			[ref]: dev ? { value: archived, updatedAt: ts, device: dev } : { value: archived, updatedAt: ts },
		},
	};
}

export function setSyncedProjectCatalog(
	state: SyncedWorkbenchState,
	catalog: ProjectCatalogConfig,
	now = Date.now(),
): SyncedWorkbenchState {
	const ts = Math.max(now, state.projectCatalogUpdatedAt + 1);
	return {
		...state,
		updatedAt: Math.max(state.updatedAt, ts),
		projectCatalog: normalizeProjectCatalog(catalog),
		projectCatalogUpdatedAt: ts,
	};
}

export function setSyncedSessionProject(
	state: SyncedWorkbenchState,
	sessionFile: string,
	project: string | null,
	now = Date.now(),
	device?: string,
): SyncedWorkbenchState {
	const ref = normalizeSessionRef(sessionFile);
	if (!ref) return state;
	const prev = state.sessionProjects[ref];
	const ts = Math.max(now, (prev?.updatedAt ?? 0) + 1);
	const dev = normalizeHostName(device) || undefined;
	const val = normalizeProjectKey(project);
	return {
		...state,
		updatedAt: Math.max(state.updatedAt, ts),
		sessionProjects: {
			...state.sessionProjects,
			[ref]: dev ? { value: val, updatedAt: ts, device: dev } : { value: val, updatedAt: ts },
		},
	};
}

export function setSyncedAcpTitle(
	state: SyncedWorkbenchState,
	sessionFileOrId: string,
	title: string | null,
	now = Date.now(),
	device?: string,
): SyncedWorkbenchState {
	const id = (sessionFileOrId.startsWith("acp:") ? sessionFileOrId.slice(4) : sessionFileOrId).trim();
	if (!id) return state;
	const prev = state.acpSessionTitles[id];
	const ts = Math.max(now, (prev?.updatedAt ?? 0) + 1);
	const dev = normalizeHostName(device) || undefined;
	const val = title?.trim() || null;
	return {
		...state,
		updatedAt: Math.max(state.updatedAt, ts),
		acpSessionTitles: {
			...state.acpSessionTitles,
			[id]: dev ? { value: val, updatedAt: ts, device: dev } : { value: val, updatedAt: ts },
		},
	};
}

export function setSyncedSessionHost(
	state: SyncedWorkbenchState,
	sessionFile: string,
	hostName: string | null,
	now = Date.now(),
	device?: string,
): SyncedWorkbenchState {
	const ref = normalizeSessionRef(sessionFile);
	if (!ref) return state;
	const val = normalizeHostName(hostName) || null;
	const prev = state.sessionHosts[ref];
	if (prev && prev.value === val) return state;
	const ts = Math.max(now, (prev?.updatedAt ?? 0) + 1);
	const dev = normalizeHostName(device) || undefined;
	return {
		...state,
		updatedAt: Math.max(state.updatedAt, ts),
		sessionHosts: {
			...state.sessionHosts,
			[ref]: dev ? { value: val, updatedAt: ts, device: dev } : { value: val, updatedAt: ts },
		},
	};
}

export function upsertKnownHost(
	state: SyncedWorkbenchState,
	hostName: string,
	url?: string,
	now = Date.now(),
): SyncedWorkbenchState {
	const name = normalizeHostName(hostName);
	if (!name) return state;
	const prev = state.knownHosts[name];
	const cleanUrl = url?.trim() || prev?.url;
	if (prev && prev.url === cleanUrl && now - prev.updatedAt < 60_000) return state;
	const ts = Math.max(now, (prev?.updatedAt ?? 0) + 1);
	return {
		...state,
		updatedAt: Math.max(state.updatedAt, ts),
		knownHosts: {
			...state.knownHosts,
			[name]: cleanUrl ? { url: cleanUrl, updatedAt: ts } : { updatedAt: ts },
		},
	};
}

export function serializeSyncedState(state: SyncedWorkbenchState): string {
	return JSON.stringify(state, null, 2) + "\n";
}
