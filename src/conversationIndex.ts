import { existsSync, promises as fs } from "fs";
import { homedir } from "os";
import { isAbsolute, join } from "path";
import { normalizeSessionRef } from "./conversationBriefs";
import { resolveLinked } from "./noteLink";
import { projectMemorySlug, type ConversationDigestUpdate, type ConversationTurnExcerpt } from "./projectMemory";
import { splitContext } from "./prompt";
import type { AgentBackend } from "./rpc/AgentClient";
import { contentText, isInternalSessionTitle } from "./sessions";

export const PROJECT_CONVERSATIONS_DIR = ".agent-workbench/conversations";
export const UNASSIGNED_CONVERSATIONS_SLUG = "_unassigned";

export interface ConversationIndexEntry {
	sessionRef: string;
	sessionPath?: string;
	project: string | null;
	backend: AgentBackend;
	title: string;
	status: "active" | "archived";
	updatedAt: number;
	archivedAt?: number;
	messageCount: number;
	summary: string;
	decisions: string[];
	topics: string[];
	filesTouched: string[];
}

export interface ProjectConversationIndex {
	version: 1;
	project: string | null;
	updatedAt: number;
	entries: Record<string, ConversationIndexEntry>;
}

export interface ConversationEntryPatch {
	sessionRef: string;
	sessionPath?: string;
	backend?: AgentBackend;
	title?: string;
	status?: "active" | "archived";
	updatedAt?: number;
	archivedAt?: number;
	messageCount?: number;
	digest?: ConversationDigestUpdate | null;
	preserveArchived?: boolean;
}

export interface TranscriptTurn {
	index: number;
	role: "user" | "assistant";
	text: string;
	timestamp?: number;
}

export interface ConversationSearchSnippet {
	turnIndex: number;
	role: "user" | "assistant";
	snippet: string;
}

export interface ConversationSearchHit {
	id: string;
	project: string | null;
	status: "active" | "archived";
	backend: AgentBackend;
	title: string;
	updatedAt: number;
	archivedAt?: number;
	summary: string;
	decisions: string[];
	topics: string[];
	filesTouched: string[];
	score: number;
	snippets: ConversationSearchSnippet[];
}

export interface PaginatedTranscript {
	totalTurns: number;
	offset: number;
	limit: number;
	hasMore: boolean;
	turns: TranscriptTurn[];
}

export function createEmptyConversationIndex(project: string | null): ProjectConversationIndex {
	return {
		version: 1,
		project,
		updatedAt: 0,
		entries: {},
	};
}

export function conversationIndexSlug(projectKey: string | null | undefined): string {
	const trimmed = projectKey?.trim();
	if (!trimmed) return UNASSIGNED_CONVERSATIONS_SLUG;
	return projectMemorySlug(trimmed);
}

export function conversationIndexPath(vaultPath: string, projectKey: string | null | undefined): string {
	return join(vaultPath, PROJECT_CONVERSATIONS_DIR, `${conversationIndexSlug(projectKey)}.json`);
}

function dedupeStrings(items: ReadonlyArray<string>, cap: number, lower = false): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const raw of items) {
		if (typeof raw !== "string") continue;
		const clean = raw.replace(/\s+/g, " ").trim();
		if (!clean) continue;
		const val = lower ? clean.toLowerCase() : clean;
		const key = val.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(val);
		if (out.length >= cap) break;
	}
	return out;
}

function normalizeEntry(rawKey: string, raw: unknown, fallbackProject: string | null): ConversationIndexEntry | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const obj = raw as Record<string, unknown>;
	const sessionRef = normalizeSessionRef(typeof obj.sessionRef === "string" && obj.sessionRef.trim() ? obj.sessionRef : rawKey);
	if (!sessionRef) return null;
	const backend: AgentBackend = obj.backend === "acp" || sessionRef.startsWith("acp:") ? "acp" : "pi";
	const status: "active" | "archived" = obj.status === "archived" ? "archived" : "active";
	const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : backend === "acp" ? "Agy session" : "Pi session";
	const updatedAt = typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0;
	const archivedAt = typeof obj.archivedAt === "number" && Number.isFinite(obj.archivedAt) ? obj.archivedAt : undefined;
	const messageCount = typeof obj.messageCount === "number" && Number.isFinite(obj.messageCount) ? obj.messageCount : 0;
	const summary = typeof obj.summary === "string" ? obj.summary.replace(/\s+/g, " ").trim() : "";
	const decisions = Array.isArray(obj.decisions) ? dedupeStrings(obj.decisions.map(String), 10) : [];
	const topics = Array.isArray(obj.topics) ? dedupeStrings(obj.topics.map(String), 12, true) : [];
	const filesTouched = Array.isArray(obj.filesTouched) ? dedupeStrings(obj.filesTouched.map(String), 15) : [];
	const project = obj.project === null ? null : typeof obj.project === "string" && obj.project.trim() ? obj.project.trim() : fallbackProject;
	const sessionPath = typeof obj.sessionPath === "string" && obj.sessionPath.trim() ? obj.sessionPath.trim() : undefined;
	return {
		sessionRef,
		...(sessionPath ? { sessionPath } : {}),
		project,
		backend,
		title,
		status,
		updatedAt,
		...(archivedAt !== undefined ? { archivedAt } : {}),
		messageCount,
		summary,
		decisions,
		topics,
		filesTouched,
	};
}

function normalizeIndex(raw: unknown, fallbackProject: string | null): ProjectConversationIndex {
	const empty = createEmptyConversationIndex(fallbackProject);
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
	const obj = raw as Record<string, unknown>;
	const project = obj.project === null ? null : typeof obj.project === "string" && obj.project.trim() ? obj.project.trim() : fallbackProject;
	const updatedAt = typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0;
	const entries: Record<string, ConversationIndexEntry> = {};
	if (obj.entries && typeof obj.entries === "object" && !Array.isArray(obj.entries)) {
		for (const [key, val] of Object.entries(obj.entries as Record<string, unknown>)) {
			const norm = normalizeEntry(key, val, project);
			if (norm) entries[norm.sessionRef] = norm;
		}
	}
	return { version: 1, project, updatedAt, entries };
}

export async function readConversationIndex(vaultPath: string, projectKey: string | null | undefined): Promise<ProjectConversationIndex> {
	const normProject = projectKey?.trim() || null;
	if (!vaultPath) return createEmptyConversationIndex(normProject);
	try {
		const raw = await fs.readFile(conversationIndexPath(vaultPath, normProject), "utf8");
		return normalizeIndex(JSON.parse(raw), normProject);
	} catch {
		return createEmptyConversationIndex(normProject);
	}
}

export async function writeConversationIndex(vaultPath: string, index: ProjectConversationIndex): Promise<void> {
	if (!vaultPath) return;
	const dir = join(vaultPath, PROJECT_CONVERSATIONS_DIR);
	await fs.mkdir(dir, { recursive: true });
	const filePath = conversationIndexPath(vaultPath, index.project);
	const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
	const payload = JSON.stringify(index, null, 2) + "\n";
	await fs.writeFile(tmpPath, payload, "utf8");
	await fs.rename(tmpPath, filePath);
}

export async function listAllConversationIndexes(vaultPath: string): Promise<ProjectConversationIndex[]> {
	if (!vaultPath) return [];
	const dir = join(vaultPath, PROJECT_CONVERSATIONS_DIR);
	const names = await fs.readdir(dir).catch(() => [] as string[]);
	const indexes: ProjectConversationIndex[] = [];
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		try {
			const raw = await fs.readFile(join(dir, name), "utf8");
			const fallbackProject = name === `${UNASSIGNED_CONVERSATIONS_SLUG}.json` ? null : name.replace(/\.json$/i, "");
			indexes.push(normalizeIndex(JSON.parse(raw), fallbackProject));
		} catch {
			// Skip corrupt index files rather than failing the whole query.
		}
	}
	return indexes;
}

export async function upsertConversationIndexEntry(
	vaultPath: string,
	projectKey: string | null | undefined,
	patch: ConversationEntryPatch,
): Promise<ConversationIndexEntry | null> {
	const ref = normalizeSessionRef(patch.sessionRef);
	if (!vaultPath || !ref) return null;
	const normProject = projectKey?.trim() || null;
	const index = await readConversationIndex(vaultPath, normProject);
	const prev = index.entries[ref];
	const now = patch.updatedAt ?? Date.now();
	const backend: AgentBackend = patch.backend ?? prev?.backend ?? (ref.startsWith("acp:") ? "acp" : "pi");
	const nextStatus: "active" | "archived" =
		patch.preserveArchived && prev?.status === "archived"
			? "archived"
			: (patch.status ?? prev?.status ?? "active");
	const archivedAt =
		nextStatus === "archived"
			? (patch.archivedAt ?? prev?.archivedAt ?? now)
			: undefined;

	const digest = patch.digest ?? undefined;
	const summary = digest?.summary?.trim() || prev?.summary || "";
	const decisions = digest?.decisions?.length
		? dedupeStrings([...digest.decisions, ...(prev?.decisions ?? [])], 10)
		: [...(prev?.decisions ?? [])];
	const topics = digest?.topics?.length
		? dedupeStrings([...digest.topics, ...(prev?.topics ?? [])], 12, true)
		: [...(prev?.topics ?? [])];
	const filesTouched = digest?.filesTouched?.length
		? dedupeStrings([...digest.filesTouched, ...(prev?.filesTouched ?? [])], 15)
		: [...(prev?.filesTouched ?? [])];

	const entry: ConversationIndexEntry = {
		sessionRef: ref,
		...(patch.sessionPath || prev?.sessionPath ? { sessionPath: patch.sessionPath ?? prev?.sessionPath } : {}),
		project: normProject,
		backend,
		title: patch.title?.trim() || prev?.title || (backend === "acp" ? "Agy session" : "Pi session"),
		status: nextStatus,
		updatedAt: Math.max(now, prev?.updatedAt ?? 0),
		...(archivedAt !== undefined ? { archivedAt } : {}),
		messageCount: Math.max(patch.messageCount ?? 0, prev?.messageCount ?? 0),
		summary,
		decisions,
		topics,
		filesTouched,
	};

	index.project = normProject;
	index.updatedAt = Math.max(index.updatedAt, entry.updatedAt);
	index.entries[ref] = entry;
	await writeConversationIndex(vaultPath, index);
	return entry;
}

export async function moveConversationIndexEntry(
	vaultPath: string,
	sessionRef: string,
	fromProjectKey: string | null | undefined,
	toProjectKey: string | null | undefined,
): Promise<void> {
	const ref = normalizeSessionRef(sessionRef);
	if (!vaultPath || !ref) return;
	const fromSlug = conversationIndexSlug(fromProjectKey);
	const toSlug = conversationIndexSlug(toProjectKey);
	if (fromSlug === toSlug) return;
	const fromIndex = await readConversationIndex(vaultPath, fromProjectKey);
	const existing = fromIndex.entries[ref];
	if (!existing) return;
	delete fromIndex.entries[ref];
	fromIndex.updatedAt = Date.now();
	await writeConversationIndex(vaultPath, fromIndex);

	const normTo = toProjectKey?.trim() || null;
	const toIndex = await readConversationIndex(vaultPath, normTo);
	toIndex.project = normTo;
	toIndex.updatedAt = Date.now();
	toIndex.entries[ref] = { ...existing, project: normTo, updatedAt: Date.now() };
	await writeConversationIndex(vaultPath, toIndex);
}

const WIKILINK_RE = /\[\[([^\]|#]+?)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
const FILE_PATH_RE = /(?:^|[\s(`"'])((?:[a-zA-Z0-9._-]+\/)+[a-zA-Z0-9._-]+\.[a-zA-Z0-9]{1,8})(?=$|[\s)`"',.:;!?])/g;

function clipSentence(text: string, maxChars: number): string {
	const clean = text.replace(/\s+/g, " ").trim();
	if (clean.length <= maxChars) return clean;
	return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/** Deterministic non-LLM fallback digest so archiving always records a searchable entry. */
export function buildFallbackDigest(turns: ConversationTurnExcerpt[], title: string): ConversationDigestUpdate {
	const userTurns = turns.filter((t) => t.role === "user" && t.text.trim());
	const firstUser = userTurns[0]?.text ?? "";
	const lastUser = userTurns.length > 1 ? userTurns[userTurns.length - 1]?.text ?? "" : "";
	let summary = "";
	if (firstUser && lastUser && clipSentence(firstUser, 140) !== clipSentence(lastUser, 140)) {
		summary = `Started with: ${clipSentence(firstUser, 160)}. Latest focus: ${clipSentence(lastUser, 140)}.`;
	} else if (firstUser) {
		summary = clipSentence(firstUser, 260);
	} else if (title.trim()) {
		summary = title.trim();
	}

	const files: string[] = [];
	for (const turn of turns) {
		for (const m of turn.text.matchAll(WIKILINK_RE)) files.push(m[1]);
		for (const m of turn.text.matchAll(FILE_PATH_RE)) files.push(m[1]);
	}
	const filesTouched = dedupeStrings(files, 15);
	return {
		...(summary ? { summary } : {}),
		decisions: [],
		topics: [],
		...(filesTouched.length ? { filesTouched } : {}),
	};
}

// ---------------------------------------------------------------- Disk transcript readers

export function defaultAgyBrainDir(): string {
	return join(homedir(), ".gemini", "antigravity-cli", "brain");
}

/** Extract clean user prompt text from an Agy transcript USER_INPUT step. */
export function extractAgyUserRequestText(raw: string): string {
	if (!raw) return "";
	let text = raw;
	const reqMatch = text.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
	if (reqMatch) text = reqMatch[1];
	text = text
		.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
		.replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, "")
		.trim();
	return splitContext(text).text.trim();
}

export async function readPiTranscriptTurns(filePath: string): Promise<TranscriptTurn[]> {
	let raw: string;
	try {
		raw = await fs.readFile(filePath, "utf8");
	} catch {
		return [];
	}
	const turns: TranscriptTurn[] = [];
	for (const line of raw.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		let entry: { type?: string; timestamp?: string | number; message?: { role?: string; content?: unknown; timestamp?: number } };
		try {
			entry = JSON.parse(trimmed) as typeof entry;
		} catch {
			continue;
		}
		if (entry.type !== "message" || !entry.message) continue;
		const role = entry.message.role;
		if (role !== "user" && role !== "assistant") continue;
		const rawText = contentText(entry.message.content);
		const text = (role === "user" ? splitContext(rawText).text : rawText).trim();
		if (!text) continue;
		if (role === "user" && isInternalSessionTitle(text)) return [];
		const ts =
			typeof entry.message.timestamp === "number"
				? entry.message.timestamp
				: typeof entry.timestamp === "string"
					? Date.parse(entry.timestamp) || undefined
					: typeof entry.timestamp === "number"
						? entry.timestamp
						: undefined;
		turns.push({ index: turns.length, role, text, ...(ts ? { timestamp: ts } : {}) });
	}
	return turns;
}

export async function readAgyTranscriptTurns(sessionFileOrId: string, brainDir?: string): Promise<TranscriptTurn[]> {
	const id = (sessionFileOrId.startsWith("acp:") ? sessionFileOrId.slice(4) : sessionFileOrId).trim();
	if (!id) return [];
	const logsDir = join(brainDir ?? defaultAgyBrainDir(), id, ".system_generated", "logs");
	const candidates = [join(logsDir, "transcript.jsonl"), join(logsDir, "transcript_full.jsonl")];
	let raw = "";
	for (const candidate of candidates) {
		try {
			raw = await fs.readFile(candidate, "utf8");
			break;
		} catch {
			continue;
		}
	}
	if (!raw) return [];
	const turns: TranscriptTurn[] = [];
	for (const line of raw.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		let step: { type?: string; created_at?: string; content?: unknown };
		try {
			step = JSON.parse(trimmed) as typeof step;
		} catch {
			continue;
		}
		const ts = typeof step.created_at === "string" ? Date.parse(step.created_at) || undefined : undefined;
		if (step.type === "USER_INPUT" && typeof step.content === "string") {
			const text = extractAgyUserRequestText(step.content);
			if (!text) continue;
			if (turns.length === 0 && isInternalSessionTitle(text)) return [];
			turns.push({ index: turns.length, role: "user", text, ...(ts ? { timestamp: ts } : {}) });
		} else if (step.type === "PLANNER_RESPONSE" && typeof step.content === "string") {
			const text = step.content.trim();
			if (!text) continue;
			turns.push({ index: turns.length, role: "assistant", text, ...(ts ? { timestamp: ts } : {}) });
		}
	}
	return turns;
}

export async function readSessionTranscriptTurns(
	sessionFile: string,
	opts: { sessionDirs: string[]; brainDir?: string },
): Promise<TranscriptTurn[]> {
	const trimmed = sessionFile.trim();
	if (!trimmed) return [];
	if (trimmed.startsWith("acp:")) {
		return await readAgyTranscriptTurns(trimmed, opts.brainDir);
	}
	const resolved = isAbsolute(trimmed) && existsSync(trimmed)
		? trimmed
		: resolveLinked(normalizeSessionRef(trimmed), opts.sessionDirs) ?? trimmed;
	return await readPiTranscriptTurns(resolved);
}

// ---------------------------------------------------------------- Search & pagination

/** Lowercase with Turkish accent folding (ı/İ -> i, strip combining marks). */
export function normalizeSearchText(s: string): string {
	return s
		.replace(/İ/g, "i")
		.replace(/I/g, "i")
		.replace(/ı/g, "i")
		.toLowerCase()
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "");
}

function tokenizeQuery(query: string): string[] {
	return normalizeSearchText(query)
		.split(/[^\p{L}\p{N}_./-]+/u)
		.map((t) => t.trim())
		.filter((t) => t.length >= 2);
}

function countMatches(haystack: string, tokens: string[]): number {
	if (!haystack || !tokens.length) return 0;
	let hits = 0;
	for (const tok of tokens) {
		if (haystack.includes(tok)) hits++;
	}
	return hits;
}

function excerptAround(text: string, tokens: string[], maxChars = 240): string {
	const clean = text.replace(/\s+/g, " ").trim();
	if (clean.length <= maxChars) return clean;
	const norm = normalizeSearchText(clean);
	let pos = -1;
	for (const tok of tokens) {
		const idx = norm.indexOf(tok);
		if (idx !== -1 && (pos === -1 || idx < pos)) pos = idx;
	}
	if (pos === -1) return `${clean.slice(0, maxChars - 1).trimEnd()}…`;
	const half = Math.floor(maxChars / 2);
	const start = Math.max(0, pos - Math.floor(half * 0.6));
	const end = Math.min(clean.length, start + maxChars);
	const prefix = start > 0 ? "…" : "";
	const suffix = end < clean.length ? "…" : "";
	return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

export async function searchConversationEntries(opts: {
	query: string;
	entries: ConversationIndexEntry[];
	includeTranscripts?: boolean;
	readTurns?: (entry: ConversationIndexEntry) => Promise<TranscriptTurn[]>;
	limit?: number;
}): Promise<ConversationSearchHit[]> {
	const tokens = tokenizeQuery(opts.query);
	if (!tokens.length) return [];
	const limit = Math.min(Math.max(1, Math.round(opts.limit ?? 15)), 50);
	const includeTranscripts = opts.includeTranscripts !== false && Boolean(opts.readTurns);

	const hits: ConversationSearchHit[] = [];
	for (const entry of opts.entries) {
		const titleScore = countMatches(normalizeSearchText(entry.title), tokens) * 6;
		const topicScore = countMatches(normalizeSearchText([...entry.topics, ...entry.filesTouched].join(" ")), tokens) * 4;
		const decisionScore = countMatches(normalizeSearchText(entry.decisions.join(" ")), tokens) * 3;
		const summaryScore = countMatches(normalizeSearchText(entry.summary), tokens) * 2;
		let score = titleScore + topicScore + decisionScore + summaryScore;
		const snippets: ConversationSearchSnippet[] = [];

		if (includeTranscripts && opts.readTurns) {
			const turns = await opts.readTurns(entry).catch(() => [] as TranscriptTurn[]);
			let matchedTurns = 0;
			for (const turn of turns) {
				const hitsInTurn = countMatches(normalizeSearchText(turn.text), tokens);
				if (hitsInTurn === 0) continue;
				matchedTurns++;
				if (snippets.length < 3) {
					snippets.push({
						turnIndex: turn.index,
						role: turn.role,
						snippet: excerptAround(turn.text, tokens, 240),
					});
				}
			}
			if (matchedTurns > 0) {
				score += Math.min(matchedTurns, 6) * 1.5;
			}
		}

		if (score <= 0) continue;
		hits.push({
			id: entry.sessionRef,
			project: entry.project,
			status: entry.status,
			backend: entry.backend,
			title: entry.title,
			updatedAt: entry.updatedAt,
			...(entry.archivedAt !== undefined ? { archivedAt: entry.archivedAt } : {}),
			summary: entry.summary,
			decisions: entry.decisions,
			topics: entry.topics,
			filesTouched: entry.filesTouched,
			score,
			snippets,
		});
	}

	hits.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
	return hits.slice(0, limit);
}

export function paginateTranscriptTurns(
	turns: TranscriptTurn[],
	offset = 0,
	limit = 20,
	maxTurnChars = 1600,
	maxTotalChars = 18_000,
): PaginatedTranscript {
	const safeOffset = Math.max(0, Math.floor(Number.isFinite(offset) ? offset : 0));
	const safeLimit = Math.min(Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 20)), 50);
	const out: TranscriptTurn[] = [];
	let used = 0;
	let i = safeOffset;
	for (; i < turns.length && out.length < safeLimit; i++) {
		const t = turns[i];
		const clipped = t.text.length > maxTurnChars ? `${t.text.slice(0, maxTurnChars - 1).trimEnd()}…` : t.text;
		if (out.length > 0 && used + clipped.length > maxTotalChars) break;
		out.push({ ...t, text: clipped });
		used += clipped.length;
	}
	return {
		totalTurns: turns.length,
		offset: safeOffset,
		limit: safeLimit,
		hasMore: i < turns.length,
		turns: out,
	};
}
