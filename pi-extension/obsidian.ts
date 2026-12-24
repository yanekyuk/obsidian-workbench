// Tools that give pi what only the running Obsidian app knows: ranked search kept current by the
// app, the link graph and metadata cache, safe property edits, the command palette. Part of the
// Pi Workbench plugin, which loads this file with `pi -e` when "Let pi use Obsidian" is switched on.
//
// Like browser.ts, each call crosses from the pi process to Obsidian on the one channel an
// extension and an RPC host already share: a dialog request with the title below, which the
// plugin answers with JSON instead of showing. Nothing listens on the network.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const CHANNEL = "pi-workbench:obsidian";

interface SearchHit {
	path: string;
	headings: string[];
	startLine: number;
	endLine: number;
	snippet: string;
}

interface Reply {
	error?: string;
	hits?: SearchHit[];
	related?: { path: string; linkedHits: number }[];
	path?: string;
	frontmatter?: Record<string, unknown>;
	aliases?: string[];
	tags?: string[];
	headings?: { level: number; heading: string }[];
	links?: string[];
	unresolved?: string[];
	backlinks?: { path: string; count: number }[];
	counts?: { tag: string; count: number }[];
	notes?: string[];
	commands?: { id: string; name: string }[];
	total?: number;
	ran?: string;
	opened?: string;
	note?: string;
	ok?: boolean;
	activeProject?: string | null;
	projects?: Array<{ key: string; label: string; loaded: boolean; hidden: boolean; group: string | null; folder: string | null; status: string | null; count: number }>;
	catalog?: Record<string, unknown>;
	loadedCount?: number;
	groupCount?: number;
	hiddenCount?: number;
	mergeCount?: number;
}

async function ask(ctx: ExtensionContext, request: Record<string, unknown>): Promise<Reply> {
	if (!ctx.hasUI) throw new Error("The obsidian_* tools only work inside Obsidian's Pi Workbench panel.");
	const answer = await ctx.ui.input(CHANNEL, JSON.stringify(request));
	if (answer === undefined) throw new Error("Obsidian did not answer. Is the Pi Workbench panel still open?");
	const reply = JSON.parse(answer) as Reply;
	if (reply.error) throw new Error(reply.error);
	return reply;
}

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: {} });
const list = (title: string, items: string[]) => (items.length ? `${title}:\n${items.map((item) => `- ${item}`).join("\n")}` : `${title}: none`);
const pathParam = (what: string) => Type.Optional(Type.String({ description: `Vault path of the ${what}, such as "Folder/Note.md"; a note name works too. Default: the note the user has open.` }));

function describeHits(query: string, hits: SearchHit[], related: { path: string; linkedHits: number }[]): string {
	if (!hits.length) return `No notes match "${query}". Try other words, fewer words, or grep for an exact phrase.`;
	const rows = hits.map((hit, i) => {
		const where = [hit.path, ...hit.headings].join(" › ");
		return `${i + 1}. ${where} (lines ${hit.startLine}–${hit.endLine})\n   ${hit.snippet}`;
	});
	const suggestions = related.length ? `\n\nLinked with several of these results: ${related.map((r) => `${r.path} (${r.linkedHits})`).join(", ")}` : "";
	return rows.join("\n") + suggestions;
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "obsidian_search",
		label: "Search notes",
		description:
			"Search the vault's notes by words and get the best-matching sections, ranked: the note, the headings the section sits under, its line range and a snippet. Matches in note names, aliases, tags and headings count most; a word also matches longer words that start with it; case and accents are ignored (uzum finds Üzüm), so there is no need to search again without them. Notes that link to each other among the results rank higher, and notes linked with several results are suggested. Always reflects the notes as they are now.",
		promptSnippet: "Ranked search of the vault's notes, section by section",
		promptGuidelines: [
			"Use obsidian_search to find notes about a topic, then read only the line ranges it returns (read with offset and limit) instead of whole notes.",
			"To find or search notes, call obsidian_search directly: it replaces the search of the obsidian-cli skill, so don't load that skill for searching.",
			"obsidian_search matches words, not meaning: when it finds little, search again with synonyms or related terms. Use grep for exact phrases or patterns.",
		],
		parameters: Type.Object({
			query: Type.String({ description: "Words to look for, such as \"quarterly planning budget\". Order and punctuation don't matter." }),
			folder: Type.Optional(Type.String({ description: "Only search notes in this folder and below it, such as \"Projects\"." })),
			limit: Type.Optional(Type.Number({ description: "How many sections to return, 1 to 20. Default 8." })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const r = await ask(ctx, { action: "search", query: params.query, folder: params.folder, limit: params.limit });
			const hits = r.hits ?? [];
			const related = r.related ?? [];
			return { content: [{ type: "text" as const, text: describeHits(params.query, hits, related) }], details: { hits, related } };
		},
	});

	pi.registerTool({
		name: "obsidian_note_info",
		label: "Note info",
		description: "What Obsidian knows about a note beyond its text: properties (frontmatter), aliases, tags, headings, the notes it links to, links that point nowhere, and the notes that link to it (backlinks). Instant, from Obsidian's metadata cache.",
		promptSnippet: "Backlinks, tags, properties and headings of a note",
		promptGuidelines: [
			"Use obsidian_note_info instead of grep to find what links to a note or which tags and properties it has.",
			"Use obsidian_set_properties to change a note's properties; don't edit the YAML block by hand.",
		],
		parameters: Type.Object({ path: pathParam("note") }),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const r = await ask(ctx, { action: "note_info", path: params.path });
			const properties = r.frontmatter && Object.keys(r.frontmatter).length ? `Properties:\n${JSON.stringify(r.frontmatter, null, 2)}` : "Properties: none";
			return text(
				[
					`Note: ${r.path}`,
					properties,
					list("Aliases", r.aliases ?? []),
					list("Tags", r.tags ?? []),
					list("Headings", (r.headings ?? []).map((h) => `${"#".repeat(h.level)} ${h.heading}`)),
					list("Links to", r.links ?? []),
					list("Unresolved links", r.unresolved ?? []),
					list("Linked from", (r.backlinks ?? []).map((b) => (b.count > 1 ? `${b.path} (${b.count})` : b.path))),
				].join("\n\n"),
			);
		},
	});

	pi.registerTool({
		name: "obsidian_tags",
		label: "Tags",
		description: "The vault's tags with how many notes use each, or the notes that carry one tag. Nested tags count for their parents too (#a/b is also #a).",
		parameters: Type.Object({
			tag: Type.Optional(Type.String({ description: "List the notes with this tag (with or without #). Default: list all tags." })),
			prefix: Type.Optional(Type.String({ description: "Only tags starting with this, when listing all." })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const r = await ask(ctx, { action: "tags", tag: params.tag, prefix: params.prefix });
			if (r.notes) return text(list(`Notes tagged ${params.tag}`, r.notes) + (r.total && r.total > r.notes.length ? `\n… and ${r.total - r.notes.length} more` : ""));
			return text(list("Tags", (r.counts ?? []).map((c) => `${c.tag} (${c.count})`)));
		},
	});

	pi.registerTool({
		name: "obsidian_set_properties",
		label: "Set properties",
		description: "Set or remove properties (frontmatter) of a note through Obsidian, which keeps the YAML well-formed and the rest of the note untouched. Values can be strings, numbers, booleans, lists or dates (as ISO strings).",
		parameters: Type.Object({
			path: pathParam("note"),
			set: Type.Optional(Type.Record(Type.String(), Type.Any(), { description: "Properties to set, by name." })),
			remove: Type.Optional(Type.Array(Type.String(), { description: "Property names to remove." })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const r = await ask(ctx, { action: "set_properties", path: params.path, set: params.set, remove: params.remove });
			return text(`Properties of ${r.path} are now:\n${JSON.stringify(r.frontmatter ?? {}, null, 2)}`);
		},
	});

	pi.registerTool({
		name: "obsidian_open",
		label: "Open in Obsidian",
		description: "Show a note (or any vault file) to the user in Obsidian, optionally at a heading. Use it when the user should look at something, not to read it yourself.",
		parameters: Type.Object({
			path: Type.String({ description: 'Vault path or note name. Add "#Heading" to scroll to a heading.' }),
			newTab: Type.Optional(Type.Boolean({ description: "Open in a new tab instead of the current one. Default false." })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			return text(`Opened ${(await ask(ctx, { action: "open", path: params.path, newTab: params.newTab })).opened}`);
		},
	});

	pi.registerTool({
		name: "obsidian_commands",
		label: "Obsidian commands",
		description: "List Obsidian's commands (the command palette): core ones and those of installed plugins, with their ids for obsidian_run_command. Only the ones the user allows pi to run are listed.",
		parameters: Type.Object({ query: Type.Optional(Type.String({ description: "Words to filter by, matched against the name and id." })) }),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const r = await ask(ctx, { action: "commands", query: params.query });
			const rows = (r.commands ?? []).map((c) => `${c.id} — ${c.name}`);
			return text(list("Commands", rows) + (r.total && r.total > rows.length ? `\n… ${r.total - rows.length} more; narrow with query` : "") + (r.note ? `\n\n${r.note}` : ""));
		},
	});

	pi.registerTool({
		name: "obsidian_run_command",
		label: "Run Obsidian command",
		description: "Run an Obsidian command by id, as if the user picked it from the command palette. It acts on what the user has open. The user decides which commands pi may run, under Pi Workbench settings.",
		parameters: Type.Object({ id: Type.String({ description: "Command id from obsidian_commands, such as editor:toggle-source." }) }),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			return text(`Ran ${(await ask(ctx, { action: "run_command", id: params.id })).ran}.`);
		},
	});

	pi.registerTool({
		name: "obsidian_projects",
		label: "Organize workbench projects",
		description: "List or organize Agent Workbench projects: load/unload projects, assign composable labels and label->skill mappings, hide archives/sub-notes, assign shorter display names, or merge child notes into parent projects.",
		parameters: Type.Object({
			mode: Type.Optional(Type.Union([Type.Literal("list"), Type.Literal("organize")], { description: 'Use "list" to inspect projects or "organize" to update the catalog.' })),
			loaded: Type.Optional(Type.Array(Type.String(), { description: "Project keys to keep loaded and visible in the Navigator." })),
			projectLabels: Type.Optional(
				Type.Record(Type.String(), Type.Array(Type.String()), {
					description: 'Composable lowercase labels per project key, e.g. { "[[Projects/vodka]]": ["gaming", "graphics", "linux"] }.',
				}),
			),
			labelSkills: Type.Optional(
				Type.Record(
					Type.String(),
					Type.Object({
						functional: Type.Optional(Type.Array(Type.String())),
						opinionated: Type.Optional(Type.Array(Type.String())),
						defaultMode: Type.Optional(Type.Union([Type.Literal("functional"), Type.Literal("opinionated")])),
					}),
					{ description: "Label -> default functional/opinionated packs or skills inherited by projects." },
				),
			),
			projectSkills: Type.Optional(
				Type.Record(
					Type.String(),
					Type.Object({
						mode: Type.Optional(Type.Union([Type.Literal("functional"), Type.Literal("opinionated")])),
						addFunctional: Type.Optional(Type.Array(Type.String())),
						removeFunctional: Type.Optional(Type.Array(Type.String())),
						addOpinionated: Type.Optional(Type.Array(Type.String())),
						removeOpinionated: Type.Optional(Type.Array(Type.String())),
					}),
					{ description: "Per-project skill & mode overrides layered on top of composable label defaults." },
				),
			),
			groups: Type.Optional(
				Type.Array(
					Type.Object({
						name: Type.String(),
						projects: Type.Array(Type.String()),
					}),
					{ description: "Legacy named groups (prefer composable projectLabels)." },
				),
			),
			hidden: Type.Optional(Type.Array(Type.String(), { description: "Project keys to hide from the default unloaded list." })),
			labels: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "Optional custom short display labels keyed by project key." })),
			merges: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "Optional childKey -> parentKey map to collapse related sub-notes into one project." })),
			custom: Type.Optional(Type.Array(Type.String(), { description: "Optional custom/virtual project names." })),
			activeProject: Type.Optional(Type.Union([Type.String(), Type.Null()], { description: "Optional active project key to select, or null for All projects." })),
			replace: Type.Optional(Type.Boolean({ description: "If true, reset unspecified catalog fields instead of preserving them." })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const r = await ask(ctx, { action: "projects", ...params });
			if ((params.mode ?? "list") === "organize") {
				return text(
					`Updated workbench project catalog: ${r.loadedCount ?? 0} loaded, ${r.projectLabelCount ?? 0} labeled projects, ${r.labelSkillCount ?? 0} label skill rules, ${r.hiddenCount ?? 0} hidden, ${r.mergeCount ?? 0} merged.`,
				);
			}
			return text(JSON.stringify({ activeProject: r.activeProject, catalog: r.catalog, projects: r.projects }, null, 2));
		},
	});

	pi.registerTool({
		name: "obsidian_conversations",
		label: "Project conversations",
		description:
			"List active and archived conversations in the current project (or another project / 'all'), search across conversation digests and raw Pi/Agy transcripts, or read paginated turns from a specific conversation.",
		promptSnippet: "Inspect sibling active chats and search/read archived project conversations",
		promptGuidelines: [
			"Use obsidian_conversations(mode='list') to check active sibling chats and archived conversations in the current project.",
			"Use obsidian_conversations(mode='search', query=...) to locate prior decisions or discussions, then mode='read' with the returned id to inspect exact turns.",
		],
		parameters: Type.Object({
			mode: Type.Optional(
				Type.Union([Type.Literal("list"), Type.Literal("search"), Type.Literal("read")], {
					description: '"list" to inspect active & archived conversations, "search" to find relevant chats, or "read" to inspect turns of one conversation.',
				}),
			),
			status: Type.Optional(
				Type.Union([Type.Literal("active"), Type.Literal("archived"), Type.Literal("all")], {
					description: 'Filter by status (default "all").',
				}),
			),
			project: Type.Optional(
				Type.String({
					description: 'Optional project key or display name, or "all"/"*" for cross-project lookup. Defaults to the current chat\'s project.',
				}),
			),
			query: Type.Optional(Type.String({ description: 'Search keywords (required when mode is "search").' })),
			includeTranscripts: Type.Optional(Type.Boolean({ description: "Also scan raw transcripts on disk when searching (default true)." })),
			id: Type.Optional(Type.String({ description: 'Conversation ref/id returned by list or search (required when mode is "read").' })),
			offset: Type.Optional(Type.Number({ description: "Start turn offset when reading (default 0)." })),
			limit: Type.Optional(Type.Number({ description: "Max conversations (list/search) or turns (read)." })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const r = await ask(ctx, { action: "conversations", ...params });
			return text(JSON.stringify(r, null, 2));
		},
	});

	pi.registerTool({
		name: "obsidian_skills",
		label: "Manage & discover skills",
		description:
			"List vault skill packs, create new strictly agnostic (functional) or opinionated skills, search the internet (skills.sh / GitHub) for skills, install web skills, assign skills to projects/labels, or manage auto-evolved skill proposals.",
		promptSnippet: "Create, search the internet for, install, and assign agnostic/opinionated project skills",
		parameters: Type.Object({
			mode: Type.Optional(
				Type.Union(
					[
						Type.Literal("list"),
						Type.Literal("create"),
						Type.Literal("search_web"),
						Type.Literal("install_web"),
						Type.Literal("assign"),
						Type.Literal("proposals"),
						Type.Literal("apply_proposal"),
						Type.Literal("dismiss_proposal"),
					],
					{ description: "Operation to perform (default list)." },
				),
			),
			packId: Type.Optional(Type.String({ description: "Target domain pack id (e.g. software, game-dev, research)." })),
			packLabel: Type.Optional(Type.String({ description: "Optional display label if creating a new domain pack." })),
			skillName: Type.Optional(Type.String({ description: "Kebab-case skill name." })),
			description: Type.Optional(Type.String({ description: "One-line skill description (for create)." })),
			layer: Type.Optional(
				Type.Union([Type.Literal("agnostic"), Type.Literal("functional"), Type.Literal("opinionated")], {
					description: 'Strict layer: "agnostic"/"functional" (purely mechanical) or "opinionated" (ideas, taste, choices).',
				}),
			),
			content: Type.Optional(Type.String({ description: "Markdown body for SKILL.md (for create)." })),
			query: Type.Optional(Type.String({ description: "Search keywords (for search_web)." })),
			url: Type.Optional(Type.String({ description: "Direct SKILL.md, GitHub, or skills.sh URL (for install_web)." })),
			source: Type.Optional(Type.String({ description: 'GitHub "owner/repo" (for install_web).' })),
			skillId: Type.Optional(Type.String({ description: "Skill id inside source repo (for install_web)." })),
			assignToProject: Type.Optional(Type.String({ description: "Optional project key to assign the skill to." })),
			assignToLabel: Type.Optional(Type.String({ description: "Optional composable label slug to assign the skill to." })),
			ref: Type.Optional(Type.String({ description: 'Pack id or "packId/skillName" reference (for assign).' })),
			proposalId: Type.Optional(Type.String({ description: "Proposal id (for apply_proposal / dismiss_proposal)." })),
			limit: Type.Optional(Type.Number({ description: "Max web search results." })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const r = await ask(ctx, { action: "skills", ...params });
			return text(JSON.stringify(r, null, 2));
		},
	});
}
