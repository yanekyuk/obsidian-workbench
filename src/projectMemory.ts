import { spawn } from "child_process";
import { promises as fs } from "fs";
import { join } from "path";
import { StringDecoder } from "string_decoder";
import { extractAgyPrintOutput, extractPiJsonOutput } from "./briefSuggest";
import { normalizeSessionRef } from "./conversationBriefs";
import { projectMatchKey } from "./projectScope";
import type { AgentBackend } from "./rpc/AgentClient";
import { normalizeEvolutionLayer, normalizeSkillSlug, type SkillEvolutionAction, type SkillSuggestion } from "./skillEvolution";

export const PROJECT_MEMORY_DIR = ".agent-workbench/memory";
export const MAX_PROJECT_MEMORY_CONTEXT_CHARS = 1600;
const DEFAULT_MEMORY_TIMEOUT_MS = 45_000;

export type ProjectTaskStatus = "todo" | "in-progress" | "blocked" | "done";

export interface ProjectTaskItem {
	text: string;
	status: ProjectTaskStatus;
	note?: string;
}

export interface SessionMemoryWatermark {
	messageCount: number;
	updatedAt: number;
	titleLocked?: boolean;
	lastTitle?: string;
}

export interface ProjectMemory {
	project: string;
	updatedAt: number;
	tasks: ProjectTaskItem[];
	knowledge: string[];
	deadEnds: string[];
	sessions: Record<string, SessionMemoryWatermark>;
}

export interface ProjectMemorySummary {
	project: string;
	updatedAt: number;
	openTaskCount: number;
	doneTaskCount: number;
	knowledgeCount: number;
	deadEndCount: number;
}

export interface ConversationTurnExcerpt {
	role: "user" | "assistant";
	text: string;
}

export interface ConversationDigestUpdate {
	summary?: string;
	decisions?: string[];
	topics?: string[];
	filesTouched?: string[];
}

export interface ProjectMemoryUpdateResult {
	conversationTitle?: string;
	tasks?: ProjectTaskItem[];
	knowledge?: string[];
	deadEnds?: string[];
	conversationDigest?: ConversationDigestUpdate;
	skillSuggestions?: SkillSuggestion[];
}

export function createEmptyProjectMemory(project: string): ProjectMemory {
	return {
		project,
		updatedAt: 0,
		tasks: [],
		knowledge: [],
		deadEnds: [],
		sessions: {},
	};
}

/** Deterministic, filesystem-safe slug for a canonical project key (e.g. "[[Projects/Agent Workbench]]" -> "projects--agent-workbench"). */
export function projectMemorySlug(projectKey: string): string {
	const mk = projectMatchKey(projectKey) || projectKey.trim().toLowerCase();
	const parts = mk
		.split("/")
		.map((part) =>
			part
				.replace(/[^a-z0-9çğıöşü\-_]+/gi, "-")
				.replace(/-+/g, "-")
				.replace(/^-|-$/g, ""),
		)
		.filter(Boolean);
	const slug = parts.join("--").slice(0, 120);
	return slug || "project";
}

export function projectMemoryPath(vaultPath: string, projectKey: string): string {
	return join(vaultPath, PROJECT_MEMORY_DIR, `${projectMemorySlug(projectKey)}.md`);
}

function checkboxForStatus(status: ProjectTaskStatus): string {
	if (status === "done") return "x";
	if (status === "in-progress") return "/";
	if (status === "blocked") return "!";
	return " ";
}

function statusFromCheckbox(mark: string, explicit?: string): ProjectTaskStatus {
	const e = (explicit ?? "").trim().toLowerCase();
	if (e === "todo" || e === "in-progress" || e === "blocked" || e === "done") return e;
	if (mark === "x" || mark === "X") return "done";
	if (mark === "/") return "in-progress";
	if (mark === "!") return "blocked";
	return "todo";
}

function normalizeTaskStatus(raw: unknown): ProjectTaskStatus {
	const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
	if (s === "done" || s === "completed" || s === "complete") return "done";
	if (s === "in-progress" || s === "in_progress" || s === "doing" || s === "active") return "in-progress";
	if (s === "blocked" || s === "stuck" || s === "waiting") return "blocked";
	return "todo";
}

/** Serialize ProjectMemory to a clean, human-readable Markdown file with JSON metadata comment/frontmatter. */
export function serializeProjectMemory(memory: ProjectMemory): string {
	const meta = {
		project: memory.project,
		updatedAt: memory.updatedAt,
		sessions: memory.sessions,
	};
	const lines: string[] = [
		"---",
		`project: ${JSON.stringify(memory.project)}`,
		`updated: ${memory.updatedAt ? new Date(memory.updatedAt).toISOString() : ""}`,
		"---",
		"",
		`<!-- workbench-memory-meta ${JSON.stringify(meta)} -->`,
		"",
		"## Tasks",
	];
	if (memory.tasks.length) {
		for (const t of memory.tasks) {
			const cleanText = t.text.replace(/\s+/g, " ").trim();
			if (!cleanText) continue;
			const notePart = t.note?.trim() ? ` — ${t.note.replace(/\s+/g, " ").trim()}` : "";
			lines.push(`- [${checkboxForStatus(t.status)}] ${cleanText}${notePart} *(status: ${t.status})*`);
		}
	} else {
		lines.push("- _(No tracked tasks yet)_");
	}
	lines.push("", "## Knowledge");
	if (memory.knowledge.length) {
		for (const item of memory.knowledge) {
			const clean = item.replace(/\s+/g, " ").trim();
			if (clean) lines.push(`- ${clean}`);
		}
	} else {
		lines.push("- _(No learned facts yet)_");
	}
	lines.push("", "## Dead Ends");
	if (memory.deadEnds.length) {
		for (const item of memory.deadEnds) {
			const clean = item.replace(/\s+/g, " ").trim();
			if (clean) lines.push(`- ${clean}`);
		}
	} else {
		lines.push("- _(None recorded)_");
	}
	lines.push("");
	return lines.join("\n");
}

/** Parse a stored `.agent-workbench/memory/<slug>.md` file back into ProjectMemory. */
export function parseProjectMemory(markdown: string, fallbackProject = ""): ProjectMemory {
	const mem = createEmptyProjectMemory(fallbackProject);
	if (!markdown.trim()) return mem;

	// Extract embedded JSON metadata comment
	const metaMatch = markdown.match(/<!--\s*workbench-memory-meta\s+([\s\S]*?)\s*-->/);
	if (metaMatch) {
		try {
			const parsed = JSON.parse(metaMatch[1]) as {
				project?: string;
				updatedAt?: number;
				sessions?: Record<string, SessionMemoryWatermark>;
			};
			if (typeof parsed.project === "string" && parsed.project.trim()) mem.project = parsed.project.trim();
			if (typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt)) mem.updatedAt = parsed.updatedAt;
			if (parsed.sessions && typeof parsed.sessions === "object" && !Array.isArray(parsed.sessions)) {
				for (const [k, v] of Object.entries(parsed.sessions)) {
					if (!v || typeof v !== "object") continue;
					mem.sessions[k] = {
						messageCount: typeof v.messageCount === "number" ? v.messageCount : 0,
						updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : 0,
						...(v.titleLocked ? { titleLocked: true } : {}),
						...(typeof v.lastTitle === "string" && v.lastTitle.trim() ? { lastTitle: v.lastTitle.trim() } : {}),
					};
				}
			}
		} catch {
			// Ignore corrupt metadata comment; still parse markdown sections below.
		}
	}

	const body = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
	let section: "tasks" | "knowledge" | "deadEnds" | null = null;

	for (const rawLine of body.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (/^##\s+Tasks\b/i.test(line)) {
			section = "tasks";
			continue;
		}
		if (/^##\s+Knowledge\b/i.test(line)) {
			section = "knowledge";
			continue;
		}
		if (/^##\s+Dead\s+Ends?\b/i.test(line)) {
			section = "deadEnds";
			continue;
		}
		if (/^##\s+/.test(line)) {
			section = null;
			continue;
		}
		if (!section || !line.startsWith("- ")) continue;
		const content = line.slice(2).trim();
		if (!content || /^_\(.*\)_$/.test(content)) continue;

		if (section === "tasks") {
			const m = content.match(/^\[( |x|X|\/|!)\]\s+([\s\S]+)$/);
			if (!m) continue;
			const mark = m[1];
			let rest = m[2].trim();
			let explicitStatus: string | undefined;
			const statusTag = rest.match(/\s*\*\(status:\s*([a-z-]+)\)\*\s*$/i);
			if (statusTag) {
				explicitStatus = statusTag[1];
				rest = rest.slice(0, statusTag.index).trim();
			}
			let note: string | undefined;
			const dashIdx = rest.indexOf(" — ");
			if (dashIdx !== -1) {
				note = rest.slice(dashIdx + 3).trim() || undefined;
				rest = rest.slice(0, dashIdx).trim();
			}
			if (rest) {
				mem.tasks.push({
					text: rest,
					status: statusFromCheckbox(mark, explicitStatus),
					...(note ? { note } : {}),
				});
			}
		} else if (section === "knowledge") {
			mem.knowledge.push(content);
		} else if (section === "deadEnds") {
			mem.deadEnds.push(content);
		}
	}

	return mem;
}

export async function readProjectMemory(vaultPath: string, projectKey: string): Promise<ProjectMemory> {
	if (!vaultPath || !projectKey) return createEmptyProjectMemory(projectKey);
	try {
		const raw = await fs.readFile(projectMemoryPath(vaultPath, projectKey), "utf8");
		return parseProjectMemory(raw, projectKey);
	} catch {
		return createEmptyProjectMemory(projectKey);
	}
}

export async function writeProjectMemory(vaultPath: string, memory: ProjectMemory): Promise<void> {
	if (!vaultPath || !memory.project) return;
	const dir = join(vaultPath, PROJECT_MEMORY_DIR);
	await fs.mkdir(dir, { recursive: true });
	const filePath = projectMemoryPath(vaultPath, memory.project);
	await fs.writeFile(filePath, serializeProjectMemory(memory), "utf8");
}

export function summarizeProjectMemory(memory: ProjectMemory): ProjectMemorySummary {
	let openTaskCount = 0;
	let doneTaskCount = 0;
	for (const t of memory.tasks) {
		if (t.status === "done") doneTaskCount++;
		else openTaskCount++;
	}
	return {
		project: memory.project,
		updatedAt: memory.updatedAt,
		openTaskCount,
		doneTaskCount,
		knowledgeCount: memory.knowledge.length,
		deadEndCount: memory.deadEnds.length,
	};
}

/** Format a compact `<project-memory>` summary for automatic injection into new project chats. */
export function formatProjectMemoryContext(memory: ProjectMemory | null | undefined, maxChars = MAX_PROJECT_MEMORY_CONTEXT_CHARS): string | null {
	if (!memory) return null;
	const openTasks = memory.tasks.filter((t) => t.status !== "done").slice(0, 12);
	const knowledge = memory.knowledge.slice(0, 15);
	const deadEnds = memory.deadEnds.slice(0, 8);
	if (!openTasks.length && !knowledge.length && !deadEnds.length) return null;

	const sections: string[] = [];
	if (openTasks.length) {
		sections.push(
			"Active tasks:",
			...openTasks.map((t) => `- [${t.status}] ${t.text}${t.note ? ` (${t.note})` : ""}`),
		);
	}
	if (knowledge.length) {
		sections.push("Learned project knowledge:", ...knowledge.map((k) => `- ${k}`));
	}
	if (deadEnds.length) {
		sections.push("Dead ends (already tried & ruled out):", ...deadEnds.map((d) => `- ${d}`));
	}

	const joined = sections.join("\n").trim();
	if (joined.length <= maxChars) return joined;
	return `${joined.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export const PROJECT_MEMORY_SYSTEM_PROMPT = [
	"You are a concise background project-memory and conversation-title maintainer for Agent Workbench.",
	"Given the current project memory (tasks, learned knowledge, dead ends) and new conversation turns, output ONLY a single valid JSON object—no markdown fences, no commentary.",
	"Schema:",
	"{",
	'  "conversationTitle": "Concrete 3-6 word title naming the specific topic/task (no generic labels like Chat or Follow-up; omit if turns are trivial)",',
	'  "tasks": [{ "text": "Short task", "status": "todo|in-progress|blocked|done", "note": "optional brief context" }],',
	'  "knowledge": ["Durable verified fact, decision, path, flag, or architecture takeaway"],',
	'  "deadEnds": ["Approach tried and ruled out with brief reason"],',
	'  "conversationDigest": {',
	'    "summary": "1-3 crisp sentences summarizing this thread and its current outcome/state",',
	'    "decisions": ["Concrete decision or conclusion reached in this thread"],',
	'    "topics": ["short-keyword"],',
	'    "filesTouched": ["path/or/note"]',
	"  },",
	'  "skillSuggestions": [',
	"    {",
	'      "action": "assign-existing|create|search-web",',
	'      "skillName": "kebab-case-skill-name",',
	'      "packId": "domain-pack-id",',
	'      "layer": "functional|opinionated",',
	'      "rationale": "One concise sentence explaining the recurring need or gap",',
	'      "targetScope": "label|project",',
	'      "targetLabel": "optional-label-when-targetScope-is-label",',
	'      "searchQuery": "short query when action is search-web",',
	'      "description": "One-line SKILL.md description when action is create",',
	'      "draftContent": "Concise markdown SKILL.md body when action is create (strictly agnostic functional OR strictly opinionated taste/choices)"',
	"    }",
	"  ]",
	"}",
	"Rules:",
	"- Merge new updates into the existing tasks/knowledge/deadEnds cleanly: update statuses of existing tasks when completed/blocked/in-progress, deduplicate, and prune superseded items.",
	"- Keep at most 18 tasks (prioritize open/in-progress/blocked + most recently completed), 20 knowledge bullets, and 10 dead ends.",
	"- Keep conversationDigest concise and self-contained: summary <= 3 sentences, at most 10 decisions, 12 lowercase topic keywords, and 15 filesTouched.",
	"- Be factual and specific: include exact file paths, flags, commands, or decisions only when actually observed in the transcript.",
	"- Only emit skillSuggestions (max 2, omit or [] if none needed) when Project skill context is provided AND the turns show a clear recurring workflow, reusable taste/choice rule, or missing domain capability NOT already covered by active skills.",
	'- Every skillSuggestion MUST be strictly pure: layer="functional" (agnostic: purely mechanical workflows/checks/commands, zero taste) OR layer="opinionated" (purely contentful ideas, taste, heuristics, choices, zero mechanical boilerplate). Never mix both in one skill.',
	'- Choose action="assign-existing" if a vault skill already exists, "create" for a bespoke local workflow/taste skill, or "search-web" (only if internet search is allowed) for an established external framework/tool skill.',
	"- If the conversation has no project (titleOnly mode), return only conversationTitle and (when archiving or non-trivial) conversationDigest.",
].join("\n");

export function buildProjectMemoryPromptInput(opts: {
	project: string | null;
	currentMemory: ProjectMemory | null;
	currentTitle: string;
	titleLocked: boolean;
	newTurns: ConversationTurnExcerpt[];
	archiving?: boolean;
	existingDigest?: ConversationDigestUpdate | null;
	skillContext?: string | null;
}): string {
	const parts: string[] = [];
	if (opts.project) {
		parts.push(`Project: ${opts.project}`);
	} else {
		parts.push("Mode: titleOnly (no project assigned; return conversationTitle and conversationDigest when useful).");
	}
	parts.push(`Current conversation title: ${opts.currentTitle || "(untitled)"}${opts.titleLocked ? " (LOCKED by user — do not change)" : ""}`);
	if (opts.archiving) {
		parts.push("Lifecycle: ARCHIVING — this conversation is being archived into the project. Produce complete final tasks, knowledge, deadEnds, and a self-contained conversationDigest.");
	}

	if (opts.project && opts.currentMemory) {
		parts.push(
			"",
			"Existing project memory:",
			JSON.stringify(
				{
					tasks: opts.currentMemory.tasks,
					knowledge: opts.currentMemory.knowledge,
					deadEnds: opts.currentMemory.deadEnds,
				},
				null,
				2,
			),
		);
	}

	if (opts.existingDigest && (opts.existingDigest.summary || opts.existingDigest.decisions?.length || opts.existingDigest.topics?.length || opts.existingDigest.filesTouched?.length)) {
		parts.push(
			"",
			"Existing conversation digest:",
			JSON.stringify(opts.existingDigest, null, 2),
		);
	}

	if (opts.project && opts.skillContext?.trim()) {
		parts.push("", opts.skillContext.trim());
	}

	const maxTurnsChars = 8000;
	const turnLines: string[] = [];
	let used = 0;
	for (const turn of opts.newTurns) {
		const clipped = turn.text.replace(/\s+/g, " ").trim().slice(0, 900);
		if (!clipped) continue;
		const line = `${turn.role === "user" ? "User" : "Assistant"}: ${clipped}`;
		if (used + line.length > maxTurnsChars && turnLines.length >= 2) break;
		turnLines.push(line);
		used += line.length;
	}
	parts.push("", "New conversation turns since last sync:", ...turnLines);
	return parts.join("\n");
}

/** Parse the JSON response returned by the background briefing model. */
export function parseProjectMemoryUpdateResponse(raw: string): ProjectMemoryUpdateResult | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
	const candidate = (fenced ? fenced[1] : trimmed).trim();
	const start = candidate.indexOf("{");
	const end = candidate.lastIndexOf("}");
	if (start === -1 || end === -1 || end <= start) return null;

	let parsed: Record<string, unknown>;
	try {
		const obj: unknown = JSON.parse(candidate.slice(start, end + 1));
		if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
		parsed = obj as Record<string, unknown>;
	} catch {
		return null;
	}

	const out: ProjectMemoryUpdateResult = {};
	if (typeof parsed.conversationTitle === "string") {
		const t = parsed.conversationTitle
			.replace(/^["'`]+|["'`]+$/g, "")
			.replace(/\s+/g, " ")
			.trim()
			.slice(0, 80);
		if (t && t.length >= 3) out.conversationTitle = t;
	}

	if (Array.isArray(parsed.tasks)) {
		const tasks: ProjectTaskItem[] = [];
		const seen = new Set<string>();
		for (const item of parsed.tasks) {
			if (!item || typeof item !== "object") continue;
			const rec = item as Record<string, unknown>;
			const text = typeof rec.text === "string" ? rec.text.replace(/\s+/g, " ").trim() : "";
			if (!text) continue;
			const key = text.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);
			const note = typeof rec.note === "string" ? rec.note.replace(/\s+/g, " ").trim() : "";
			tasks.push({
				text,
				status: normalizeTaskStatus(rec.status),
				...(note ? { note } : {}),
			});
			if (tasks.length >= 20) break;
		}
		out.tasks = tasks;
	}

	const cleanBullets = (rawArr: unknown, cap: number): string[] | undefined => {
		if (!Array.isArray(rawArr)) return undefined;
		const items: string[] = [];
		const seen = new Set<string>();
		for (const v of rawArr) {
			if (typeof v !== "string") continue;
			const s = v.replace(/\s+/g, " ").trim();
			if (!s) continue;
			const key = s.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);
			items.push(s);
			if (items.length >= cap) break;
		}
		return items;
	};

	const knowledge = cleanBullets(parsed.knowledge, 24);
	if (knowledge !== undefined) out.knowledge = knowledge;
	const deadEnds = cleanBullets(parsed.deadEnds, 12);
	if (deadEnds !== undefined) out.deadEnds = deadEnds;

	if (parsed.conversationDigest && typeof parsed.conversationDigest === "object" && !Array.isArray(parsed.conversationDigest)) {
		const rec = parsed.conversationDigest as Record<string, unknown>;
		const digest: ConversationDigestUpdate = {};
		if (typeof rec.summary === "string") {
			const s = rec.summary.replace(/\s+/g, " ").trim().slice(0, 600);
			if (s) digest.summary = s;
		}
		const decisions = cleanBullets(rec.decisions, 10);
		if (decisions !== undefined) digest.decisions = decisions;
		const topicsRaw = cleanBullets(rec.topics, 12);
		if (topicsRaw !== undefined) digest.topics = topicsRaw.map((t) => t.toLowerCase());
		const filesTouched = cleanBullets(rec.filesTouched, 15);
		if (filesTouched !== undefined) digest.filesTouched = filesTouched;
		if (digest.summary || digest.decisions?.length || digest.topics?.length || digest.filesTouched?.length) {
			out.conversationDigest = digest;
		}
	}

	if (Array.isArray(parsed.skillSuggestions)) {
		const validActions = new Set<SkillEvolutionAction>(["create", "search-web", "assign-existing"]);
		const suggestions: SkillSuggestion[] = [];
		for (const rawItem of parsed.skillSuggestions) {
			if (!rawItem || typeof rawItem !== "object") continue;
			const rec = rawItem as Record<string, unknown>;
			const actionRaw = typeof rec.action === "string" ? rec.action.trim().toLowerCase() : "";
			if (!validActions.has(actionRaw as SkillEvolutionAction)) continue;
			const action = actionRaw as SkillEvolutionAction;
			const skillName = typeof rec.skillName === "string" ? normalizeSkillSlug(rec.skillName) : "";
			const packId = typeof rec.packId === "string" ? normalizeSkillSlug(rec.packId) : "";
			const layer = normalizeEvolutionLayer(rec.layer);
			const rationale = typeof rec.rationale === "string" ? rec.rationale.replace(/\s+/g, " ").trim().slice(0, 260) : "";
			if (!skillName || !packId || !layer || !rationale) continue;
			const targetScope = rec.targetScope === "label" ? "label" : "project";
			const targetLabel = typeof rec.targetLabel === "string" ? rec.targetLabel.trim().toLowerCase() : undefined;
			const searchQuery = typeof rec.searchQuery === "string" ? rec.searchQuery.replace(/\s+/g, " ").trim().slice(0, 120) : undefined;
			const description = typeof rec.description === "string" ? rec.description.replace(/\s+/g, " ").trim().slice(0, 240) : undefined;
			const draftContent = typeof rec.draftContent === "string" ? rec.draftContent.trim().slice(0, 6000) : undefined;
			if (action === "search-web" && !searchQuery) continue;
			if (action === "create" && !draftContent) continue;
			suggestions.push({
				action,
				skillName,
				packId,
				layer,
				rationale,
				targetScope,
				...(targetLabel ? { targetLabel } : {}),
				...(searchQuery ? { searchQuery } : {}),
				...(description ? { description } : {}),
				...(draftContent ? { draftContent } : {}),
			});
			if (suggestions.length >= 2) break;
		}
		if (suggestions.length) out.skillSuggestions = suggestions;
	}

	if (
		!out.conversationTitle &&
		out.tasks === undefined &&
		out.knowledge === undefined &&
		out.deadEnds === undefined &&
		out.conversationDigest === undefined &&
		out.skillSuggestions === undefined
	) {
		return null;
	}
	return out;
}

export interface BackgroundMemoryRunnerOpts {
	backend: AgentBackend;
	input: string;
	cwd: string;
	piBinary: string;
	piEnv: NodeJS.ProcessEnv;
	piModel?: string | null;
	agyBinary: string;
	agyArgs?: string[];
	agyEnv: NodeJS.ProcessEnv;
	agyModel?: string | null;
	timeoutMs?: number;
}

export function buildPiMemoryArgs(opts: Pick<BackgroundMemoryRunnerOpts, "input" | "piModel">): string[] {
	const args = [
		"-p",
		"--mode",
		"json",
		"--no-session",
		"--no-tools",
		"--no-skills",
		"--no-context-files",
		"--no-prompt-templates",
		"--thinking",
		"off",
		"--system-prompt",
		PROJECT_MEMORY_SYSTEM_PROMPT,
	];
	const model = opts.piModel?.trim();
	if (model) args.push("--model", model);
	args.push("--", opts.input);
	return args;
}

export function buildAgyMemoryArgs(
	opts: Pick<BackgroundMemoryRunnerOpts, "input" | "agyModel" | "agyArgs">,
	timeoutMs = DEFAULT_MEMORY_TIMEOUT_MS,
): string[] {
	const prompt = `${PROJECT_MEMORY_SYSTEM_PROMPT}\n\n${opts.input}`;
	const args = [
		"--output-format",
		"json",
		"--disable-slash-commands",
		"--print-timeout",
		`${Math.max(10, Math.ceil(timeoutMs / 1000))}s`,
	];
	const model = opts.agyModel?.trim();
	if (model) args.push("--model", model);
	if (opts.agyArgs?.length) args.push(...opts.agyArgs);
	args.push(`--print=${prompt}`);
	return args;
}

function runSubprocess(
	binary: string,
	args: string[],
	opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number },
): Promise<{ stdout: string; stderr: string; code: number | null; timedOut: boolean }> {
	return new Promise((resolve) => {
		let settled = false;
		let stdout = "";
		let stderr = "";
		let timedOut = false;
		const proc = spawn(binary, args, {
			cwd: opts.cwd,
			env: opts.env,
			stdio: ["ignore", "pipe", "pipe"],
		});
		const finish = (code: number | null) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve({ stdout, stderr, code, timedOut });
		};
		const timer = setTimeout(() => {
			timedOut = true;
			try {
				proc.kill("SIGTERM");
			} catch {
				// ignore
			}
		}, opts.timeoutMs);
		const outDec = new StringDecoder("utf8");
		const errDec = new StringDecoder("utf8");
		proc.stdout?.on("data", (chunk: Buffer) => {
			stdout += outDec.write(chunk);
		});
		proc.stderr?.on("data", (chunk: Buffer) => {
			stderr = (stderr + errDec.write(chunk)).slice(-4000);
		});
		proc.on("error", () => finish(null));
		proc.on("close", (code) => {
			stdout += outDec.end();
			stderr += errDec.end();
			finish(code);
		});
	});
}

/**
 * Executes the background memory & title maintainer strictly on the conversation's own backend
 * (Pi for Pi sessions, Agy ACP for Agy sessions), cleaning up ephemeral Agy print conversations immediately.
 */
export async function runBackgroundMemoryModel(opts: BackgroundMemoryRunnerOpts): Promise<ProjectMemoryUpdateResult | null> {
	if (!opts.input.trim()) return null;
	const timeoutMs = opts.timeoutMs ?? DEFAULT_MEMORY_TIMEOUT_MS;

	if (opts.backend === "pi") {
		if (!opts.piBinary) return null;
		const args = buildPiMemoryArgs(opts);
		const res = await runSubprocess(opts.piBinary, args, { cwd: opts.cwd, env: opts.piEnv, timeoutMs });
		if (res.timedOut) return null;
		const parsed = extractPiJsonOutput(res.stdout);
		if (parsed.error || !parsed.text.trim()) {
			console.warn("[agent-workbench] pi project memory sync failed", parsed.error || res.stderr.trim() || `exit=${res.code}`);
			return null;
		}
		return parseProjectMemoryUpdateResponse(parsed.text);
	}

	if (!opts.agyBinary) return null;
	const args = buildAgyMemoryArgs(opts, timeoutMs);
	const res = await runSubprocess(opts.agyBinary, args, { cwd: opts.cwd, env: opts.agyEnv, timeoutMs });
	const extracted = extractAgyPrintOutput(res.stdout);
	if (extracted.conversationId) {
		try {
			const clean = spawn(opts.agyBinary, ["conversations", "clean", "--yes", extracted.conversationId], {
				cwd: opts.cwd,
				env: opts.agyEnv,
				stdio: "ignore",
			});
			clean.unref?.();
		} catch {
			// best-effort cleanup
		}
	}
	if (res.timedOut || !extracted.text.trim()) {
		if (!res.timedOut) {
			console.warn("[agent-workbench] agy project memory sync failed", res.stderr.trim() || res.stdout.slice(0, 300) || `exit=${res.code}`);
		}
		return null;
	}
	return parseProjectMemoryUpdateResponse(extracted.text);
}

/** Apply a model update result onto a ProjectMemory object, updating session watermark cleanly. */
export function applyProjectMemoryUpdate(
	memory: ProjectMemory,
	update: ProjectMemoryUpdateResult,
	sessionFile: string,
	messageCount: number,
	now = Date.now(),
): ProjectMemory {
	const ref = normalizeSessionRef(sessionFile) || sessionFile;
	const prevWatermark = memory.sessions[ref];
	const next: ProjectMemory = {
		project: memory.project,
		updatedAt: now,
		tasks: update.tasks !== undefined ? update.tasks : [...memory.tasks],
		knowledge: update.knowledge !== undefined ? update.knowledge : [...memory.knowledge],
		deadEnds: update.deadEnds !== undefined ? update.deadEnds : [...memory.deadEnds],
		sessions: {
			...memory.sessions,
			[ref]: {
				messageCount: Math.max(messageCount, prevWatermark?.messageCount ?? 0),
				updatedAt: now,
				...(prevWatermark?.titleLocked ? { titleLocked: true } : {}),
				...(update.conversationTitle && !prevWatermark?.titleLocked
					? { lastTitle: update.conversationTitle }
					: prevWatermark?.lastTitle
						? { lastTitle: prevWatermark.lastTitle }
						: {}),
			},
		},
	};
	return next;
}
