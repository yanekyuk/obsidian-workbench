import { promises as fs } from "fs";
import { join } from "path";
import type { PackCatalog, SkillLayer } from "./modes";
import { normalizeLabelSlug } from "./projectScope";

export const SKILL_EVOLUTION_FILE = ".agent-workbench/skill-evolution.json";
const MAX_PROPOSALS = 60;
const SKILLS_SH_SEARCH_URL = "https://skills.sh/api/search";
const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_RAW_BASE = "https://raw.githubusercontent.com";

export type SkillEvolutionMode = "auto" | "propose" | "off";
export type SkillEvolutionAction = "create" | "search-web" | "assign-existing";
export type SkillProposalStatus = "pending" | "applied" | "dismissed";

export interface SkillSuggestion {
	action: SkillEvolutionAction;
	skillName: string;
	packId: string;
	layer: SkillLayer;
	rationale: string;
	targetScope: "label" | "project";
	targetLabel?: string;
	searchQuery?: string;
	description?: string;
	draftContent?: string;
}

export interface SkillProposal extends SkillSuggestion {
	id: string;
	project: string;
	labels: string[];
	status: SkillProposalStatus;
	createdAt: number;
	updatedAt: number;
	appliedPath?: string;
	sourceUrl?: string;
}

export interface SkillEvolutionStore {
	version: 1;
	updatedAt: number;
	proposals: SkillProposal[];
}

export interface InternetSkillCandidate {
	id: string;
	name: string;
	source: string;
	skillId: string;
	description?: string;
	installs?: number;
	url: string;
	rawUrl?: string;
	suggestedLayer: SkillLayer;
}

export interface FetchLikeResponse {
	ok: boolean;
	status: number;
	json(): Promise<unknown>;
	text(): Promise<string>;
}

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<FetchLikeResponse>;

export function normalizeSkillSlug(raw: string): string {
	return raw
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9\-_\s]+/g, "-")
		.replace(/[\s_]+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "")
		.slice(0, 64);
}

export function normalizeEvolutionLayer(raw: unknown): SkillLayer | undefined {
	if (typeof raw !== "string") return undefined;
	const v = raw.trim().toLowerCase();
	if (v === "opinionated") return "opinionated";
	if (v === "functional" || v === "agnostic" || v === "non-opinionated" || v === "non_opinionated") return "functional";
	return undefined;
}

/**
 * Classifies a skill's strict layer (`functional` = agnostic/purely mechanical vs `opinionated` = contentful taste/ideas/choices).
 * Respects explicit `layer:` frontmatter first, then inspects content signals.
 */
export function classifySkillLayerHeuristic(markdown: string, name = ""): SkillLayer {
	const fmMatch = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (fmMatch) {
		const layerLine = fmMatch[1].match(/^layer:\s*(.+)$/m);
		const explicit = layerLine ? normalizeEvolutionLayer(layerLine[1].replace(/^["']|["']$/g, "")) : undefined;
		if (explicit) return explicit;
	}
	const sample = `${name}\n${markdown.slice(0, 1800)}`.toLowerCase();
	const opinionatedSignals = [
		/\b(taste|aesthetic|voice|humanizer|stance|philosophy|normative|ethics|worldbuilding|persona|editorial|critique|rubric|value judgment|anti-slop)\b/i,
		/\b(prefer\b.*\bover\b|opinionated|house style|design taste|buying philosophy)\b/i,
	];
	const functionalSignals = [
		/\b(cli|api|sdk|script|schema|compiler|profiler|benchmark|parser|linter|validator|pytest|cargo|npm|ffmpeg|godot|blender|sql|regex|json|yaml)\b/i,
		/\b(command|endpoint|flag|workflow|checklist|pipeline|oracle|bisect|headless)\b/i,
	];
	let opinScore = 0;
	let funcScore = 0;
	for (const re of opinionatedSignals) if (re.test(sample)) opinScore++;
	for (const re of functionalSignals) if (re.test(sample)) funcScore++;
	return opinScore > funcScore ? "opinionated" : "functional";
}

function escapeYamlString(value: string): string {
	return JSON.stringify(value.replace(/\s+/g, " ").trim());
}

/** Ensures a SKILL.md starts with clean YAML frontmatter declaring `name`, `description`, `layer`, and optional `source_url`. */
export function ensureSkillFrontmatter(
	markdown: string,
	opts: { name: string; description?: string; layer: SkillLayer; sourceUrl?: string },
): string {
	const slug = normalizeSkillSlug(opts.name) || "custom-skill";
	const cleanBody = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, "").trim();
	const existingFm = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
	const existingDescMatch = existingFm.match(/^description:\s*(.+)$/m);
	const rawDesc =
		opts.description?.trim() ||
		(existingDescMatch ? existingDescMatch[1].trim().replace(/^["']|["']$/g, "") : "") ||
		(opts.layer === "opinionated"
			? `Opinionated guidance and choices for ${slug}.`
			: `Agnostic functional workflow for ${slug}.`);

	const fmLines = [
		"---",
		`name: ${slug}`,
		`description: ${escapeYamlString(rawDesc)}`,
		`layer: ${opts.layer}`,
	];
	if (opts.sourceUrl?.trim()) {
		fmLines.push(`source_url: ${escapeYamlString(opts.sourceUrl.trim())}`);
	}
	fmLines.push("---", "");

	const body =
		cleanBody ||
		`# ${slug}\n\n${rawDesc}\n`;

	return `${fmLines.join("\n")}${body}\n`;
}

function humanizePackId(id: string): string {
	return id
		.split(/[-_]+/)
		.filter(Boolean)
		.map((p) => p.charAt(0).toUpperCase() + p.slice(1))
		.join(" ");
}

/**
 * Creates or updates a skill under `.agents/packs/<packId>/skills/<skillSlug>/SKILL.md`,
 * updates `pack.json` with strict functional/opinionated registration, and optionally wires
 * `.agents/modes.json` (`packOrder` and `labelSkills`).
 */
export async function createOrUpdatePackSkill(
	vaultPath: string,
	opts: {
		packId: string;
		packLabel?: string;
		packDescription?: string;
		skillName: string;
		description?: string;
		layer: SkillLayer;
		content: string;
		sourceUrl?: string;
		assignToLabel?: string;
	},
): Promise<{
	packId: string;
	skillName: string;
	layer: SkillLayer;
	skillPath: string;
	relSkillPath: string;
}> {
	const packId = normalizeSkillSlug(opts.packId) || "general";
	const skillName = normalizeSkillSlug(opts.skillName);
	if (!skillName) throw new Error("Skill name must contain at least one letter or digit.");

	const packDir = join(vaultPath, ".agents", "packs", packId);
	const skillDir = join(packDir, "skills", skillName);
	await fs.mkdir(skillDir, { recursive: true });

	const relSkillPath = `.agents/packs/${packId}/skills/${skillName}/SKILL.md`;
	const skillPath = join(skillDir, "SKILL.md");
	const formatted = ensureSkillFrontmatter(opts.content, {
		name: skillName,
		description: opts.description,
		layer: opts.layer,
		sourceUrl: opts.sourceUrl,
	});
	await fs.writeFile(skillPath, formatted, "utf8");

	// Update or create pack.json
	const packJsonPath = join(packDir, "pack.json");
	let packJson: Record<string, unknown> = {};
	try {
		const raw = await fs.readFile(packJsonPath, "utf8");
		const parsed: unknown = JSON.parse(raw);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			packJson = parsed as Record<string, unknown>;
		}
	} catch {
		// new pack
	}

	const toList = (val: unknown): string[] =>
		Array.isArray(val) ? [...new Set(val.filter((v): v is string => typeof v === "string" && Boolean(v.trim())).map((v) => v.trim()))] : [];

	const funcSkills = toList(packJson.functionalSkills).filter((s) => s !== skillName);
	const opinSkills = toList(packJson.opinionatedSkills).filter((s) => s !== skillName);
	if (opts.layer === "functional") funcSkills.push(skillName);
	else opinSkills.push(skillName);

	const hasFunc = funcSkills.length > 0;
	const hasOpin = opinSkills.length > 0;
	const nextKind = hasFunc && hasOpin ? "domain" : hasOpin ? "opinionated" : "functional";

	const nextPackJson: Record<string, unknown> = {
		...packJson,
		label: typeof packJson.label === "string" && packJson.label.trim() ? packJson.label : opts.packLabel?.trim() || humanizePackId(packId),
		description:
			typeof packJson.description === "string" && packJson.description.trim()
				? packJson.description
				: opts.packDescription?.trim() || `Domain skills for ${humanizePackId(packId)}.`,
		kind: nextKind,
		functionalSkills: funcSkills,
		opinionatedSkills: opinSkills,
	};
	await fs.writeFile(packJsonPath, `${JSON.stringify(nextPackJson, null, 2)}\n`, "utf8");

	// Optionally register new pack in `.agents/modes.json` (`packOrder` and `labelSkills`)
	const modesPath = join(vaultPath, ".agents", "modes.json");
	try {
		const raw = await fs.readFile(modesPath, "utf8");
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			let changed = false;
			if (Array.isArray(parsed.packOrder)) {
				const order = parsed.packOrder.filter((v): v is string => typeof v === "string");
				if (!order.includes(packId)) {
					const archIdx = order.indexOf("archive");
					if (archIdx !== -1) order.splice(archIdx, 0, packId);
					else order.push(packId);
					parsed.packOrder = order;
					changed = true;
				}
			}
			const labelSlug = opts.assignToLabel ? normalizeLabelSlug(opts.assignToLabel) : "";
			if (labelSlug) {
				const labelSkills =
					parsed.labelSkills && typeof parsed.labelSkills === "object" && !Array.isArray(parsed.labelSkills)
						? (parsed.labelSkills as Record<string, { functional?: string[]; opinionated?: string[]; defaultMode?: string }>)
						: {};
				const entry = labelSkills[labelSlug] ?? { functional: [], opinionated: [] };
				const ref = `${packId}/${skillName}`;
				const listKey = opts.layer === "opinionated" ? "opinionated" : "functional";
				const current = Array.isArray(entry[listKey]) ? [...entry[listKey]!] : [];
				if (!current.includes(packId) && !current.includes(ref) && !current.includes(skillName)) {
					current.push(ref);
					labelSkills[labelSlug] = {
						functional: entry.functional ?? [],
						opinionated: entry.opinionated ?? [],
						...(entry.defaultMode ? { defaultMode: entry.defaultMode } : {}),
						[listKey]: current,
					};
					parsed.labelSkills = labelSkills;
					changed = true;
				}
			}
			if (changed) {
				await fs.writeFile(modesPath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
			}
		}
	} catch {
		// modes.json is optional; ignore if absent
	}

	return { packId, skillName, layer: opts.layer, skillPath, relSkillPath };
}

function defaultFetch(): FetchLike {
	return (url, init) => fetch(url, init) as unknown as Promise<FetchLikeResponse>;
}

/**
 * Searches public open-source agent skill directories (`skills.sh` primary, GitHub repos fallback).
 */
export async function searchInternetSkills(
	query: string,
	opts?: { limit?: number; fetcher?: FetchLike; timeoutMs?: number },
): Promise<InternetSkillCandidate[]> {
	const trimmed = query.trim();
	if (!trimmed) return [];
	const limit = Math.min(Math.max(1, Math.round(opts?.limit ?? 8)), 20);
	const fetcher = opts?.fetcher ?? defaultFetch();
	const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
	const timer = controller ? setTimeout(() => controller.abort(), opts?.timeoutMs ?? 8000) : null;

	try {
		const url = `${SKILLS_SH_SEARCH_URL}?q=${encodeURIComponent(trimmed)}&limit=${limit}`;
		const res = await fetcher(url, {
			headers: { Accept: "application/json", "User-Agent": "obsidian-workbench" },
			signal: controller?.signal,
		});
		if (res.ok) {
			const data = (await res.json()) as {
				skills?: Array<{ id?: string; source?: string; skillId?: string; name?: string; installs?: number; description?: string }>;
			};
			if (Array.isArray(data.skills) && data.skills.length > 0) {
				return data.skills
					.filter((item) => Boolean(item.source && (item.skillId || item.name)))
					.slice(0, limit)
					.map((item) => {
						const source = String(item.source);
						const skillId = String(item.skillId || item.name);
						const name = String(item.name || skillId);
						return {
							id: String(item.id || `${source}/${skillId}`),
							name,
							source,
							skillId,
							...(typeof item.description === "string" && item.description.trim() ? { description: item.description.trim() } : {}),
							...(typeof item.installs === "number" ? { installs: item.installs } : {}),
							url: `https://skills.sh/${source}/${skillId}`,
							suggestedLayer: classifySkillLayerHeuristic(item.description ?? "", name),
						};
					});
			}
		}
	} catch {
		// Fall through to GitHub repo search
	} finally {
		if (timer) clearTimeout(timer);
	}

	// Fallback: GitHub repository search for SKILL.md collections
	const ghController = typeof AbortController !== "undefined" ? new AbortController() : null;
	const ghTimer = ghController ? setTimeout(() => ghController.abort(), opts?.timeoutMs ?? 8000) : null;
	try {
		const ghUrl = `${GITHUB_API_BASE}/search/repositories?q=${encodeURIComponent(`${trimmed} SKILL.md`)}&sort=stars&per_page=${limit}`;
		const res = await fetcher(ghUrl, {
			headers: { Accept: "application/vnd.github+json", "User-Agent": "obsidian-workbench" },
			signal: ghController?.signal,
		});
		if (!res.ok) return [];
		const data = (await res.json()) as {
			items?: Array<{ full_name?: string; name?: string; description?: string; html_url?: string; stargazers_count?: number }>;
		};
		return (data.items ?? [])
			.filter((r) => Boolean(r.full_name))
			.slice(0, limit)
			.map((r) => {
				const source = String(r.full_name);
				const skillId = normalizeSkillSlug(r.name || source.split("/").pop() || "skill") || "skill";
				return {
					id: source,
					name: String(r.name || skillId),
					source,
					skillId,
					...(r.description ? { description: r.description } : {}),
					...(typeof r.stargazers_count === "number" ? { installs: r.stargazers_count } : {}),
					url: r.html_url || `https://github.com/${source}`,
					suggestedLayer: classifySkillLayerHeuristic(r.description ?? "", r.name ?? ""),
				};
			});
	} catch {
		return [];
	} finally {
		if (ghTimer) clearTimeout(ghTimer);
	}
}

/** Converts a GitHub blob URL into a raw.githubusercontent.com URL. */
export function normalizeRawSkillUrl(url: string): string {
	const trimmed = url.trim();
	const blobMatch = trimmed.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i);
	if (blobMatch) {
		return `${GITHUB_RAW_BASE}/${blobMatch[1]}/${blobMatch[2]}/${blobMatch[3]}/${blobMatch[4]}`;
	}
	return trimmed;
}

/**
 * Resolves the exact raw GitHub URL of `<skillId>/SKILL.md` inside an `owner/repo` repository.
 */
export async function resolveGithubSkillRawUrl(
	source: string,
	skillId: string,
	opts?: { fetcher?: FetchLike; timeoutMs?: number },
): Promise<{ rawUrl: string; htmlUrl: string } | null> {
	const cleanSource = source.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\/+$/, "");
	const [owner, repo] = cleanSource.split("/");
	if (!owner || !repo) return null;
	const fetcher = opts?.fetcher ?? defaultFetch();
	const targetSuffix = `/${skillId.toLowerCase()}/skill.md`;
	const exactRoot = `${skillId.toLowerCase()}/skill.md`;

	// 1. Try GitHub recursive tree API on HEAD (works for nested layouts like skills/godot/godot-gdscript/SKILL.md)
	try {
		const treeRes = await fetcher(`${GITHUB_API_BASE}/repos/${owner}/${repo}/git/trees/HEAD?recursive=1`, {
			headers: { Accept: "application/vnd.github+json", "User-Agent": "obsidian-workbench" },
		});
		if (treeRes.ok) {
			const data = (await treeRes.json()) as { tree?: Array<{ path?: string; type?: string }> };
			const paths = (data.tree ?? [])
				.filter((e) => e.type === "blob" && typeof e.path === "string" && e.path.toLowerCase().endsWith("skill.md"))
				.map((e) => e.path!);
			const exact =
				paths.find((p) => p.toLowerCase().endsWith(targetSuffix) || p.toLowerCase() === exactRoot) ??
				paths.find((p) => p.toLowerCase().includes(skillId.toLowerCase())) ??
				(paths.length === 1 ? paths[0] : undefined);
			if (exact) {
				return {
					rawUrl: `${GITHUB_RAW_BASE}/${owner}/${repo}/HEAD/${exact}`,
					htmlUrl: `https://github.com/${owner}/${repo}/blob/HEAD/${exact}`,
				};
			}
		}
	} catch {
		// Fall through to direct common raw paths
	}

	// 2. Probe common direct raw paths on main/master
	for (const branch of ["main", "master"]) {
		for (const rel of [`skills/${skillId}/SKILL.md`, `.agents/skills/${skillId}/SKILL.md`, `${skillId}/SKILL.md`, "SKILL.md"]) {
			const rawUrl = `${GITHUB_RAW_BASE}/${owner}/${repo}/${branch}/${rel}`;
			try {
				const res = await fetcher(rawUrl, { headers: { "User-Agent": "obsidian-workbench" } });
				if (res.ok) {
					const text = await res.text();
					if (text.trim() && !/^<!doctype html/i.test(text.trim())) {
						return {
							rawUrl,
							htmlUrl: `https://github.com/${owner}/${repo}/blob/${branch}/${rel}`,
						};
					}
				}
			} catch {
				// continue probing
			}
		}
	}
	return null;
}

/**
 * Fetches an external SKILL.md (by direct URL or `source` + `skillId`), stamps its strict
 * `functional` (agnostic) or `opinionated` layer, and installs it into `.agents/packs/<packId>/`.
 */
export async function installInternetSkill(
	vaultPath: string,
	opts: {
		url?: string;
		source?: string;
		skillId?: string;
		packId: string;
		skillName?: string;
		layer?: SkillLayer;
		assignToLabel?: string;
		fetcher?: FetchLike;
	},
): Promise<{
	packId: string;
	skillName: string;
	layer: SkillLayer;
	skillPath: string;
	relSkillPath: string;
	sourceUrl: string;
}> {
	const fetcher = opts.fetcher ?? defaultFetch();
	let rawUrl = opts.url ? normalizeRawSkillUrl(opts.url) : "";
	let sourceUrl = opts.url?.trim() || "";

	if ((!rawUrl || rawUrl.startsWith("https://skills.sh/")) && opts.source && opts.skillId) {
		const resolved = await resolveGithubSkillRawUrl(opts.source, opts.skillId, { fetcher });
		if (!resolved) {
			throw new Error(`Could not locate SKILL.md for ${opts.source}/${opts.skillId}.`);
		}
		rawUrl = resolved.rawUrl;
		sourceUrl = sourceUrl || resolved.htmlUrl;
	} else if (rawUrl.startsWith("https://skills.sh/")) {
		const m = rawUrl.match(/^https?:\/\/skills\.sh\/([^/]+\/[^/]+)\/([^/?#]+)/i);
		if (m) {
			const resolved = await resolveGithubSkillRawUrl(m[1], m[2], { fetcher });
			if (resolved) {
				rawUrl = resolved.rawUrl;
				sourceUrl = resolved.htmlUrl;
			}
		}
	}

	if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
		throw new Error("Provide a valid http(s) SKILL.md URL or source + skillId.");
	}

	const res = await fetcher(rawUrl, { headers: { "User-Agent": "obsidian-workbench" } });
	if (!res.ok) throw new Error(`Failed to fetch skill (${res.status}) from ${rawUrl}`);
	const content = await res.text();
	if (!content.trim() || /^<!doctype html|<html\b/i.test(content.trim())) {
		throw new Error(`URL did not return a Markdown SKILL.md file: ${rawUrl}`);
	}

	const fmNameMatch = content.match(/^---\r?\n[\s\S]*?^name:\s*(.+)$/m);
	const derivedName =
		opts.skillName?.trim() ||
		opts.skillId?.trim() ||
		(fmNameMatch ? fmNameMatch[1].trim().replace(/^["']|["']$/g, "") : "") ||
		"web-skill";
	const skillName = normalizeSkillSlug(derivedName) || "web-skill";
	const layer: SkillLayer = opts.layer ?? classifySkillLayerHeuristic(content, skillName);

	const created = await createOrUpdatePackSkill(vaultPath, {
		packId: opts.packId,
		skillName,
		layer,
		content,
		sourceUrl: sourceUrl || rawUrl,
		assignToLabel: opts.assignToLabel,
	});

	return {
		...created,
		sourceUrl: sourceUrl || rawUrl,
	};
}

/** Formats a compact summary of active skills & vault packs for the background memory+skill maintainer. */
export function buildSkillEvolutionPromptContext(opts: {
	catalog: PackCatalog;
	projectLabels: string[];
	activeFunctionalSkills: string[];
	activeOpinionatedSkills: string[];
	allowWebSearch: boolean;
}): string {
	const packSummary = opts.catalog.packs
		.filter((p) => !p.archived && !p.baseline)
		.map((p) => {
			const f = p.skills.filter((s) => s.layer === "functional").map((s) => s.name);
			const o = p.skills.filter((s) => s.layer === "opinionated").map((s) => s.name);
			return `  - ${p.id} (agnostic: [${f.join(", ")}]; opinionated: [${o.join(", ")}])`;
		})
		.join("\n");
	return [
		"Project skill context (for optional skillSuggestions):",
		`- Project labels: [${opts.projectLabels.join(", ")}]`,
		`- Active agnostic (functional) skills: [${opts.activeFunctionalSkills.join(", ")}]`,
		`- Active opinionated skills: [${opts.activeOpinionatedSkills.join(", ")}]`,
		`- Internet skill search allowed: ${opts.allowWebSearch ? "yes" : "no"}`,
		"- Available vault domain packs:",
		packSummary || "  - (none)",
	].join("\n");
}

// ---------------------------------------------------------------- Proposal Store (.agent-workbench/skill-evolution.json)

export function createEmptySkillEvolutionStore(): SkillEvolutionStore {
	return { version: 1, updatedAt: 0, proposals: [] };
}

export async function readSkillEvolutionStore(vaultPath: string): Promise<SkillEvolutionStore> {
	if (!vaultPath) return createEmptySkillEvolutionStore();
	try {
		const raw = await fs.readFile(join(vaultPath, SKILL_EVOLUTION_FILE), "utf8");
		const parsed = JSON.parse(raw) as Partial<SkillEvolutionStore>;
		if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.proposals)) {
			return createEmptySkillEvolutionStore();
		}
		return {
			version: 1,
			updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
			proposals: parsed.proposals.filter((p): p is SkillProposal => Boolean(p && typeof p.id === "string" && typeof p.skillName === "string")),
		};
	} catch {
		return createEmptySkillEvolutionStore();
	}
}

export async function writeSkillEvolutionStore(vaultPath: string, store: SkillEvolutionStore): Promise<void> {
	if (!vaultPath) return;
	const fullPath = join(vaultPath, SKILL_EVOLUTION_FILE);
	await fs.mkdir(join(vaultPath, ".agent-workbench"), { recursive: true });
	const trimmed: SkillEvolutionStore = {
		version: 1,
		updatedAt: store.updatedAt || Date.now(),
		proposals: store.proposals.slice(0, MAX_PROPOSALS),
	};
	await fs.writeFile(fullPath, `${JSON.stringify(trimmed, null, 2)}\n`, "utf8");
}

export function proposalDedupeKey(project: string, s: Pick<SkillSuggestion, "action" | "skillName" | "packId" | "layer">): string {
	return `${project.toLowerCase()}::${s.action}::${normalizeSkillSlug(s.packId)}::${normalizeSkillSlug(s.skillName)}::${s.layer}`;
}

export function upsertSkillProposals(
	store: SkillEvolutionStore,
	opts: { project: string; labels: string[]; suggestions: SkillSuggestion[]; now?: number },
): { store: SkillEvolutionStore; added: SkillProposal[] } {
	const now = opts.now ?? Date.now();
	const next = [...store.proposals];
	const added: SkillProposal[] = [];

	for (const raw of opts.suggestions) {
		const skillName = normalizeSkillSlug(raw.skillName);
		const packId = normalizeSkillSlug(raw.packId) || "general";
		if (!skillName) continue;
		const key = proposalDedupeKey(opts.project, { ...raw, skillName, packId });
		const existing = next.find((p) => proposalDedupeKey(p.project, p) === key);
		if (existing) {
			// Skip already dismissed or applied identical suggestions
			if (existing.status === "dismissed" || existing.status === "applied") continue;
			existing.rationale = raw.rationale || existing.rationale;
			if (raw.draftContent) existing.draftContent = raw.draftContent;
			if (raw.searchQuery) existing.searchQuery = raw.searchQuery;
			existing.updatedAt = now;
			continue;
		}
		const proposal: SkillProposal = {
			...raw,
			skillName,
			packId,
			id: `skill-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
			project: opts.project,
			labels: [...opts.labels],
			status: "pending",
			createdAt: now,
			updatedAt: now,
		};
		next.unshift(proposal);
		added.push(proposal);
	}

	return {
		store: { version: 1, updatedAt: now, proposals: next.slice(0, MAX_PROPOSALS) },
		added,
	};
}
