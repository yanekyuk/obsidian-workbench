import { TFile, normalizePath, type App } from "obsidian";
import { basename } from "path";
import type { FrictionEntry } from "./harness";
import { splitContext } from "./prompt";
import { backendLabel, type AgentBackend } from "./rpc/AgentClient";
import type { AgentMessage, ContentBlock } from "./rpc/types";
import { contentText } from "./sessions";

export const DEFAULT_CONVERSATIONS_FOLDER = "Conversations";
export const BRIEF_TYPE = "conversation-brief";
export type BriefStatus = "active" | "parked" | "done";

export interface ConversationBrief {
	file: TFile;
	path: string;
	title: string;
	date: string;
	updated: string;
	backend: string;
	status: BriefStatus;
	goal: string;
	project: string | null;
	tags: string[];
	sessions: string[];
	mtime: number;
}

export interface BriefDraft {
	title: string;
	goal: string;
	project: string | null;
	tags: string[];
	status: BriefStatus;
	decisions: string;
	openQuestions: string;
	deadEnds: string;
	keyNotes: string[];
	editedFiles: string[];
}

export interface BriefSuggestion {
	title: string;
	goal: string;
	tags: string[];
}

export interface BriefMarkdownInput {
	date: string;
	updated: string;
	status: BriefStatus;
	backend: string;
	goal: string;
	project: string | null;
	tags: string[];
	sessions: string[];
	goalBody: string;
	decisions: string;
	openQuestions: string;
	deadEnds: string;
	keyNotes: string[];
	editedFiles: string[];
}

const MAX_FILENAME_CHARS = 72;
const WIKILINK_RE = /\[\[([^\]|#]+?)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
const PROJECT_FOLDER_RE = /^(?:Projects|Works|Research)\//;

export function normalizeFolderPath(folder: string | undefined): string {
	const cleaned = (folder ?? "").trim().replace(/^\/+|\/+$/g, "");
	return cleaned ? normalizePath(cleaned) : DEFAULT_CONVERSATIONS_FOLDER;
}

export function normalizeSessionRef(sessionFile: string): string {
	const trimmed = sessionFile.trim();
	if (!trimmed) return "";
	return trimmed.startsWith("acp:") ? trimmed : basename(trimmed);
}

export function todayStamp(date = new Date()): string {
	const y = date.getFullYear();
	const m = String(date.getMonth() + 1).padStart(2, "0");
	const d = String(date.getDate()).padStart(2, "0");
	return `${y}-${m}-${d}`;
}

export function dateTimeStamp(date = new Date()): string {
	const h = String(date.getHours()).padStart(2, "0");
	const min = String(date.getMinutes()).padStart(2, "0");
	return `${todayStamp(date)} ${h}:${min}`;
}

const CONTINUATION_STAMP_RE = /(?:\s+(?:·\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}|\(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\)))+$/;
const CONTINUE_HEADER_RE = /^Continue from conversation brief\s+\[\[([^\]|#]+?)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\](?:\s*\("([^"]+)"\))?\.?/i;
const ORIENT_LINE_RE = /Orient directly from this brief[^\n]*/i;

export function stripContinuationTimestamp(title: string): string {
	return title.replace(CONTINUATION_STAMP_RE, "").trim();
}

export function formatBriefContinuationTitle(title: string, date = new Date()): string {
	const base = stripContinuationTimestamp(stripDatePrefix(title.replace(/\s+/g, " ").trim())) || "Conversation brief";
	return `${base} · ${dateTimeStamp(date)}`;
}

export function extractBriefContinuationInfo(text: string): { title: string; goal: string; focus: string } | null {
	const trimmed = text.trim();
	const match = trimmed.match(CONTINUE_HEADER_RE);
	if (!match) return null;
	const linkPath = match[1].trim();
	const linkBase = linkPath.split("/").pop() ?? linkPath;
	const rawTitle = (match[2] ?? "").trim() || stripDatePrefix(linkBase);
	const title = stripContinuationTimestamp(stripDatePrefix(rawTitle)) || "Conversation brief";
	const goalMatch = trimmed.match(/^-\s*\*\*Goal:\*\*\s*(.+)$/m);
	const goal = goalMatch ? cleanSingleLine(goalMatch[1], 160) : "";

	let focus = "";
	const orient = trimmed.match(ORIENT_LINE_RE);
	if (orient && orient.index !== undefined) {
		const after = trimmed.slice(orient.index + orient[0].length).trim();
		if (after) focus = cleanSingleLine(after, 160);
	}
	return { title, goal, focus };
}

export function extractBriefContinuationTitle(text: string): string | null {
	return extractBriefContinuationInfo(text)?.title ?? null;
}

export function sanitizeFileName(name: string, maxChars = MAX_FILENAME_CHARS): string {
	return name
		.replace(/[*_`~>#[\]:|^\\/?<>"]/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/\.+$/, "")
		.slice(0, maxChars)
		.trim();
}

export function parseTagInput(raw: string): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const part of raw.split(/[\s,]+/)) {
		const tag = part.trim().replace(/^#+/, "").replace(/[^\p{L}\p{N}_/-]/gu, "");
		if (!tag) continue;
		const key = tag.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(tag);
	}
	return out;
}

export function formatWikilink(value: string | null | undefined): string | null {
	const trimmed = (value ?? "").trim();
	if (!trimmed) return null;
	if (/^\[\[.*\]\]$/.test(trimmed)) return trimmed;
	return `[[${trimmed.replace(/\.md$/i, "")}]]`;
}

function cleanSingleLine(text: string, maxChars: number): string {
	const first = text
		.replace(/\r/g, "")
		.split("\n")
		.map((l) => l.trim())
		.find((l) => l.length > 0) ?? "";
	const collapsed = first.replace(/\s+/g, " ").replace(/^[-*#>\s]+/, "").trim();
	if (collapsed.length <= maxChars) return collapsed;
	return `${collapsed.slice(0, maxChars - 1).trimEnd()}…`;
}

function yamlString(value: string): string {
	return JSON.stringify(value);
}

export function extractReferencedNotes(
	messages: AgentMessage[],
	editedFiles: string[],
	activeNotePath?: string | null,
	conversationsFolder = DEFAULT_CONVERSATIONS_FOLDER,
): string[] {
	const folderPrefix = `${normalizeFolderPath(conversationsFolder)}/`;
	const notes: string[] = [];
	const seen = new Set<string>();
	const pushNote = (raw: string) => {
		const target = raw.trim().replace(/\.md$/i, "");
		if (!target) return;
		if (target.startsWith(folderPrefix) || target === normalizeFolderPath(conversationsFolder)) return;
		const key = target.toLowerCase();
		if (seen.has(key)) return;
		seen.add(key);
		notes.push(target);
	};

	if (activeNotePath && activeNotePath.endsWith(".md")) pushNote(activeNotePath);

	for (const file of editedFiles) {
		if (file.endsWith(".md")) pushNote(file);
	}

	for (const msg of messages) {
		if (msg.role === "user") {
			const { text, notePath } = splitContext(contentText(msg.content));
			if (notePath && notePath.endsWith(".md")) pushNote(notePath);
			for (const match of text.matchAll(WIKILINK_RE)) pushNote(match[1]);
		} else if (msg.role === "assistant") {
			const blocks = Array.isArray(msg.content) ? (msg.content as ContentBlock[]) : [];
			for (const block of blocks) {
				if (block.type === "text" && block.text) {
					for (const match of block.text.matchAll(WIKILINK_RE)) pushNote(match[1]);
				}
			}
		}
	}

	return notes.slice(0, 15);
}

export function inferProjectLink(referencedNotes: string[], activeNotePath?: string | null): string | null {
	if (activeNotePath && activeNotePath.endsWith(".md") && PROJECT_FOLDER_RE.test(activeNotePath)) {
		return formatWikilink(activeNotePath);
	}
	const projectNote = referencedNotes.find((n) => PROJECT_FOLDER_RE.test(n));
	if (projectNote) return formatWikilink(projectNote);
	if (activeNotePath && activeNotePath.endsWith(".md")) return formatWikilink(activeNotePath);
	return null;
}

export function inferBriefDraft(opts: {
	title: string;
	messages: AgentMessage[];
	editedFiles: string[];
	todos?: string | null;
	friction?: FrictionEntry[];
	activeNotePath?: string | null;
	conversationsFolder?: string;
}): BriefDraft {
	const userTexts = opts.messages
		.filter((m): m is Extract<AgentMessage, { role: "user" }> => m.role === "user")
		.map((m) => splitContext(contentText(m.content)).text.trim())
		.filter(Boolean);

	const assistantTexts = opts.messages
		.filter((m): m is Extract<AgentMessage, { role: "assistant" }> => m.role === "assistant")
		.map((m) => {
			const blocks = Array.isArray(m.content) ? (m.content as ContentBlock[]) : [];
			return blocks
				.filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text" && Boolean(b.text?.trim()))
				.map((b) => b.text.trim())
				.join("\n\n");
		})
		.filter(Boolean);

	const firstUser = userTexts[0] ?? "";
	const contInfo = extractBriefContinuationInfo(firstUser);
	const cleanedInputTitle = stripContinuationTimestamp(
		extractBriefContinuationTitle(opts.title) ?? stripDatePrefix(opts.title.trim()),
	);
	const fallbackUserTitle = contInfo?.title || cleanSingleLine(firstUser, 64);
	const title = sanitizeFileName(cleanedInputTitle || fallbackUserTitle || "Conversation brief");
	const goal = contInfo
		? contInfo.focus || contInfo.goal || contInfo.title
		: cleanSingleLine(firstUser || cleanedInputTitle, 160);

	const latestAssistant = assistantTexts[assistantTexts.length - 1] ?? "";
	const decisions = latestAssistant
		? latestAssistant.length > 1400
			? `${latestAssistant.slice(0, 1400).trimEnd()}\n\n…`
			: latestAssistant
		: "_Capture key decisions, findings, or conclusions here._";

	const openParts: string[] = [];
	if (opts.todos?.trim()) openParts.push(opts.todos.trim());
	if (userTexts.length > 1) {
		const latest = cleanSingleLine(userTexts[userTexts.length - 1], 240);
		if (latest && latest !== goal) openParts.push(`- Latest focus: ${latest}`);
	}
	const openQuestions = openParts.length ? openParts.join("\n\n") : "- _None recorded yet._";

	const friction = opts.friction ?? [];
	const deadEnds = friction.length
		? friction
				.slice(-8)
				.map((f) => `- [${f.kind}] ${f.tool ? `\`${f.tool}\`: ` : ""}${f.detail}`)
				.join("\n")
		: "- _None recorded._";

	const keyNotes = extractReferencedNotes(
		opts.messages,
		opts.editedFiles,
		opts.activeNotePath,
		opts.conversationsFolder,
	);
	const project = inferProjectLink(keyNotes, opts.activeNotePath);
	const nonNoteFiles = opts.editedFiles.filter((f) => !f.endsWith(".md")).slice(0, 15);

	return {
		title,
		goal,
		project,
		tags: [],
		status: "active",
		decisions,
		openQuestions,
		deadEnds,
		keyNotes,
		editedFiles: nonNoteFiles,
	};
}

export function renderBriefMarkdown(input: BriefMarkdownInput): string {
	const fm: string[] = [
		"---",
		`type: ${BRIEF_TYPE}`,
		`date: ${input.date}`,
		`updated: ${input.updated}`,
		`status: ${input.status}`,
		`backend: ${input.backend}`,
	];
	if (input.goal.trim()) fm.push(`goal: ${yamlString(input.goal.trim())}`);
	const project = formatWikilink(input.project);
	if (project) fm.push(`project: ${yamlString(project)}`);
	if (input.tags.length) {
		fm.push("tags:");
		for (const tag of input.tags) fm.push(`  - ${tag}`);
	}
	if (input.sessions.length) {
		fm.push("sessions:");
		for (const s of input.sessions) fm.push(`  - ${yamlString(s)}`);
	}
	fm.push("private: true");
	fm.push("---");

	const refs: string[] = [];
	for (const note of input.keyNotes) refs.push(`- [[${note}]]`);
	for (const file of input.editedFiles) refs.push(`- \`${file}\``);

	const body = [
		"## Goal",
		"",
		input.goalBody.trim() || input.goal.trim() || "_Describe the goal or idea behind this thread._",
		"",
		"## Decisions & findings",
		"",
		input.decisions.trim() || "_None recorded yet._",
		"",
		"## Open questions & next steps",
		"",
		input.openQuestions.trim() || "- _None recorded yet._",
		"",
		"## Dead ends",
		"",
		input.deadEnds.trim() || "- _None recorded._",
		"",
		"## Key notes & files",
		"",
		refs.length ? refs.join("\n") : "- _None linked yet._",
		"",
	].join("\n");

	return `${fm.join("\n")}\n\n${body}`;
}

export function stripFrontmatter(content: string): string {
	const normalized = content.replace(/\r\n/g, "\n");
	const match = normalized.match(/^---\n[\s\S]*?\n---(?:\n+|$)/);
	return (match ? normalized.slice(match[0].length) : normalized).trim();
}

export function buildContinuePrompt(opts: {
	briefPath: string;
	title: string;
	goal?: string;
	project?: string | null;
	tags?: string[];
	body: string;
}): string {
	const link = `[[${opts.briefPath.replace(/\.md$/i, "")}]]`;
	const metaLines = [
		opts.goal ? `- **Goal:** ${opts.goal}` : null,
		opts.project ? `- **Project:** ${opts.project}` : null,
		opts.tags?.length ? `- **Tags:** ${opts.tags.map((t) => `#${t}`).join(" ")}` : null,
	].filter(Boolean);

	const parts = [
		`Continue from conversation brief ${link} ("${opts.title}").`,
		...(metaLines.length ? [metaLines.join("\n")] : []),
		opts.body.trim(),
		"---",
		"Orient directly from this brief and any referenced vault notes or files on disk (verify facts rather than assuming stale details), then let's pick up from the next concrete step.",
	];
	return parts.join("\n\n");
}

export function buildPolishBriefPrompt(
	briefPath: string,
	opts?: { allowRename?: boolean; datePrefix?: string },
): string {
	const link = `[[${briefPath.replace(/\.md$/i, "")}]]`;
	const folder = briefPath.includes("/") ? briefPath.slice(0, briefPath.lastIndexOf("/")) : DEFAULT_CONVERSATIONS_FOLDER;
	const datePrefix = opts?.datePrefix || todayStamp();
	const renameInstruction = opts?.allowRename
		? `- **Title (rename file):** Choose a concrete, immediately recognizable 3–7 word title naming the specific topic, feature, or decision (no quotes, no "Brief:" / "Summary:" / "Continue from" boilerplate), and rename \`${briefPath}\` to \`${folder}/${datePrefix} <Title>.md\` (preserving the \`${datePrefix} \` date prefix).`
		: null;
	return [
		`Please distill and polish the conversation brief at \`${briefPath}\` (${link}) based on our conversation so far.`,
		"",
		"Update the note directly with crisp, high-signal content so a fresh future Agy or Pi session can resume seamlessly:",
		...(renameInstruction ? [renameInstruction] : []),
		"- **Frontmatter & goal:** Keep existing frontmatter keys (`type`, `date`, `updated`, `status`, `backend`, `sessions`, `private`), and write a crisp, easily detectable 1-sentence `goal` (<= 140 chars) stating what this thread is trying to figure out, decide, or build, plus `project` and 2–5 concise lowercase `tags`.",
		"- **Body:** Tighten `## Goal`, `## Decisions & findings`, `## Open questions & next steps`, `## Dead ends`, and `## Key notes & files` (using Obsidian `[[wikilinks]]` for vault notes).",
		"- Keep it scannable (~1 page, no raw transcript dump, no `# H1` heading since the file name is the title).",
	].join("\n");
}

export const BRIEF_SUGGESTION_SYSTEM_PROMPT = `You name and summarize a chat session for an Obsidian conversation brief index.

Return ONLY valid JSON with no markdown fences and no extra prose:
{"title":"...","goal":"...","tags":["..."]}

Rules:
- title: 3 to 7 concrete words that make this thread instantly recognizable in a long list of briefs. Name the specific feature, bug, topic, note, or decision (e.g. "Agent Workbench brief title & skill scoping", "Vulkan frame pacing regression", "FLAP vault layout migration"). No date prefix, no quotes, no prefixes like "Brief:", "Summary:", or "Continue from".
- goal: One crisp, specific sentence (max 140 characters) describing what this thread is trying to figure out, decide, or build.
- tags: 2 to 4 short lowercase topic tags (letters, numbers, hyphens only, no #).
- Do not call any tools.`;

export function buildBriefSuggestionInput(opts: {
	messages: AgentMessage[];
	editedFiles: string[];
	project?: string | null;
	existingTitle?: string | null;
	existingGoal?: string | null;
	keyNotes?: string[];
}): string {
	const turns: Array<{ role: "User" | "Assistant"; text: string }> = [];
	for (const msg of opts.messages) {
		if (msg.role === "user") {
			const raw = splitContext(contentText(msg.content)).text.trim();
			if (!raw) continue;
			const cont = extractBriefContinuationInfo(raw);
			const text = cont
				? [
						`[Continued from brief "${cont.title}"]`,
						cont.goal ? `Goal: ${cont.goal}` : "",
						cont.focus ? `Focus: ${cont.focus}` : "",
					]
						.filter(Boolean)
						.join(" ")
				: raw;
			turns.push({ role: "User", text });
		} else if (msg.role === "assistant") {
			const blocks = Array.isArray(msg.content) ? (msg.content as ContentBlock[]) : [];
			const text = blocks
				.filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text" && Boolean(b.text?.trim()))
				.map((b) => b.text.trim())
				.join("\n")
				.trim();
			if (text) turns.push({ role: "Assistant", text });
		}
	}

	// Keep the opening turns and the most recent turns so long chats stay compact and fast.
	const selected =
		turns.length <= 8
			? turns
			: [...turns.slice(0, 3), ...turns.slice(-5)];

	const sections: string[] = [];
	if (opts.project) sections.push(`Project: ${opts.project}`);
	if (opts.existingTitle) sections.push(`Current title: ${opts.existingTitle}`);
	if (opts.existingGoal) sections.push(`Current goal: ${opts.existingGoal}`);
	if (opts.keyNotes?.length) sections.push(`Referenced notes: ${opts.keyNotes.slice(0, 8).join(", ")}`);
	if (opts.editedFiles.length) sections.push(`Edited files: ${opts.editedFiles.slice(0, 8).join(", ")}`);

	const transcriptLines: string[] = [];
	let budget = 4200;
	for (const turn of selected) {
		const clipped = turn.text.length > 700 ? `${turn.text.slice(0, 699).trimEnd()}…` : turn.text;
		const line = `${turn.role}: ${clipped}`;
		if (budget - line.length < 0 && transcriptLines.length >= 2) break;
		transcriptLines.push(line);
		budget -= line.length;
	}
	if (transcriptLines.length) {
		sections.push("Conversation excerpt:\n" + transcriptLines.join("\n\n"));
	}
	return sections.join("\n\n");
}

export function parseBriefSuggestionResponse(raw: string): BriefSuggestion | null {
	const cleaned = raw
		.trim()
		.replace(/^```(?:json)?\s*/i, "")
		.replace(/\s*```$/i, "")
		.trim();
	if (!cleaned) return null;

	const tryParse = (candidate: string): Record<string, unknown> | null => {
		try {
			const parsed: unknown = JSON.parse(candidate);
			return parsed && typeof parsed === "object" && !Array.isArray(parsed)
				? (parsed as Record<string, unknown>)
				: null;
		} catch {
			return null;
		}
	};

	let obj = tryParse(cleaned);
	if (!obj) {
		const start = cleaned.indexOf("{");
		const end = cleaned.lastIndexOf("}");
		if (start !== -1 && end > start) {
			obj = tryParse(cleaned.slice(start, end + 1));
		}
	}
	if (!obj) return null;

	const rawTitle = typeof obj.title === "string" ? obj.title : "";
	const rawGoal = typeof obj.goal === "string" ? obj.goal : "";
	const strippedTitle = stripContinuationTimestamp(
		stripDatePrefix(
			rawTitle
				.replace(/^(?:brief|conversation brief|summary|continuation(?:\s+of|\s+from)?)\s*:\s*/i, "")
				.trim(),
		),
	);
	const title = sanitizeFileName(strippedTitle, MAX_FILENAME_CHARS);
	const goal = cleanSingleLine(rawGoal, 160);
	const tags = Array.isArray(obj.tags)
		? parseTagInput(obj.tags.map((t) => String(t ?? "")).join(",")).slice(0, 5)
		: typeof obj.tags === "string"
			? parseTagInput(obj.tags).slice(0, 5)
			: [];

	if (!title && !goal) return null;
	return { title, goal, tags };
}

// ---------------------------------------------------------------- Obsidian vault operations

function parseStatus(raw: unknown): BriefStatus {
	return raw === "parked" || raw === "done" ? raw : "active";
}

function normalizeStringArray(raw: unknown): string[] {
	if (Array.isArray(raw)) return raw.map((v) => String(v ?? "").trim()).filter(Boolean);
	if (typeof raw === "string" && raw.trim()) return parseTagInput(raw);
	return [];
}

function stripDatePrefix(name: string): string {
	return name.replace(/^\d{4}-\d{2}-\d{2}\s+/, "").trim() || name;
}

export function isConversationBrief(app: App, file: TFile, folder: string): boolean {
	if (file.extension !== "md") return false;
	const fm = app.metadataCache.getFileCache(file)?.frontmatter;
	if (fm?.type === BRIEF_TYPE) return true;
	const prefix = `${normalizeFolderPath(folder)}/`;
	return file.path.startsWith(prefix);
}

export function readConversationBrief(app: App, file: TFile): ConversationBrief {
	const cache = app.metadataCache.getFileCache(file);
	const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;
	const rawTags = normalizeStringArray(fm.tags).map((t) => t.replace(/^#+/, ""));
	const rawSessions = Array.isArray(fm.sessions)
		? fm.sessions.map((s) => String(s ?? "").trim()).filter(Boolean)
		: typeof fm["pi-session"] === "string" && fm["pi-session"].trim()
			? [fm["pi-session"].trim()]
			: [];
	const date = typeof fm.date === "string" ? fm.date : todayStamp(new Date(file.stat.ctime));
	const updated = typeof fm.updated === "string" ? fm.updated : todayStamp(new Date(file.stat.mtime));
	const backend = typeof fm.backend === "string" ? fm.backend : "";
	const goal = typeof fm.goal === "string" ? fm.goal.trim() : "";
	const project = typeof fm.project === "string" && fm.project.trim() ? fm.project.trim() : null;

	return {
		file,
		path: file.path,
		title: stripDatePrefix(file.basename),
		date,
		updated,
		backend,
		status: parseStatus(fm.status),
		goal,
		project,
		tags: rawTags,
		sessions: rawSessions,
		mtime: file.stat.mtime,
	};
}

export function listConversationBriefs(app: App, folder: string): ConversationBrief[] {
	const normalized = normalizeFolderPath(folder);
	const files = app.vault.getMarkdownFiles().filter((file) => isConversationBrief(app, file, normalized));
	const statusRank: Record<BriefStatus, number> = { active: 0, parked: 1, done: 2 };
	return files
		.map((file) => readConversationBrief(app, file))
		.sort((a, b) => statusRank[a.status] - statusRank[b.status] || b.mtime - a.mtime);
}

export function findBriefForSession(app: App, folder: string, sessionFile: string | null): ConversationBrief | null {
	if (!sessionFile) return null;
	const ref = normalizeSessionRef(sessionFile);
	if (!ref) return null;
	return listConversationBriefs(app, folder).find((brief) => brief.sessions.includes(ref)) ?? null;
}

export async function ensureFolder(app: App, folderPath: string): Promise<void> {
	const normalized = normalizeFolderPath(folderPath);
	const parts = normalized.split("/");
	let current = "";
	for (const part of parts) {
		current = current ? `${current}/${part}` : part;
		if (!app.vault.getAbstractFileByPath(current)) {
			await app.vault.createFolder(current);
		}
	}
}

export async function createConversationBriefFile(
	app: App,
	folder: string,
	opts: {
		title: string;
		goal: string;
		project: string | null;
		tags: string[];
		status: BriefStatus;
		backend: AgentBackend;
		sessionFile: string | null;
		draft: BriefDraft;
		open?: boolean;
	},
): Promise<TFile> {
	const targetFolder = normalizeFolderPath(folder);
	await ensureFolder(app, targetFolder);
	const stamp = todayStamp();
	const cleanTitle = sanitizeFileName(opts.title) || "Conversation brief";
	const baseName = `${stamp} ${cleanTitle}`;
	let path = normalizePath(`${targetFolder}/${baseName}.md`);
	for (let n = 2; app.vault.getAbstractFileByPath(path); n++) {
		path = normalizePath(`${targetFolder}/${baseName} ${n}.md`);
	}

	const sessionRef = opts.sessionFile ? normalizeSessionRef(opts.sessionFile) : "";
	const markdown = renderBriefMarkdown({
		date: stamp,
		updated: stamp,
		status: opts.status,
		backend: backendLabel(opts.backend).toLowerCase(),
		goal: opts.goal,
		project: opts.project,
		tags: opts.tags,
		sessions: sessionRef ? [sessionRef] : [],
		goalBody: opts.goal,
		decisions: opts.draft.decisions,
		openQuestions: opts.draft.openQuestions,
		deadEnds: opts.draft.deadEnds,
		keyNotes: opts.draft.keyNotes,
		editedFiles: opts.draft.editedFiles,
	});

	const file = await app.vault.create(path, markdown);
	if (opts.open !== false) {
		await app.workspace.getLeaf("tab").openFile(file);
	}
	return file;
}

export async function updateConversationBriefMeta(
	app: App,
	file: TFile,
	opts: {
		goal: string;
		project: string | null;
		tags: string[];
		status: BriefStatus;
		backend: AgentBackend;
		sessionFile: string | null;
		open?: boolean;
	},
): Promise<TFile> {
	const stamp = todayStamp();
	const sessionRef = opts.sessionFile ? normalizeSessionRef(opts.sessionFile) : "";
	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		fm.type = BRIEF_TYPE;
		if (!fm.date) fm.date = stamp;
		fm.updated = stamp;
		fm.status = opts.status;
		fm.backend = backendLabel(opts.backend).toLowerCase();
		if (opts.goal.trim()) fm.goal = opts.goal.trim();
		else delete fm.goal;
		const project = formatWikilink(opts.project);
		if (project) fm.project = project;
		else delete fm.project;
		if (opts.tags.length) fm.tags = opts.tags;
		else delete fm.tags;
		const existing = Array.isArray(fm.sessions) ? fm.sessions.map((s) => String(s ?? "").trim()).filter(Boolean) : [];
		if (sessionRef && !existing.includes(sessionRef)) existing.push(sessionRef);
		if (existing.length) fm.sessions = existing;
		fm.private = true;
	});
	if (opts.open !== false) {
		await app.workspace.getLeaf("tab").openFile(file);
	}
	return file;
}

export async function appendSessionToBrief(
	app: App,
	file: TFile,
	sessionFile: string,
	backend: AgentBackend,
): Promise<void> {
	const ref = normalizeSessionRef(sessionFile);
	if (!ref) return;
	const stamp = todayStamp();
	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		fm.updated = stamp;
		fm.backend = backendLabel(backend).toLowerCase();
		const existing = Array.isArray(fm.sessions) ? fm.sessions.map((s) => String(s ?? "").trim()).filter(Boolean) : [];
		if (!existing.includes(ref)) existing.push(ref);
		fm.sessions = existing;
	});
}

export async function updateBriefStatus(app: App, file: TFile, status: BriefStatus): Promise<void> {
	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		fm.status = status;
		fm.updated = todayStamp();
	});
}
