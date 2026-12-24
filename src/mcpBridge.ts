import { randomBytes } from "crypto";
import { writeFileSync } from "fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "http";
import { tmpdir } from "os";
import { join } from "path";
import type { BrowserControl } from "./browser";
import type { ObsidianCallerContext, ObsidianControl } from "./obsidianControl";
import type { AcpMcpServerStdio } from "./rpc/AgentClient";

export const MAX_MCP_TEXT_CHARS = 24_000;

/** Caps oversized MCP tool responses so a single huge DOM or search dump cannot poison the context.
 * Full output is spilled to a temp file so the agent can read specific slices on demand. */
export function capMcpText(
	toolName: string,
	raw: string,
	maxChars = MAX_MCP_TEXT_CHARS,
	spillDir = tmpdir(),
): string {
	if (raw.length <= maxChars) return raw;
	const safeName = toolName.replace(/[^a-zA-Z0-9_-]/g, "_");
	const spillPath = join(spillDir, `obsidian-workbench-${safeName}-${randomBytes(4).toString("hex")}.txt`);
	let savedNote = "";
	try {
		writeFileSync(spillPath, raw, "utf8");
		savedNote = ` Full output saved to ${spillPath} (read slices with offset/limit).`;
	} catch {
		savedNote = "";
	}
	const headLen = Math.floor(maxChars * 0.7);
	const tailLen = Math.max(0, maxChars - headLen - 300);
	const head = raw.slice(0, headLen);
	const tail = tailLen > 0 ? raw.slice(-tailLen) : "";
	const omitted = raw.length - head.length - tail.length;
	return `${head}\n\n[… ${omitted} chars omitted from ${toolName} (${raw.length} chars total).${savedNote}]\n\n${tail}`;
}

interface McpToolDef {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
}

const OBSIDIAN_TOOLS: McpToolDef[] = [
	{
		name: "obsidian_search",
		description: "Ranked keyword search across the Obsidian vault. Returns matching note sections with headings, line ranges, and snippets.",
		inputSchema: {
			type: "object",
			properties: {
				query: { type: "string", description: "Search query words." },
				folder: { type: "string", description: "Optional folder path prefix to restrict search." },
				limit: { type: "number", description: "Maximum number of hits (default 8, max 20)." },
			},
			required: ["query"],
		},
	},
	{
		name: "obsidian_note_info",
		description: "Read a note's frontmatter properties, aliases, tags, headings, outgoing links, unresolved links, and backlinks from Obsidian's metadata cache.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "Vault path or note name. Defaults to the currently open note." },
			},
		},
	},
	{
		name: "obsidian_tags",
		description: "List all vault tags with counts, or list notes carrying a specific tag.",
		inputSchema: {
			type: "object",
			properties: {
				tag: { type: "string", description: "Optional tag (with or without #) to list matching notes." },
				prefix: { type: "string", description: "Optional tag prefix filter." },
			},
		},
	},
	{
		name: "obsidian_set_properties",
		description: "Safely set or remove YAML frontmatter properties on a note through Obsidian.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "Vault path or note name. Defaults to the currently open note." },
				set: { type: "object", description: "Key-value pairs to set in frontmatter." },
				remove: { type: "array", items: { type: "string" }, description: "Property keys to remove." },
			},
		},
	},
	{
		name: "obsidian_open",
		description: "Open a note in Obsidian.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "Vault path or note name." },
				newTab: { type: "boolean", description: "Open in a new tab." },
			},
		},
	},
	{
		name: "obsidian_commands",
		description: "List available Obsidian command palette commands and their IDs.",
		inputSchema: {
			type: "object",
			properties: {
				query: { type: "string", description: "Optional words to filter command IDs or names." },
			},
		},
	},
	{
		name: "obsidian_run_command",
		description: "Run an Obsidian command by ID (subject to user allowlist).",
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string", description: "Command ID to execute." },
			},
			required: ["id"],
		},
	},
	{
		name: "obsidian_projects",
		description: "List or organize Agent Workbench projects (loaded/unloaded state, composable project labels, label->skill mappings, per-project skill overrides, hidden projects, custom display labels, and child-to-parent merges).",
		inputSchema: {
			type: "object",
			properties: {
				mode: { type: "string", enum: ["list", "organize"], description: '"list" to inspect projects and current organization, or "organize" to update the catalog.' },
				loaded: { type: "array", items: { type: "string" }, description: "Project keys to keep loaded and visible in the Navigator." },
				projectLabels: {
					type: "object",
					additionalProperties: { type: "array", items: { type: "string" } },
					description: 'Composable lowercase labels per project key, e.g. { "[[Projects/vodka]]": ["gaming", "graphics", "linux"] }.',
				},
				labelSkills: {
					type: "object",
					additionalProperties: {
						type: "object",
						properties: {
							functional: { type: "array", items: { type: "string" } },
							opinionated: { type: "array", items: { type: "string" } },
							defaultMode: { type: "string", enum: ["functional", "opinionated"] },
						},
					},
					description: "Label -> default functional/opinionated packs or skill names inherited automatically by projects with that label.",
				},
				projectSkills: {
					type: "object",
					additionalProperties: {
						type: "object",
						properties: {
							mode: { type: "string", enum: ["functional", "opinionated"] },
							addFunctional: { type: "array", items: { type: "string" } },
							removeFunctional: { type: "array", items: { type: "string" } },
							addOpinionated: { type: "array", items: { type: "string" } },
							removeOpinionated: { type: "array", items: { type: "string" } },
						},
					},
					description: "Per-project skill & mode overrides layered on top of composable label defaults.",
				},
				groups: {
					type: "array",
					items: {
						type: "object",
						properties: {
							name: { type: "string" },
							projects: { type: "array", items: { type: "string" } },
						},
						required: ["name", "projects"],
					},
					description: "Legacy named groups (prefer composable projectLabels).",
				},
				hidden: { type: "array", items: { type: "string" }, description: "Project keys to hide from the default unloaded list (still searchable)." },
				labels: { type: "object", additionalProperties: { type: "string" }, description: "Optional custom short display labels keyed by project key." },
				merges: { type: "object", additionalProperties: { type: "string" }, description: "Optional childKey -> parentKey map to collapse related sub-notes into one project." },
				custom: { type: "array", items: { type: "string" }, description: "Optional virtual/custom project names to preserve." },
				activeProject: { type: ["string", "null"], description: "Optional project key to activate, or null for All projects." },
				replace: { type: "boolean", description: "If true, reset unspecified catalog fields instead of preserving them." },
			},
		},
	},
	{
		name: "obsidian_conversations",
		description: "List active/archived conversations in the current project (or another project / 'all'), search across conversation digests and raw Pi/Agy transcripts, or read paginated turns from a specific conversation.",
		inputSchema: {
			type: "object",
			properties: {
				mode: { type: "string", enum: ["list", "search", "read"], description: '"list" to inspect active & archived conversations, "search" to find relevant past/active chats, or "read" to inspect turns of one conversation.' },
				status: { type: "string", enum: ["active", "archived", "all"], description: 'Filter by status (default "all").' },
				project: { type: "string", description: 'Optional project key or display name, or "all"/"*" for cross-project lookup. Defaults to the current chat\'s project.' },
				query: { type: "string", description: 'Search keywords (required when mode is "search").' },
				includeTranscripts: { type: "boolean", description: "Also scan raw transcripts on disk when searching (default true)." },
				id: { type: "string", description: 'Conversation ref/id returned by list or search (required when mode is "read").' },
				offset: { type: "number", description: "Start turn offset when reading (default 0)." },
				limit: { type: "number", description: "Max conversations (list/search) or turns (read)." },
			},
		},
	},
	{
		name: "obsidian_skills",
		description: "List domain skill packs, create strictly agnostic (functional) or opinionated skills, search the internet (skills.sh / GitHub) for skills, install web skills into packs, assign skills to projects or labels, and manage auto-evolved skill proposals.",
		inputSchema: {
			type: "object",
			properties: {
				mode: {
					type: "string",
					enum: ["list", "create", "search_web", "install_web", "assign", "proposals", "apply_proposal", "dismiss_proposal"],
					description: "Operation to perform.",
				},
				packId: { type: "string", description: "Target domain pack id (e.g. software, game-dev, research, shopping)." },
				packLabel: { type: "string", description: "Optional display label if creating a new domain pack." },
				skillName: { type: "string", description: "Kebab-case skill name (for create / install_web)." },
				description: { type: "string", description: "One-line skill description (for create)." },
				layer: {
					type: "string",
					enum: ["agnostic", "functional", "opinionated"],
					description: 'Strict layer: "agnostic" (or "functional") = purely mechanical/tool workflow; "opinionated" = purely contentful ideas, taste, heuristics, and choices.',
				},
				content: { type: "string", description: "Markdown body for SKILL.md (for create)." },
				query: { type: "string", description: "Search keywords when mode is search_web." },
				url: { type: "string", description: "Direct SKILL.md or GitHub/skills.sh URL (for install_web)." },
				source: { type: "string", description: 'GitHub "owner/repo" returned by search_web (for install_web).' },
				skillId: { type: "string", description: "Skill id inside the source repo (for install_web)." },
				assignToProject: { type: "string", description: "Optional project key to assign the skill to (defaults to current project if omitted on create/install)." },
				assignToLabel: { type: "string", description: "Optional composable label slug to inherit this skill across matching projects." },
				ref: { type: "string", description: 'Existing pack id or "packId/skillName" reference (for assign).' },
				proposalId: { type: "string", description: "Proposal id (for apply_proposal or dismiss_proposal)." },
				limit: { type: "number", description: "Max web search results (default 8)." },
			},
		},
	},
];

const BROWSER_TOOLS: McpToolDef[] = [
	{
		name: "browser_open",
		description: "Open a URL in Obsidian's built-in web viewer.",
		inputSchema: {
			type: "object",
			properties: { url: { type: "string" } },
			required: ["url"],
		},
	},
	{
		name: "browser_read",
		description: "Read text and optional links from the active Obsidian web viewer page.",
		inputSchema: {
			type: "object",
			properties: {
				selector: { type: "string" },
				links: { type: "boolean" },
			},
		},
	},
	{
		name: "browser_click",
		description: "Click an element on the active Obsidian web viewer page by selector or visible text.",
		inputSchema: {
			type: "object",
			properties: {
				selector: { type: "string" },
				text: { type: "string" },
			},
		},
	},
	{
		name: "browser_type",
		description: "Type text into an input element on the active Obsidian web viewer page.",
		inputSchema: {
			type: "object",
			properties: {
				selector: { type: "string" },
				text: { type: "string" },
				submit: { type: "boolean" },
			},
			required: ["selector", "text"],
		},
	},
	{
		name: "browser_screenshot",
		description: "Capture a screenshot of the active Obsidian web viewer page.",
		inputSchema: { type: "object", properties: {} },
	},
];

// Minimal stdio-to-HTTP JSON-RPC bridge executed via Electron's Node mode.
const STDIO_SHIM = `
const http = require("http");
const readline = require("readline");
const port = Number(process.argv[1]);
const token = process.argv[2];
const path = process.argv[3] || "/mcp";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = http.request({
    hostname: "127.0.0.1",
    port,
    path,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + token,
      "Content-Length": Buffer.byteLength(line),
    },
  }, (res) => {
    let body = "";
    res.setEncoding("utf8");
    res.on("data", (c) => (body += c));
    res.on("end", () => {
      if (body.trim()) process.stdout.write(body.trim() + "\\n");
    });
  });
  req.on("error", () => {});
  req.write(line);
  req.end();
});
`;

export class ObsidianMcpBridge {
	private server: Server | null = null;
	private port = 0;
	private readonly token = randomBytes(24).toString("hex");

	constructor(
		private obsidian: ObsidianControl,
		private browser: BrowserControl,
		private options: () => { obsidianControl: boolean; browserControl: boolean },
		private resolveCaller?: (params: URLSearchParams) => ObsidianCallerContext | undefined,
	) {}

	async ensureStarted(): Promise<number> {
		if (this.server && this.port > 0) return this.port;
		const server = createServer((req, res) => void this.handleHttp(req, res));
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(0, "127.0.0.1", () => {
				const addr = server.address();
				if (addr && typeof addr === "object") this.port = addr.port;
				resolve();
			});
		});
		this.server = server;
		return this.port;
	}

	async stdioConfig(overrides?: {
		obsidianControl?: boolean;
		browserControl?: boolean;
		tabId?: string;
		callerProject?: string | null;
		callerSessionFile?: string | null;
	}): Promise<AcpMcpServerStdio | null> {
		const base = this.options();
		const obsidianControl = overrides?.obsidianControl ?? base.obsidianControl;
		const browserControl = overrides?.browserControl ?? base.browserControl;
		if (!obsidianControl && !browserControl) return null;
		const port = await this.ensureStarted();
		const params = new URLSearchParams({
			obsidian: obsidianControl ? "1" : "0",
			browser: browserControl ? "1" : "0",
		});
		if (overrides?.tabId) params.set("tab", overrides.tabId);
		if (!overrides?.tabId && overrides?.callerProject) params.set("project", overrides.callerProject);
		if (!overrides?.tabId && overrides?.callerSessionFile) params.set("session", overrides.callerSessionFile);
		const path = `/mcp?${params.toString()}`;
		return {
			name: "obsidian",
			command: process.execPath,
			args: ["-e", STDIO_SHIM, String(port), this.token, path],
			env: [{ name: "ELECTRON_RUN_AS_NODE", value: "1" }],
		};
	}

	stop(): void {
		this.server?.close();
		this.server = null;
		this.port = 0;
	}

	private effectiveOptions(url: URL): { obsidianControl: boolean; browserControl: boolean } {
		const base = this.options();
		const obs = url.searchParams.get("obsidian");
		const bro = url.searchParams.get("browser");
		return {
			obsidianControl: obs === null ? base.obsidianControl : obs === "1",
			browserControl: bro === null ? base.browserControl : bro === "1",
		};
	}

	private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		if (req.method !== "POST" || url.pathname !== "/mcp" || req.headers.authorization !== `Bearer ${this.token}`) {
			res.writeHead(403).end();
			return;
		}
		const opts = this.effectiveOptions(url);
		let raw = "";
		for await (const chunk of req) raw += chunk;
		let msg: { id?: unknown; method?: string; params?: Record<string, unknown> };
		try {
			msg = JSON.parse(raw);
		} catch {
			res.writeHead(400).end();
			return;
		}

		// Notifications have no id and expect no JSON-RPC response body.
		if (msg.id === undefined) {
			res.writeHead(204).end();
			return;
		}

		const reply = (result: unknown) => {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
		};
		const fail = (code: number, message: string) => {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code, message } }));
		};

		try {
			if (msg.method === "initialize") {
				return reply({
					protocolVersion: "2024-11-05",
					capabilities: { tools: {} },
					serverInfo: { name: "agent-workbench-obsidian", version: "1.0.0" },
				});
			}
			if (msg.method === "tools/list") {
				const tools = [
					...(opts.obsidianControl ? OBSIDIAN_TOOLS : []),
					...(opts.browserControl ? BROWSER_TOOLS : []),
				];
				return reply({ tools });
			}
			if (msg.method === "tools/call") {
				const name = String(msg.params?.name ?? "");
				const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
				const caller = this.resolveCaller?.(url.searchParams);
				const result = await this.callTool(name, args, opts, caller);
				return reply(result);
			}
			return fail(-32601, `Method not found: ${msg.method ?? ""}`);
		} catch (err) {
			return fail(-32603, (err as Error).message || String(err));
		}
	}

	private async callTool(
		name: string,
		args: Record<string, unknown>,
		opts: { obsidianControl: boolean; browserControl: boolean },
		caller?: ObsidianCallerContext,
	): Promise<{ content: unknown[]; isError?: boolean }> {
		if (name.startsWith("obsidian_")) {
			if (!opts.obsidianControl) return { content: [{ type: "text", text: "Obsidian tools are disabled in settings." }], isError: true };
			const action = name.slice("obsidian_".length);
			const normalized = action === "commands" && args.query === undefined && typeof args.prefix === "string"
				? { ...args, query: args.prefix }
				: args;
			const raw = await this.obsidian.handle(JSON.stringify({ ...normalized, action }), caller);
			const parsed = JSON.parse(raw) as { error?: string };
			return { content: [{ type: "text", text: capMcpText(name, raw) }], isError: Boolean(parsed.error) };
		}
		if (name.startsWith("browser_")) {
			if (!opts.browserControl) return { content: [{ type: "text", text: "Browser tools are disabled in settings." }], isError: true };
			const action = name.slice("browser_".length);
			const raw = await this.browser.handle(JSON.stringify({ ...args, action }));
			const parsed = JSON.parse(raw) as { error?: string; data?: string; image?: string; mimeType?: string; title?: string; url?: string };
			const imgData = parsed.data ?? parsed.image;
			if (imgData && parsed.mimeType) {
				const caption = [parsed.title || "(untitled)", parsed.url ?? ""].filter(Boolean).join("\n");
				return {
					content: [
						...(caption ? [{ type: "text", text: caption }] : []),
						{ type: "image", data: imgData, mimeType: parsed.mimeType },
					],
				};
			}
			return { content: [{ type: "text", text: capMcpText(name, raw) }], isError: Boolean(parsed.error) };
		}
		return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
	}
}
