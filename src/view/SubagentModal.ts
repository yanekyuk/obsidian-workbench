import { Component, MarkdownRenderer, Modal, Notice, setIcon, type App } from "obsidian";
import { promises as fs } from "fs";
import { homedir } from "os";
import { join } from "path";

export interface SubagentInfo {
	toolCallId: string;
	label: string;
	typeName: string;
	model: string;
	prompt: string;
	startedAt: number;
	launchedTurnId?: number;
	conversationId?: string;
	resultText?: string;
}

interface TranscriptToolCall {
	name?: string;
	args?: Record<string, unknown>;
}

export interface TranscriptStep {
	step_index?: number;
	source?: string;
	type?: string;
	status?: string;
	created_at?: string;
	content?: string;
	thinking?: string;
	tool_calls?: TranscriptToolCall[];
	model?: string;
}

const POLL_INTERVAL_MS = 800;
const MAX_TOOL_OUTPUT_CHARS = 4000;
const BRAIN_DIR = join(homedir(), ".gemini", "antigravity-cli", "brain");
const TERMINAL_STATUSES = new Set(["DONE", "ERROR", "CANCELLED", "CANCELED", "FAILED"]);

export function transcriptPathFor(conversationId: string, brainDir = BRAIN_DIR): string {
	return join(brainDir, conversationId, ".system_generated", "logs", "transcript.jsonl");
}

function unquoteTranscriptArg(value: unknown): string {
	if (typeof value !== "string") return "";
	const trimmed = value.trim();
	if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
		try {
			const parsed = JSON.parse(trimmed);
			if (typeof parsed === "string") return parsed;
		} catch {
			return trimmed.slice(1, -1);
		}
	}
	return trimmed;
}

export function parseTranscript(raw: string): TranscriptStep[] {
	const steps: TranscriptStep[] = [];
	for (const line of raw.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		try {
			steps.push(JSON.parse(trimmed) as TranscriptStep);
		} catch {
			// Ignore incomplete trailing line while the subagent is writing.
		}
	}
	return steps;
}

/** Extracts a subagent's conversationId from the parent session transcript by pairing invoke_subagent calls with their results. */
export function findSubagentConversationIdInParent(
	rawParentTranscript: string,
	subagent: Pick<SubagentInfo, "label" | "prompt" | "startedAt">,
): string | null {
	if (!rawParentTranscript) return null;
	const steps = parseTranscript(rawParentTranscript);
	const needle = subagent.prompt.slice(0, 120).trim();
	const label = subagent.label.trim().toLowerCase();
	const cutoff = subagent.startedAt ? subagent.startedAt - 20_000 : 0;

	let bestId: string | null = null;
	let bestScore = -1;

	for (let i = 0; i < steps.length; i++) {
		const step = steps[i];
		if (step.type !== "PLANNER_RESPONSE" || !Array.isArray(step.tool_calls) || !step.tool_calls.length) continue;

		// Collect the contiguous GENERIC tool-result steps that follow this PLANNER_RESPONSE.
		const results: TranscriptStep[] = [];
		for (let j = i + 1; j < steps.length && steps[j].type === "GENERIC"; j++) {
			results.push(steps[j]);
		}

		for (let callIdx = 0; callIdx < step.tool_calls.length; callIdx++) {
			const call = step.tool_calls[callIdx];
			if (call?.name !== "invoke_subagent") continue;
			const args = call.args ?? {};
			const callPrompt = unquoteTranscriptArg(args.Prompt ?? args.prompt);
			const callRole = unquoteTranscriptArg(args.Role ?? args.role ?? args.TypeName ?? args.typeName).trim().toLowerCase();

			const resultStep = results[callIdx] ?? results.find((r) => typeof r.content === "string" && r.content.includes("Created the following subagent"));
			if (!resultStep || typeof resultStep.content !== "string") continue;
			const idMatch = resultStep.content.match(/"conversationId"\s*:\s*"([0-9a-f-]{36})"/i);
			if (!idMatch) continue;

			const stepTs = resultStep.created_at ? Date.parse(resultStep.created_at) : step.created_at ? Date.parse(step.created_at) : Number.NaN;
			if (cutoff && Number.isFinite(stepTs) && stepTs < cutoff) continue;

			let score = 0;
			if (needle && callPrompt && (callPrompt.includes(needle) || needle.includes(callPrompt.slice(0, 120)))) {
				score += 4;
			}
			if (label && callRole && callRole === label) {
				score += 2;
			}
			if (score > 0 && score >= bestScore) {
				bestScore = score;
				bestId = idMatch[1];
			}
		}
	}
	return bestId;
}

/** True when a subagent's transcript ends on a completed final planner response (no pending tool calls) or terminal error. */
export function isTranscriptFinished(steps: TranscriptStep[]): boolean {
	if (!steps.length) return false;
	const last = steps[steps.length - 1];
	const status = typeof last.status === "string" ? last.status.toUpperCase() : "";
	if (last.type === "ERROR" || status === "ERROR" || status === "CANCELLED" || status === "CANCELED" || status === "FAILED") {
		return true;
	}
	if (last.type === "PLANNER_RESPONSE") {
		const toolCount = Array.isArray(last.tool_calls) ? last.tool_calls.length : 0;
		if (toolCount === 0 && (!status || TERMINAL_STATUSES.has(status))) {
			return true;
		}
	}
	return false;
}

function latestInputTimestamp(steps: TranscriptStep[]): number {
	let latest = 0;
	for (let i = 1; i < steps.length; i++) {
		const step = steps[i];
		if (step.type !== "USER_INPUT" && step.type !== "SYSTEM_MESSAGE") continue;
		const ts = step.created_at ? Date.parse(step.created_at) : Number.NaN;
		if (Number.isFinite(ts) && ts > latest) latest = ts;
	}
	return latest;
}

/** True when the parent session's transcript already received a message from this subagent conversationId
 * (or logged that this subagent / all subagents were stopped/killed after it started). */
export function parentTranscriptReceivedFrom(
	rawParentTranscript: string,
	conversationId: string,
	startedAt?: number,
	label?: string,
	minReceiptTs?: number,
): boolean {
	if (!rawParentTranscript) return false;
	const cutoff = Math.max(startedAt ? startedAt - 5000 : 0, minReceiptTs ?? 0);
	const cleanLabel = label?.trim().toLowerCase() ?? "";

	if (conversationId && rawParentTranscript.includes(`sender=${conversationId}`)) {
		if (!cutoff) return true;
		for (const step of parseTranscript(rawParentTranscript)) {
			if (typeof step.content === "string" && step.content.includes(`sender=${conversationId}`)) {
				const ts = step.created_at ? Date.parse(step.created_at) : Number.NaN;
				if (!Number.isFinite(ts) || ts >= cutoff) return true;
			}
		}
	}

	if (
		rawParentTranscript.includes("All your subagents and background tasks have been stopped") ||
		(cleanLabel && rawParentTranscript.includes("Killed roles:"))
	) {
		for (const step of parseTranscript(rawParentTranscript)) {
			if (typeof step.content !== "string") continue;
			const ts = step.created_at ? Date.parse(step.created_at) : Number.NaN;
			if (startedAt && Number.isFinite(ts) && ts < startedAt - 2000) continue;
			if (
				step.type === "SYSTEM_MESSAGE" &&
				step.content.includes("All your subagents and background tasks have been stopped")
			) {
				return true;
			}
			if (cleanLabel && step.type === "GENERIC" && step.content.includes("Killed roles:")) {
				const killedLine = step.content.match(/Killed roles:\s*(.+)/i)?.[1] ?? "";
				const roles = killedLine
					.split(",")
					.map((r) => r.trim().toLowerCase())
					.filter(Boolean);
				if (roles.includes(cleanLabel)) return true;
			}
		}
	}
	return false;
}

export async function resolveSubagentTranscriptPath(
	subagent: SubagentInfo,
	parentSessionId?: string | null,
	brainDir = BRAIN_DIR,
): Promise<string | null> {
	const cleanParent = parentSessionId
		? parentSessionId.startsWith("acp:")
			? parentSessionId.slice(4)
			: parentSessionId
		: null;

	if (subagent.conversationId) {
		const p = transcriptPathFor(subagent.conversationId, brainDir);
		try {
			await fs.access(p);
			return p;
		} catch {
			return null;
		}
	}

	// First try resolving the exact conversationId from the parent session's transcript.
	if (cleanParent) {
		try {
			const parentRaw = await fs.readFile(transcriptPathFor(cleanParent, brainDir), "utf8");
			const foundId = findSubagentConversationIdInParent(parentRaw, subagent);
			if (foundId) {
				subagent.conversationId = foundId;
				const p = transcriptPathFor(foundId, brainDir);
				try {
					await fs.access(p);
					return p;
				} catch {
					return null;
				}
			}
		} catch {
			// Parent transcript unavailable; fall through to brain directory scan.
		}
	}

	// Fallback: scan recently modified Antigravity brain transcripts and match the initial task message.
	// Subagent transcripts begin with SYSTEM_MESSAGE (wrapping the parent's prompt), while interactive sessions start with USER_INPUT.
	if (!subagent.prompt) return null;
	let entries: string[];
	try {
		entries = await fs.readdir(brainDir);
	} catch {
		return null;
	}

	const cutoff = subagent.startedAt - 15_000;
	const needle = subagent.prompt.slice(0, 120).trim();
	const candidates: { id: string; path: string; mtimeMs: number }[] = [];

	for (const id of entries) {
		if (cleanParent && id === cleanParent) continue;
		const p = transcriptPathFor(id, brainDir);
		try {
			const stat = await fs.stat(p);
			if (stat.mtimeMs >= cutoff) {
				candidates.push({ id, path: p, mtimeMs: stat.mtimeMs });
			}
		} catch {
			// No transcript yet or not a conversation directory.
		}
	}

	candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
	let fallbackMatch: { id: string; path: string } | null = null;
	for (const candidate of candidates.slice(0, 16)) {
		try {
			const raw = await fs.readFile(candidate.path, "utf8");
			const headLines = raw.split("\n", 3);
			for (const line of headLines) {
				const trimmed = line.trim();
				if (!trimmed) continue;
				const step = JSON.parse(trimmed) as TranscriptStep;
				if (
					(step.type === "SYSTEM_MESSAGE" || step.type === "USER_INPUT") &&
					typeof step.content === "string" &&
					step.content.includes(needle)
				) {
					if (cleanParent && step.content.includes(`sender=${cleanParent}`)) {
						subagent.conversationId = candidate.id;
						return candidate.path;
					}
					if (!fallbackMatch) fallbackMatch = candidate;
					break;
				}
			}
		} catch {
			// Ignore unreadable/partial files.
		}
	}
	if (fallbackMatch) {
		subagent.conversationId = fallbackMatch.id;
		return fallbackMatch.path;
	}
	return null;
}

export async function checkSubagentFinished(
	subagent: SubagentInfo,
	parentSessionId?: string | null,
	brainDir = BRAIN_DIR,
): Promise<boolean> {
	let subSteps: TranscriptStep[] = [];
	const path = await resolveSubagentTranscriptPath(subagent, parentSessionId, brainDir);
	if (path) {
		try {
			const raw = await fs.readFile(path, "utf8");
			subSteps = parseTranscript(raw);
			if (isTranscriptFinished(subSteps)) return true;
		} catch {
			// Ignore transient read errors while the file is being written.
		}
	}
	if (parentSessionId) {
		const cleanParent = parentSessionId.startsWith("acp:") ? parentSessionId.slice(4) : parentSessionId;
		try {
			const parentRaw = await fs.readFile(transcriptPathFor(cleanParent, brainDir), "utf8");
			if (!subagent.conversationId) {
				const foundId = findSubagentConversationIdInParent(parentRaw, subagent);
				if (foundId) subagent.conversationId = foundId;
			}
			const revivedAt = latestInputTimestamp(subSteps);
			if (
				parentTranscriptReceivedFrom(
					parentRaw,
					subagent.conversationId ?? "",
					subagent.startedAt,
					subagent.label,
					revivedAt > 0 ? revivedAt : undefined,
				)
			) {
				return true;
			}
		} catch {
			// Parent transcript unavailable.
		}
	}
	return false;
}

function summarizeArgs(args?: Record<string, unknown>): string {
	if (!args || typeof args !== "object") return "";
	const preferredKeys = ["Path", "path", "CommandLine", "command", "Query", "query", "Pattern", "pattern", "Description", "Role"];
	for (const key of preferredKeys) {
		const val = args[key];
		if (typeof val === "string" && val.trim()) {
			const clean = val.replace(/\s+/g, " ").trim();
			return clean.length > 72 ? `${clean.slice(0, 71)}…` : clean;
		}
	}
	for (const val of Object.values(args)) {
		if (typeof val === "string" && val.trim()) {
			const clean = val.replace(/\s+/g, " ").trim();
			return clean.length > 72 ? `${clean.slice(0, 71)}…` : clean;
		}
	}
	return "";
}

export class SubagentModal extends Modal {
	private component = new Component();
	private statusBadgeEl!: HTMLElement;
	private idBadgeEl!: HTMLElement;
	private feedEl!: HTMLElement;
	private pollTimer: number | null = null;
	private lastKey = "";
	private refreshing = false;

	constructor(
		app: App,
		private subagent: SubagentInfo,
		private isStillActive: () => boolean,
		private parentSessionId?: string | null,
		private onFinished?: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.component.load();
		this.modalEl.addClass("pi-subagent-modal");
		this.setTitle(this.subagent.label);

		const { contentEl } = this;
		contentEl.empty();

		const metaBar = contentEl.createDiv({ cls: "pi-subagent-modal-meta" });
		this.statusBadgeEl = metaBar.createSpan({ cls: "pi-subagent-badge" });
		if (this.subagent.typeName) {
			metaBar.createSpan({ cls: "pi-subagent-badge is-muted", text: this.subagent.typeName });
		}
		if (this.subagent.model && this.subagent.model !== "inherit") {
			metaBar.createSpan({ cls: "pi-subagent-badge is-muted", text: this.subagent.model });
		}
		this.idBadgeEl = metaBar.createEl("button", {
			cls: "pi-subagent-badge is-id clickable-icon",
			attr: { type: "button", "aria-label": "Copy conversation ID" },
		});
		this.idBadgeEl.hide();
		this.idBadgeEl.addEventListener("click", () => {
			if (!this.subagent.conversationId) return;
			void navigator.clipboard.writeText(this.subagent.conversationId);
			new Notice("Copied subagent conversation ID");
		});

		const refreshBtn = metaBar.createEl("button", {
			cls: "pi-subagent-refresh clickable-icon",
			attr: { type: "button", "aria-label": "Refresh transcript" },
		});
		setIcon(refreshBtn, "refresh-cw");
		refreshBtn.addEventListener("click", () => {
			this.lastKey = "";
			void this.refresh();
		});

		if (this.subagent.prompt) {
			const promptDetails = contentEl.createEl("details", { cls: "pi-subagent-modal-prompt" });
			promptDetails.createEl("summary", { text: "Task prompt" });
			promptDetails.createDiv({ cls: "pi-subagent-prompt-body", text: this.subagent.prompt });
		}

		this.feedEl = contentEl.createDiv({ cls: "pi-subagent-modal-feed" });

		this.updateBadges();
		void this.refresh();
		this.pollTimer = window.setInterval(() => void this.refresh(), POLL_INTERVAL_MS);
	}

	onClose(): void {
		if (this.pollTimer !== null) {
			window.clearInterval(this.pollTimer);
			this.pollTimer = null;
		}
		this.component.unload();
		this.contentEl.empty();
	}

	private updateBadges(): void {
		const active = this.isStillActive();
		this.statusBadgeEl.setText(active ? "Running" : "Finished");
		this.statusBadgeEl.toggleClass("is-running", active);
		this.statusBadgeEl.toggleClass("is-done", !active);

		if (this.subagent.conversationId) {
			this.idBadgeEl.setText(this.subagent.conversationId.slice(0, 8));
			this.idBadgeEl.setAttribute("title", this.subagent.conversationId);
			this.idBadgeEl.show();
		}
	}

	private async resolveTranscriptPath(): Promise<string | null> {
		const hadId = Boolean(this.subagent.conversationId);
		const path = await resolveSubagentTranscriptPath(this.subagent, this.parentSessionId);
		if (!hadId && this.subagent.conversationId) {
			this.updateBadges();
		}
		return path;
	}

	private async refresh(): Promise<void> {
		if (this.refreshing) return;
		this.refreshing = true;
		try {
			this.updateBadges();
			const path = await this.resolveTranscriptPath();
			if (!path) {
				if (this.lastKey !== "empty") {
					this.lastKey = "empty";
					this.renderEmptyState();
				}
				return;
			}

			const raw = await fs.readFile(path, "utf8");
			const steps = parseTranscript(raw);
			if (this.isStillActive() && isTranscriptFinished(steps)) {
				this.onFinished?.();
				this.updateBadges();
			}
			const key = `${path}:${raw.length}:${this.isStillActive()}`;
			if (key === this.lastKey) return;
			this.lastKey = key;

			this.renderSteps(steps);
		} catch {
			// Ignore transient read errors while file is being updated.
		} finally {
			this.refreshing = false;
		}
	}

	private renderEmptyState(): void {
		this.feedEl.empty();
		if (this.subagent.resultText?.trim()) {
			const block = this.feedEl.createDiv({ cls: "pi-subagent-step markdown-rendered" });
			void MarkdownRenderer.render(this.app, this.subagent.resultText, block, "", this.component);
			return;
		}
		this.feedEl.createDiv({
			cls: "pi-subagent-empty",
			text: this.isStillActive()
				? "Waiting for subagent transcript…"
				: "No local transcript file was found for this subagent.",
		});
	}

	private renderSteps(steps: TranscriptStep[]): void {
		const nearBottom =
			this.feedEl.scrollHeight - this.feedEl.scrollTop - this.feedEl.clientHeight < 64;
		this.feedEl.empty();

		const visible = steps.filter((s, idx) => !(idx === 0 && (s.type === "USER_INPUT" || s.type === "SYSTEM_MESSAGE")));
		if (visible.length === 0) {
			this.feedEl.createDiv({ cls: "pi-subagent-empty", text: "Subagent started — waiting for first step…" });
			return;
		}

		for (const step of visible) {
			if (step.type === "PLANNER_RESPONSE") {
				const card = this.feedEl.createDiv({ cls: "pi-subagent-step is-model" });
				if (step.thinking?.trim()) {
					const details = card.createEl("details", { cls: "pi-subagent-thinking" });
					details.createEl("summary", { text: "Thinking" });
					details.createDiv({ cls: "pi-subagent-thinking-body", text: step.thinking.trim() });
				}
				if (Array.isArray(step.tool_calls) && step.tool_calls.length > 0) {
					const callsEl = card.createDiv({ cls: "pi-subagent-tool-calls" });
					for (const call of step.tool_calls) {
						const row = callsEl.createDiv({ cls: "pi-subagent-tool-call" });
						setIcon(row.createSpan({ cls: "pi-icon" }), "wrench");
						row.createSpan({ cls: "pi-subagent-tool-name", text: call.name ?? "tool" });
						const summary = summarizeArgs(call.args);
						if (summary) row.createSpan({ cls: "pi-subagent-tool-args", text: summary });
					}
				}
				if (step.content?.trim()) {
					const body = card.createDiv({ cls: "pi-subagent-step-body markdown-rendered" });
					void MarkdownRenderer.render(this.app, step.content.trim(), body, "", this.component);
				}
			} else if (step.type === "GENERIC" && step.content?.trim()) {
				const details = this.feedEl.createEl("details", { cls: "pi-subagent-tool-result" });
				const len = step.content.length;
				details.createEl("summary", { text: `Tool output (${len.toLocaleString()} chars)` });
				const text =
					len > MAX_TOOL_OUTPUT_CHARS
						? `${step.content.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n… (truncated)`
						: step.content;
				details.createEl("pre", { text });
			} else if ((step.type === "USER_INPUT" || step.type === "SYSTEM_MESSAGE") && step.content?.trim()) {
				const card = this.feedEl.createDiv({ cls: "pi-subagent-step is-user" });
				card.createDiv({ cls: "pi-subagent-step-label", text: step.type === "SYSTEM_MESSAGE" ? "Parent message" : "Message" });
				card.createDiv({ cls: "pi-subagent-step-body", text: step.content.trim() });
			}
		}

		if (nearBottom) {
			this.feedEl.scrollTop = this.feedEl.scrollHeight;
		}
	}
}
