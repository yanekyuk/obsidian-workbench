import { spawn } from "child_process";
import { StringDecoder } from "string_decoder";
import {
	BRIEF_SUGGESTION_SYSTEM_PROMPT,
	parseBriefSuggestionResponse,
	type BriefSuggestion,
} from "./conversationBriefs";
import type { AgentBackend } from "./rpc/AgentClient";

export interface BriefSuggestRunnerOpts {
	backend: AgentBackend;
	input: string;
	cwd: string;
	piBinary: string;
	piEnv: NodeJS.ProcessEnv;
	piModel?: { provider: string; id: string } | null;
	agyBinary: string;
	agyArgs?: string[];
	agyEnv: NodeJS.ProcessEnv;
	agyModel?: string | null;
	signal?: AbortSignal;
	timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 35_000;

export function buildPiSuggestArgs(opts: Pick<BriefSuggestRunnerOpts, "input" | "piModel">): string[] {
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
		BRIEF_SUGGESTION_SYSTEM_PROMPT,
	];
	if (opts.piModel?.provider && opts.piModel?.id) {
		args.push("--model", `${opts.piModel.provider}/${opts.piModel.id}`);
	}
	args.push("--", opts.input);
	return args;
}

export function buildAgySuggestArgs(
	opts: Pick<BriefSuggestRunnerOpts, "input" | "agyModel" | "agyArgs">,
	timeoutMs = DEFAULT_TIMEOUT_MS,
): string[] {
	const prompt = `${BRIEF_SUGGESTION_SYSTEM_PROMPT}\n\n${opts.input}`;
	const args = [
		"--output-format",
		"json",
		"--disable-slash-commands",
		"--print-timeout",
		`${Math.max(5, Math.ceil(timeoutMs / 1000))}s`,
	];
	if (opts.agyModel) args.push("--model", opts.agyModel);
	if (opts.agyArgs?.length) args.push(...opts.agyArgs);
	// Attach the prompt directly to `--print=` so agy's flag parser never misparses a separate arg.
	args.push(`--print=${prompt}`);
	return args;
}

/** Extracts assistant text and optional conversation ID from `agy --output-format json` stdout. */
export function extractAgyPrintOutput(stdout: string): { text: string; conversationId: string | null } {
	const trimmed = stdout.trim();
	if (!trimmed) return { text: "", conversationId: null };

	const extractFromObj = (obj: Record<string, unknown>): { text: string; id: string | null } => {
		const id =
			(typeof obj.session_id === "string" && obj.session_id) ||
			(typeof obj.sessionId === "string" && obj.sessionId) ||
			(typeof obj.conversation_id === "string" && obj.conversation_id) ||
			(typeof obj.conversationId === "string" && obj.conversationId) ||
			null;

		const direct =
			(typeof obj.result === "string" && obj.result) ||
			(typeof obj.response === "string" && obj.response) ||
			(typeof obj.text === "string" && obj.text) ||
			(typeof obj.output === "string" && obj.output) ||
			(typeof obj.content === "string" && obj.content) ||
			"";
		if (direct) return { text: direct, id };

		if (Array.isArray(obj.content)) {
			const joined = obj.content
				.filter((b): b is { type?: string; text?: string } => Boolean(b && typeof b === "object"))
				.map((b) => (typeof b.text === "string" ? b.text : ""))
				.join("");
			if (joined) return { text: joined, id };
		}
		if (obj.message && typeof obj.message === "object") {
			const inner = extractFromObj(obj.message as Record<string, unknown>);
			return { text: inner.text, id: id ?? inner.id };
		}
		return { text: "", id };
	};

	try {
		const parsed: unknown = JSON.parse(trimmed);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			const res = extractFromObj(parsed as Record<string, unknown>);
			return { text: res.text, conversationId: res.id };
		}
	} catch {
		// Try line-by-line JSON (NDJSON) or plain text fallback.
	}

	let conversationId: string | null = null;
	let lastText = "";
	for (const line of trimmed.split(/\r?\n/)) {
		const s = line.trim();
		if (!s.startsWith("{")) continue;
		try {
			const parsed: unknown = JSON.parse(s);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				const res = extractFromObj(parsed as Record<string, unknown>);
				if (res.id) conversationId = res.id;
				if (res.text) lastText = res.text;
			}
		} catch {
			// Ignore malformed lines
		}
	}
	return { text: lastText || trimmed, conversationId };
}

/** Extracts assistant text from `pi -p --mode json` NDJSON stdout. */
export function extractPiJsonOutput(stdout: string): { text: string; error: string | null } {
	let streamed = "";
	let finalText = "";
	let error: string | null = null;

	for (const line of stdout.split(/\r?\n/)) {
		const s = line.trim();
		if (!s.startsWith("{")) continue;
		let event: {
			type?: string;
			assistantMessageEvent?: { type?: string; delta?: string };
			message?: { role?: string; stopReason?: string; errorMessage?: string; content?: unknown };
		};
		try {
			event = JSON.parse(s);
		} catch {
			continue;
		}
		if (event.type === "message_update" && event.assistantMessageEvent?.type === "text_delta") {
			streamed += event.assistantMessageEvent.delta ?? "";
		} else if (event.type === "message_end" && event.message?.role === "assistant") {
			if (event.message.stopReason === "error") {
				error = event.message.errorMessage ?? "Model returned an error.";
			} else if (Array.isArray(event.message.content)) {
				const text = (event.message.content as Array<{ type?: string; text?: string }>)
					.filter((b) => b?.type === "text" && typeof b.text === "string")
					.map((b) => b.text)
					.join("");
				if (text) finalText = text;
			}
		}
	}
	return { text: finalText || streamed, error };
}

function runCommandWithSignal(
	binary: string,
	args: string[],
	opts: { cwd: string; env: NodeJS.ProcessEnv; signal?: AbortSignal; timeoutMs: number },
): Promise<{ stdout: string; stderr: string; code: number | null; aborted: boolean }> {
	return new Promise((resolve) => {
		if (opts.signal?.aborted) {
			resolve({ stdout: "", stderr: "", code: null, aborted: true });
			return;
		}
		let settled = false;
		let stdout = "";
		let stderr = "";
		let aborted = false;
		const proc = spawn(binary, args, {
			cwd: opts.cwd,
			env: opts.env,
			stdio: ["ignore", "pipe", "pipe"],
		});

		const finish = (code: number | null) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			opts.signal?.removeEventListener("abort", onAbort);
			resolve({ stdout, stderr, code, aborted });
		};

		const killProc = () => {
			try {
				proc.kill("SIGTERM");
			} catch {
				// already exited
			}
		};

		const onAbort = () => {
			aborted = true;
			killProc();
		};
		opts.signal?.addEventListener("abort", onAbort, { once: true });

		const timer = setTimeout(() => {
			aborted = true;
			killProc();
		}, opts.timeoutMs);

		const outDecoder = new StringDecoder("utf8");
		const errDecoder = new StringDecoder("utf8");
		proc.stdout?.on("data", (chunk: Buffer) => {
			stdout += outDecoder.write(chunk);
		});
		proc.stderr?.on("data", (chunk: Buffer) => {
			stderr = (stderr + errDecoder.write(chunk)).slice(-4000);
		});
		proc.on("error", () => finish(null));
		proc.on("close", (code) => {
			stdout += outDecoder.end();
			stderr += errDecoder.end();
			finish(code);
		});
	});
}

async function runPiSuggest(opts: BriefSuggestRunnerOpts, timeoutMs: number): Promise<BriefSuggestion | null> {
	if (!opts.piBinary) return null;
	const args = buildPiSuggestArgs(opts);

	const res = await runCommandWithSignal(opts.piBinary, args, {
		cwd: opts.cwd,
		env: opts.piEnv,
		signal: opts.signal,
		timeoutMs,
	});
	if (res.aborted) return null;
	const parsed = extractPiJsonOutput(res.stdout);
	if (parsed.error || !parsed.text.trim()) {
		console.warn("[agent-workbench] pi brief suggest returned no suggestion", parsed.error || res.stderr.trim() || `exit=${res.code}`);
		return null;
	}
	return parseBriefSuggestionResponse(parsed.text);
}

async function runAgySuggest(opts: BriefSuggestRunnerOpts, timeoutMs: number): Promise<BriefSuggestion | null> {
	if (!opts.agyBinary) return null;
	const args = buildAgySuggestArgs(opts, timeoutMs);

	const res = await runCommandWithSignal(opts.agyBinary, args, {
		cwd: opts.cwd,
		env: opts.agyEnv,
		signal: opts.signal,
		timeoutMs,
	});
	const extracted = extractAgyPrintOutput(res.stdout);
	// Immediately clean up the ephemeral Agy print conversation so it doesn't clutter session history.
	if (extracted.conversationId) {
		try {
			const clean = spawn(opts.agyBinary, ["conversations", "clean", "--yes", extracted.conversationId], {
				cwd: opts.cwd,
				env: opts.agyEnv,
				stdio: "ignore",
			});
			clean.unref?.();
		} catch {
			// Best-effort cleanup
		}
	}
	if (res.aborted || !extracted.text.trim()) {
		if (!res.aborted) {
			console.warn("[agent-workbench] agy brief suggest returned no suggestion", res.stderr.trim() || res.stdout.slice(0, 300) || `exit=${res.code}`);
		}
		return null;
	}
	return parseBriefSuggestionResponse(extracted.text);
}

/** Suggests a crisp, easily scannable title, goal, and tags using an ephemeral non-interactive model call. */
export async function suggestBriefMetadata(opts: BriefSuggestRunnerOpts): Promise<BriefSuggestion | null> {
	if (!opts.input.trim() || opts.signal?.aborted) return null;
	const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const order: Array<() => Promise<BriefSuggestion | null>> =
		opts.backend === "acp"
			? [() => runAgySuggest(opts, timeoutMs), () => runPiSuggest(opts, timeoutMs)]
			: [() => runPiSuggest(opts, timeoutMs), () => runAgySuggest(opts, timeoutMs)];

	for (const attempt of order) {
		if (opts.signal?.aborted) return null;
		const suggestion = await attempt().catch(() => null);
		if (suggestion) return suggestion;
	}
	return null;
}
