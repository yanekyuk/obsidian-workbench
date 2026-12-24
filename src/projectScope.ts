import { TFile, type App } from "obsidian";
import { basename } from "path";
import { formatWikilink, listConversationBriefs, normalizeSessionRef, type ConversationBrief } from "./conversationBriefs";

export const DEFAULT_PROJECT_FOLDERS = ["Projects", "Works", "Research"];
export const NO_PROJECT_SCOPE = "__none__" as const;
/**
 * Active scope selection for conversations:
 * - `null`: All projects
 * - `NO_PROJECT_SCOPE`: Unassigned conversations only ("No project")
 * - string: Canonical project key
 */
export type ProjectScopeSelection = string | null;

export function isNoProjectScope(scope: string | null | undefined): boolean {
	return scope === NO_PROJECT_SCOPE;
}

export function normalizeProjectScope(
	raw: string | null | undefined,
	catalog?: ProjectCatalogConfig,
): ProjectScopeSelection {
	const trimmed = (raw ?? "").trim();
	if (!trimmed) return null;
	if (trimmed === NO_PROJECT_SCOPE) return NO_PROJECT_SCOPE;
	return canonicalProjectKey(trimmed, catalog);
}

export function activeRealProjectOfScope(
	scope: string | null | undefined,
	catalog?: ProjectCatalogConfig,
): string | null {
	if (!scope || scope === NO_PROJECT_SCOPE) return null;
	return canonicalProjectKey(scope, catalog);
}

export function matchesProjectScope(
	sessionProject: string | null | undefined,
	scope: ProjectScopeSelection,
	catalog?: ProjectCatalogConfig,
): boolean {
	if (scope === null) return true;
	const normProj = sessionProject ? canonicalProjectKey(sessionProject, catalog) : null;
	if (scope === NO_PROJECT_SCOPE) return normProj === null;
	return normProj !== null && sameProject(normProj, scope, catalog);
}

export interface ProjectGroup {
	name: string;
	projects: string[];
}

export type ProjectModePreference = "functional" | "opinionated";

export interface LabelSkillMapping {
	/** Pack IDs or skill names/refs enabled in the functional layer for projects carrying this label. */
	functional: string[];
	/** Pack IDs or skill names/refs enabled in the opinionated layer (including pack rules/stance). */
	opinionated: string[];
	/** Optional default mode when a project carries this label. */
	defaultMode?: ProjectModePreference;
}

export interface ProjectSkillOverride {
	mode?: ProjectModePreference;
	addFunctional?: string[];
	removeFunctional?: string[];
	addOpinionated?: string[];
	removeOpinionated?: string[];
}

export interface ProjectCatalogConfig {
	/** Canonical keys of projects currently loaded in the workbench (pronounced in navigator). */
	loaded: string[];
	/** Virtual/custom projects explicitly created in workbench (persisted even with 0 sessions). */
	custom: string[];
	/** Legacy mutually-exclusive groups (migrated into composable `projectLabels`). */
	groups: ProjectGroup[];
	/** Composable labels per project: canonical project key -> normalized lowercase label slugs (e.g. ["gaming", "graphics", "linux"]). */
	projectLabels: Record<string, string[]>;
	/** Label -> default functional/opinionated skills & packs inherited by projects with that label. */
	labelSkills: Record<string, LabelSkillMapping>;
	/** Per-project skill & mode overrides layered on top of composable label defaults. */
	projectSkills: Record<string, ProjectSkillOverride>;
	/** Canonical keys of projects hidden from the default unloaded list (still searchable). */
	hidden: string[];
	/** Optional custom display labels (canonical key -> short label). */
	labels: Record<string, string>;
	/** Optional child->parent merges (child key -> parent key) so sub-notes collapse into one project. */
	merges: Record<string, string>;
}

export const DEFAULT_PROJECT_CATALOG: ProjectCatalogConfig = {
	loaded: [],
	custom: [],
	groups: [],
	projectLabels: {},
	labelSkills: {},
	projectSkills: {},
	hidden: [],
	labels: {},
	merges: {},
};

export interface ProjectCatalogPatch {
	loaded?: string[];
	custom?: string[];
	groups?: ProjectGroup[];
	projectLabels?: Record<string, string[]>;
	labelSkills?: Record<string, LabelSkillMapping>;
	projectSkills?: Record<string, ProjectSkillOverride>;
	hidden?: string[];
	labels?: Record<string, string>;
	merges?: Record<string, string>;
	/** When true, resets unspecified fields to empty defaults instead of preserving them. */
	replace?: boolean;
}

export interface ProjectOption {
	/** Canonical stored key: wikilink like "[[Projects/Agent Workbench for Obsidian]]" for notes, or plain string for custom projects. */
	key: string;
	/** Short display name for badges & menus (honoring custom catalog labels). */
	label: string;
	/** Vault note path if backed by a markdown note, else null. */
	notePath: string | null;
	/** Top-level folder name if note-backed (e.g. "Projects", "Works", "Research"), else null. */
	folder: string | null;
	/** Optional frontmatter `status` on the project note (e.g. "active", "archived", "done"). */
	status: string | null;
	/** Number of briefs/sessions currently tagged with this project (including merged children). */
	count: number;
	/** Whether this project is currently loaded in the workbench. */
	loaded: boolean;
	/** Whether this project is hidden from the default unloaded list. */
	hidden: boolean;
	/** Composable lowercase labels attached to this project (e.g. ["gaming", "graphics", "linux"]). */
	tags: string[];
	/** First composable label / legacy group name, if any. */
	group: string | null;
	/** Number of child project notes merged into this project via catalog.merges. */
	mergedCount: number;
}

/** Normalize a composable label slug (e.g. "#Graphics & GPU" -> "graphics-gpu"). */
export function normalizeLabelSlug(raw: string | null | undefined): string {
	return (raw ?? "")
		.trim()
		.replace(/^#+/, "")
		.toLowerCase()
		.replace(/[^a-z0-9çğıöşü\-_\s]+/gi, " ")
		.replace(/\s+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "");
}

/** Split a legacy compound group name (e.g. "Gaming, Graphics & Linux") into composable label slugs. */
export function splitLegacyGroupToLabels(groupName: string): string[] {
	const parts = groupName
		.split(/\s*(?:,|&|\+|\/|\band\b)\s*/i)
		.map((part) => normalizeLabelSlug(part))
		.filter(Boolean);
	return [...new Set(parts)];
}

function normalizeSkillRefs(raw: unknown): string[] {
	if (Array.isArray(raw)) {
		return [...new Set(raw.map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean))];
	}
	if (typeof raw === "string") {
		return [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))];
	}
	return [];
}

function normalizeModePref(raw: unknown): ProjectModePreference | undefined {
	if (typeof raw !== "string") return undefined;
	const v = raw.trim().toLowerCase();
	if (v === "opinionated" || v === "on") return "opinionated";
	if (v === "functional" || v === "agnostic" || v === "off" || v === "non-opinionated") return "functional";
	return undefined;
}

export function normalizeLabelList(raw: unknown): string[] {
	const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const item of list) {
		if (typeof item !== "string") continue;
		const slug = normalizeLabelSlug(item);
		if (!slug || seen.has(slug)) continue;
		seen.add(slug);
		out.push(slug);
	}
	return out.sort((a, b) => a.localeCompare(b));
}

/** Strip accidental outer straight quotes (e.g. from serialized MCP map keys like `"[[Projects/X]]"`). */
function stripAccidentalQuotes(value: string): string {
	let s = value.trim();
	while ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
		s = s.slice(1, -1).trim();
	}
	return s;
}

/** Normalize a stored project string into a consistent canonical key (trimmed wikilink if note-like, or plain name). */
export function normalizeProjectKey(raw: string | null | undefined): string | null {
	const trimmed = stripAccidentalQuotes(raw ?? "");
	if (!trimmed) return null;
	if (/^\[\[.*\]\]$/.test(trimmed)) {
		const unquotedInner = stripAccidentalQuotes(trimmed.slice(2, -2));
		if (/^\[\[.*\]\]$/.test(unquotedInner)) {
			return normalizeProjectKey(unquotedInner);
		}
		const inner = unquotedInner.split("|")[0]?.trim().replace(/\.md$/i, "") ?? "";
		return inner ? `[[${inner}]]` : null;
	}
	if (trimmed.includes("/") || trimmed.endsWith(".md")) {
		return formatWikilink(trimmed);
	}
	return trimmed;
}

/** Case-insensitive comparison key for matching two project values. */
export function projectMatchKey(raw: string | null | undefined): string {
	const norm = normalizeProjectKey(raw);
	if (!norm) return "";
	const inner = norm.replace(/^\[\[|\]\]$/g, "").split("|")[0]?.trim().replace(/\.md$/i, "") ?? "";
	return inner.toLowerCase();
}

export function sameProject(a: string | null | undefined, b: string | null | undefined, catalog?: ProjectCatalogConfig): boolean {
	const ra = catalog ? canonicalProjectKey(a, catalog) : normalizeProjectKey(a);
	const rb = catalog ? canonicalProjectKey(b, catalog) : normalizeProjectKey(b);
	const ka = projectMatchKey(ra);
	const kb = projectMatchKey(rb);
	if (!ka || !kb) return false;
	if (ka === kb) return true;
	// Also match short basename against full path wikilink (e.g. "[[Agent Workbench]]" vs "[[Projects/Agent Workbench]]")
	const ba = ka.split("/").pop() ?? ka;
	const bb = kb.split("/").pop() ?? kb;
	return ba === bb;
}

function dedupeProjectKeys(keys: unknown): string[] {
	if (!Array.isArray(keys)) return [];
	const out: string[] = [];
	for (const raw of keys) {
		if (typeof raw !== "string") continue;
		const norm = normalizeProjectKey(raw);
		if (!norm) continue;
		if (!out.some((k) => sameProject(k, norm))) out.push(norm);
	}
	return out;
}

export function normalizeProjectCatalog(raw: unknown): ProjectCatalogConfig {
	const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	const loaded = dedupeProjectKeys(obj.loaded);
	const custom = dedupeProjectKeys(obj.custom);
	const hidden = dedupeProjectKeys(obj.hidden).filter((k) => !loaded.some((l) => sameProject(l, k)));

	const groups: ProjectGroup[] = [];
	if (Array.isArray(obj.groups)) {
		const seenNames = new Set<string>();
		for (const entry of obj.groups) {
			if (!entry || typeof entry !== "object") continue;
			const name = String((entry as Record<string, unknown>).name ?? "").trim();
			if (!name) continue;
			const lower = name.toLowerCase();
			if (seenNames.has(lower)) continue;
			seenNames.add(lower);
			const projects = dedupeProjectKeys((entry as Record<string, unknown>).projects);
			if (projects.length) groups.push({ name, projects });
		}
	}

	const projectLabels: Record<string, string[]> = {};
	const hasExplicitProjectLabels = Boolean(obj.projectLabels && typeof obj.projectLabels === "object" && !Array.isArray(obj.projectLabels));
	if (hasExplicitProjectLabels) {
		for (const [k, v] of Object.entries(obj.projectLabels as Record<string, unknown>)) {
			const normKey = normalizeProjectKey(k);
			const list = normalizeLabelList(v);
			if (normKey && list.length) projectLabels[normKey] = list;
		}
	}
	// Automatically migrate legacy compound groups into composable labels when a project has none yet.
	for (const group of groups) {
		const split = splitLegacyGroupToLabels(group.name);
		if (!split.length) continue;
		for (const proj of group.projects) {
			const existing = projectLabels[proj];
			if (!existing || existing.length === 0) {
				projectLabels[proj] = normalizeLabelList([...(existing ?? []), ...split]);
			}
		}
	}

	const labelSkills: Record<string, LabelSkillMapping> = {};
	if (obj.labelSkills && typeof obj.labelSkills === "object" && !Array.isArray(obj.labelSkills)) {
		for (const [rawLabel, val] of Object.entries(obj.labelSkills as Record<string, unknown>)) {
			const slug = normalizeLabelSlug(rawLabel);
			if (!slug || !val || typeof val !== "object" || Array.isArray(val)) continue;
			const entry = val as Record<string, unknown>;
			const functional = normalizeSkillRefs(entry.functional);
			const opinionated = normalizeSkillRefs(entry.opinionated);
			const defaultMode = normalizeModePref(entry.defaultMode);
			if (functional.length || opinionated.length || defaultMode) {
				labelSkills[slug] = {
					functional,
					opinionated,
					...(defaultMode ? { defaultMode } : {}),
				};
			}
		}
	}

	const projectSkills: Record<string, ProjectSkillOverride> = {};
	if (obj.projectSkills && typeof obj.projectSkills === "object" && !Array.isArray(obj.projectSkills)) {
		for (const [rawKey, val] of Object.entries(obj.projectSkills as Record<string, unknown>)) {
			const normKey = normalizeProjectKey(rawKey);
			if (!normKey || !val || typeof val !== "object" || Array.isArray(val)) continue;
			const entry = val as Record<string, unknown>;
			const mode = normalizeModePref(entry.mode);
			const addFunctional = normalizeSkillRefs(entry.addFunctional);
			const removeFunctional = normalizeSkillRefs(entry.removeFunctional);
			const addOpinionated = normalizeSkillRefs(entry.addOpinionated);
			const removeOpinionated = normalizeSkillRefs(entry.removeOpinionated);
			if (mode || addFunctional.length || removeFunctional.length || addOpinionated.length || removeOpinionated.length) {
				projectSkills[normKey] = {
					...(mode ? { mode } : {}),
					...(addFunctional.length ? { addFunctional } : {}),
					...(removeFunctional.length ? { removeFunctional } : {}),
					...(addOpinionated.length ? { addOpinionated } : {}),
					...(removeOpinionated.length ? { removeOpinionated } : {}),
				};
			}
		}
	}

	const labels: Record<string, string> = {};
	if (obj.labels && typeof obj.labels === "object") {
		for (const [k, v] of Object.entries(obj.labels as Record<string, unknown>)) {
			const normKey = normalizeProjectKey(k);
			const label = typeof v === "string" ? v.trim() : "";
			if (normKey && label) labels[normKey] = label;
		}
	}

	const merges: Record<string, string> = {};
	if (obj.merges && typeof obj.merges === "object") {
		for (const [child, parent] of Object.entries(obj.merges as Record<string, unknown>)) {
			const normChild = normalizeProjectKey(child);
			const normParent = typeof parent === "string" ? normalizeProjectKey(parent) : null;
			if (normChild && normParent && !sameProject(normChild, normParent)) {
				merges[normChild] = normParent;
			}
		}
	}

	return { loaded, custom, groups, projectLabels, labelSkills, projectSkills, hidden, labels, merges };
}

/** Merge a partial or full patch onto an existing project catalog, returning a normalized copy. */
export function applyProjectCatalogPatch(current: ProjectCatalogConfig, patch: ProjectCatalogPatch): ProjectCatalogConfig {
	const base = patch.replace ? DEFAULT_PROJECT_CATALOG : current;
	const nextLoaded = patch.loaded !== undefined ? dedupeProjectKeys(patch.loaded) : [...base.loaded];
	const nextCustom = patch.custom !== undefined ? dedupeProjectKeys(patch.custom) : [...base.custom];
	const nextHidden =
		patch.hidden !== undefined
			? dedupeProjectKeys(patch.hidden)
			: base.hidden.filter((k) => !nextLoaded.some((l) => sameProject(l, k)));
	const nextGroups = patch.groups !== undefined ? patch.groups : base.groups;
	const nextProjectLabels = patch.projectLabels !== undefined ? patch.projectLabels : base.projectLabels;
	const nextLabelSkills = patch.labelSkills !== undefined ? patch.labelSkills : base.labelSkills;
	const nextProjectSkills = patch.projectSkills !== undefined ? patch.projectSkills : base.projectSkills;
	const nextLabels = patch.labels !== undefined ? patch.labels : base.labels;
	const nextMerges = patch.merges !== undefined ? patch.merges : base.merges;
	return normalizeProjectCatalog({
		loaded: nextLoaded,
		custom: nextCustom,
		groups: nextGroups,
		projectLabels: nextProjectLabels,
		labelSkills: nextLabelSkills,
		projectSkills: nextProjectSkills,
		hidden: nextHidden,
		labels: nextLabels,
		merges: nextMerges,
	});
}

function matchBase(mk: string): string {
	const slash = mk.lastIndexOf("/");
	return slash === -1 ? mk : mk.slice(slash + 1);
}

interface CatalogIndex {
	loadedExact: Set<string>;
	loadedBase: Set<string>;
	hiddenExact: Set<string>;
	hiddenBase: Set<string>;
	mergeExact: Map<string, string>;
	mergeBase: Map<string, string>;
	labelExact: Map<string, string>;
	labelBase: Map<string, string>;
	groupExact: Map<string, string>;
	groupBase: Map<string, string>;
	tagsExact: Map<string, string[]>;
	tagsBase: Map<string, string[]>;
	skillOverrideExact: Map<string, ProjectSkillOverride>;
	skillOverrideBase: Map<string, ProjectSkillOverride>;
	canonicalCache: Map<string, string>;
}

const catalogIndexes = new WeakMap<ProjectCatalogConfig, CatalogIndex>();

function indexOf(catalog: ProjectCatalogConfig): CatalogIndex {
	let idx = catalogIndexes.get(catalog);
	if (idx) return idx;

	const loadedExact = new Set<string>();
	const loadedBase = new Set<string>();
	for (const k of catalog.loaded) {
		const mk = projectMatchKey(k);
		if (!mk) continue;
		loadedExact.add(mk);
		loadedBase.add(matchBase(mk));
	}

	const hiddenExact = new Set<string>();
	const hiddenBase = new Set<string>();
	for (const k of catalog.hidden) {
		const mk = projectMatchKey(k);
		if (!mk) continue;
		hiddenExact.add(mk);
		hiddenBase.add(matchBase(mk));
	}

	const mergeExact = new Map<string, string>();
	const mergeBase = new Map<string, string>();
	for (const [child, parent] of Object.entries(catalog.merges)) {
		const mk = projectMatchKey(child);
		const normParent = normalizeProjectKey(parent);
		if (!mk || !normParent) continue;
		if (!mergeExact.has(mk)) mergeExact.set(mk, normParent);
		const base = matchBase(mk);
		if (!mergeBase.has(base)) mergeBase.set(base, normParent);
	}

	const labelExact = new Map<string, string>();
	const labelBase = new Map<string, string>();
	for (const [k, label] of Object.entries(catalog.labels)) {
		const trimmed = label.trim();
		const mk = projectMatchKey(k);
		if (!mk || !trimmed) continue;
		if (!labelExact.has(mk)) labelExact.set(mk, trimmed);
		const base = matchBase(mk);
		if (!labelBase.has(base)) labelBase.set(base, trimmed);
	}

	const groupExact = new Map<string, string>();
	const groupBase = new Map<string, string>();
	for (const group of catalog.groups) {
		for (const k of group.projects) {
			const mk = projectMatchKey(k);
			if (!mk) continue;
			if (!groupExact.has(mk)) groupExact.set(mk, group.name);
			const base = matchBase(mk);
			if (!groupBase.has(base)) groupBase.set(base, group.name);
		}
	}

	const tagsExact = new Map<string, string[]>();
	const tagsBase = new Map<string, string[]>();
	for (const [k, tags] of Object.entries(catalog.projectLabels)) {
		const mk = projectMatchKey(k);
		if (!mk || !tags.length) continue;
		const prev = tagsExact.get(mk) ?? [];
		tagsExact.set(mk, normalizeLabelList([...prev, ...tags]));
		const base = matchBase(mk);
		const prevBase = tagsBase.get(base) ?? [];
		tagsBase.set(base, normalizeLabelList([...prevBase, ...tags]));
	}

	const skillOverrideExact = new Map<string, ProjectSkillOverride>();
	const skillOverrideBase = new Map<string, ProjectSkillOverride>();
	for (const [k, ov] of Object.entries(catalog.projectSkills)) {
		const mk = projectMatchKey(k);
		if (!mk) continue;
		if (!skillOverrideExact.has(mk)) skillOverrideExact.set(mk, ov);
		const base = matchBase(mk);
		if (!skillOverrideBase.has(base)) skillOverrideBase.set(base, ov);
	}

	idx = {
		loadedExact,
		loadedBase,
		hiddenExact,
		hiddenBase,
		mergeExact,
		mergeBase,
		labelExact,
		labelBase,
		groupExact,
		groupBase,
		tagsExact,
		tagsBase,
		skillOverrideExact,
		skillOverrideBase,
		canonicalCache: new Map(),
	};
	catalogIndexes.set(catalog, idx);
	return idx;
}

/** Resolve any child->parent merge chain to the canonical parent project key. */
export function canonicalProjectKey(raw: string | null | undefined, catalog?: ProjectCatalogConfig): string | null {
	const initial = normalizeProjectKey(raw);
	if (!initial || !catalog) return initial;
	const idx = indexOf(catalog);
	if (idx.mergeExact.size === 0) return initial;
	const cached = idx.canonicalCache.get(initial);
	if (cached !== undefined) return cached;

	let current = initial;
	const visited = new Set<string>();
	for (let depth = 0; depth < 6; depth++) {
		const mk = projectMatchKey(current);
		if (visited.has(mk)) break;
		visited.add(mk);
		const mapped = idx.mergeExact.get(mk) ?? idx.mergeBase.get(matchBase(mk)) ?? null;
		if (!mapped || sameProject(mapped, current)) break;
		current = mapped;
	}
	if (idx.canonicalCache.size < 2000) idx.canonicalCache.set(initial, current);
	return current;
}

export function isProjectLoaded(key: string | null | undefined, catalog: ProjectCatalogConfig): boolean {
	const norm = canonicalProjectKey(key, catalog);
	if (!norm) return false;
	const mk = projectMatchKey(norm);
	const idx = indexOf(catalog);
	return idx.loadedExact.has(mk) || idx.loadedBase.has(matchBase(mk));
}

export function isProjectHidden(key: string | null | undefined, catalog: ProjectCatalogConfig): boolean {
	const norm = canonicalProjectKey(key, catalog);
	if (!norm) return false;
	const mk = projectMatchKey(norm);
	const idx = indexOf(catalog);
	return idx.hiddenExact.has(mk) || idx.hiddenBase.has(matchBase(mk));
}

export function projectGroupOf(key: string | null | undefined, catalog: ProjectCatalogConfig): string | null {
	const norm = canonicalProjectKey(key, catalog);
	if (!norm) return null;
	const mk = projectMatchKey(norm);
	const idx = indexOf(catalog);
	return idx.groupExact.get(mk) ?? idx.groupBase.get(matchBase(mk)) ?? idx.tagsExact.get(mk)?.[0] ?? idx.tagsBase.get(matchBase(mk))?.[0] ?? null;
}

/** Composable lowercase labels for a project (from catalog.projectLabels + optional note frontmatter `agent-labels`). */
export function projectLabelsOf(
	key: string | null | undefined,
	catalog: ProjectCatalogConfig,
	frontmatter?: Record<string, unknown> | null,
): string[] {
	const norm = canonicalProjectKey(key, catalog);
	const fromCat: string[] = [];
	if (norm) {
		const mk = projectMatchKey(norm);
		const idx = indexOf(catalog);
		const exact = idx.tagsExact.get(mk) ?? idx.tagsBase.get(matchBase(mk));
		if (exact) fromCat.push(...exact);
	}
	const fmRaw = frontmatter?.["agent-labels"] ?? frontmatter?.["agentLabels"];
	const fromFm = fmRaw !== undefined ? normalizeLabelList(fmRaw) : [];
	return normalizeLabelList([...fromCat, ...fromFm]);
}

/** Lookup per-project skill override from catalog.projectSkills. */
export function projectSkillOverrideOf(
	key: string | null | undefined,
	catalog: ProjectCatalogConfig,
): ProjectSkillOverride | null {
	const norm = canonicalProjectKey(key, catalog);
	if (!norm) return null;
	const mk = projectMatchKey(norm);
	const idx = indexOf(catalog);
	return idx.skillOverrideExact.get(mk) ?? idx.skillOverrideBase.get(matchBase(mk)) ?? null;
}

/** Returns sorted list of all distinct composable labels across project assignments, label skill rules, and optional options. */
export function allKnownProjectLabels(catalog: ProjectCatalogConfig, options?: ReadonlyArray<ProjectOption>): string[] {
	const set = new Set<string>();
	for (const tags of Object.values(catalog.projectLabels)) {
		for (const t of tags) set.add(t);
	}
	for (const label of Object.keys(catalog.labelSkills)) {
		const slug = normalizeLabelSlug(label);
		if (slug) set.add(slug);
	}
	if (options) {
		for (const opt of options) {
			for (const t of opt.tags) set.add(t);
		}
	}
	return [...set].sort((a, b) => a.localeCompare(b));
}

/** Short human-readable label for a project key (never includes [[ ]] or folder prefix). */
export function projectDisplayName(raw: string | null | undefined, catalog?: ProjectCatalogConfig): string {
	const norm = catalog ? canonicalProjectKey(raw, catalog) : normalizeProjectKey(raw);
	if (!norm) return "";
	if (catalog) {
		const mk = projectMatchKey(norm);
		const idx = indexOf(catalog);
		const custom = idx.labelExact.get(mk) ?? idx.labelBase.get(matchBase(mk));
		if (custom) return custom;
	}
	const inner = norm.replace(/^\[\[|\]\]$/g, "");
	const parts = inner.split("|");
	const display = (parts.length > 1 ? parts[parts.length - 1] : parts[0]) ?? inner;
	const base = display.split("/").pop() ?? display;
	return base.replace(/\.md$/i, "").trim();
}

/** Extract vault note target path (without .md) if this project key is a wikilink. */
export function projectNoteTarget(raw: string | null | undefined): string | null {
	const norm = normalizeProjectKey(raw);
	if (!norm || !norm.startsWith("[[")) return null;
	const inner = norm.slice(2, -2).split("|")[0]?.trim().replace(/\.md$/i, "") ?? "";
	return inner || null;
}

/** Resolve a project key to its vault TFile if it points to an existing note. */
export function resolveProjectFile(app: App, projectKey: string | null | undefined): TFile | null {
	const target = projectNoteTarget(projectKey);
	if (!target) return null;
	const direct = app.vault.getAbstractFileByPath(`${target}.md`);
	if (direct instanceof TFile) return direct;
	return app.metadataCache.getFirstLinkpathDest(target, "") ?? null;
}

/** Infer a project key from a vault note if it lives in one of the project folders (or declares a `project:` frontmatter field). */
export function projectForNote(
	app: App,
	file: TFile | null,
	projectFolders = DEFAULT_PROJECT_FOLDERS,
	catalog?: ProjectCatalogConfig,
): string | null {
	if (!file || file.extension !== "md") return null;
	const fm = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
	if (typeof fm?.project === "string" && fm.project.trim()) {
		return canonicalProjectKey(fm.project, catalog);
	}
	const topFolder = file.path.split("/")[0];
	if (projectFolders.includes(topFolder)) {
		return canonicalProjectKey(`[[${file.path.replace(/\.md$/i, "")}]]`, catalog);
	}
	return null;
}

function noteStatus(app: App, file: TFile | null): string | null {
	if (!file) return null;
	const fm = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
	return typeof fm?.status === "string" && fm.status.trim() ? fm.status.trim() : null;
}

/** Discover all selectable projects: projects already referenced by sessions/briefs + custom/loaded + notes in Projects/Works/Research. */
export function listProjectOptions(
	app: App,
	opts: {
		conversationsFolder: string;
		sessionProjects: Record<string, string>;
		activeProject?: string | null;
		projectFolders?: string[];
		catalog?: ProjectCatalogConfig;
		briefs?: ConversationBrief[];
		archivedSessions?: ReadonlySet<string>;
	},
): ProjectOption[] {
	const folders = opts.projectFolders ?? DEFAULT_PROJECT_FOLDERS;
	const catalog = opts.catalog ?? DEFAULT_PROJECT_CATALOG;
	const byMatch = new Map<string, ProjectOption>();
	const mergedSources = new Map<string, Set<string>>();

	const upsert = (rawKey: string, notePath: string | null, bumpCount = 0) => {
		const orig = normalizeProjectKey(rawKey);
		if (!orig) return;
		const key = canonicalProjectKey(orig, catalog) ?? orig;
		const wasMerged = !sameProject(orig, key);
		const mk = projectMatchKey(key);
		if (wasMerged) {
			let set = mergedSources.get(mk);
			if (!set) {
				set = new Set<string>();
				mergedSources.set(mk, set);
			}
			set.add(projectMatchKey(orig));
		}
		const resolvedPath = wasMerged ? (resolveProjectFile(app, key)?.path ?? null) : (notePath ?? resolveProjectFile(app, key)?.path ?? null);
		const resolvedFile = resolvedPath ? app.vault.getAbstractFileByPath(resolvedPath) : null;
		const file = resolvedFile instanceof TFile ? resolvedFile : null;
		const folder = resolvedPath && resolvedPath.includes("/") ? resolvedPath.split("/")[0] : null;
		const status = noteStatus(app, file);
		const existing = byMatch.get(mk);
		if (existing) {
			existing.count += bumpCount;
			if (!existing.notePath && resolvedPath) {
				existing.notePath = resolvedPath;
				existing.key = `[[${resolvedPath.replace(/\.md$/i, "")}]]`;
				existing.folder = folder;
				existing.status = existing.status ?? status;
			}
			return;
		}
		const loaded = isProjectLoaded(key, catalog) || (Boolean(opts.activeProject) && sameProject(key, opts.activeProject, catalog));
		const fm = file ? (app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined) : undefined;
		const tags = projectLabelsOf(key, catalog, fm);
		byMatch.set(mk, {
			key,
			label: projectDisplayName(key, catalog),
			notePath: resolvedPath,
			folder,
			status,
			count: bumpCount,
			loaded,
			hidden: !loaded && isProjectHidden(key, catalog),
			tags,
			group: projectGroupOf(key, catalog) ?? tags[0] ?? null,
			mergedCount: 0,
		});
	};

	// 1. Projects referenced in Conversations briefs
	const briefs = opts.briefs ?? listConversationBriefs(app, opts.conversationsFolder);
	for (const brief of briefs) {
		if (brief.project) {
			const file = resolveProjectFile(app, brief.project);
			upsert(brief.project, file?.path ?? null, 1);
		}
	}

	// 2. Projects assigned to saved sessions (skip archived sessions from visible counts)
	for (const [sessionKey, proj] of Object.entries(opts.sessionProjects)) {
		if (!proj) continue;
		const ref = normalizeSessionRef(sessionKey);
		if (opts.archivedSessions && ref && opts.archivedSessions.has(ref)) continue;
		const file = resolveProjectFile(app, proj);
		upsert(proj, file?.path ?? null, 1);
	}

	// 3. Currently active, loaded, custom, and grouped projects (stay listed even with 0 sessions)
	if (opts.activeProject) {
		const file = resolveProjectFile(app, opts.activeProject);
		upsert(opts.activeProject, file?.path ?? null, 0);
	}
	for (const proj of [...catalog.loaded, ...catalog.custom]) {
		const file = resolveProjectFile(app, proj);
		upsert(proj, file?.path ?? null, 0);
	}
	for (const group of catalog.groups) {
		for (const proj of group.projects) {
			const file = resolveProjectFile(app, proj);
			upsert(proj, file?.path ?? null, 0);
		}
	}
	for (const proj of Object.keys(catalog.projectLabels)) {
		const file = resolveProjectFile(app, proj);
		upsert(proj, file?.path ?? null, 0);
	}

	// 4. Vault notes inside Projects/ (and Works/ Research/)
	for (const file of app.vault.getMarkdownFiles()) {
		const top = file.path.split("/")[0];
		if (!folders.includes(top)) continue;
		upsert(`[[${file.path.replace(/\.md$/i, "")}]]`, file.path, 0);
	}

	// Attach merged counts
	for (const [mk, option] of byMatch) {
		option.mergedCount = mergedSources.get(mk)?.size ?? 0;
	}

	return [...byMatch.values()].sort((a, b) => {
		if (a.loaded !== b.loaded) return a.loaded ? -1 : 1;
		if (b.count !== a.count) return b.count - a.count;
		return a.label.localeCompare(b.label);
	});
}

/** Lookup helper for a session's project: explicit session map first, then any linked brief's project. */
export function resolveSessionProject(
	app: App,
	sessionFile: string | null,
	sessionProjects: Record<string, string>,
	conversationsFolder: string,
	catalog?: ProjectCatalogConfig,
	briefProjectBySession?: ReadonlyMap<string, string>,
): string | null {
	if (!sessionFile) return null;
	const ref = normalizeSessionRef(sessionFile);
	if (!ref) return null;
	const explicit = sessionProjects[ref] ?? sessionProjects[basename(sessionFile)];
	if (explicit) return canonicalProjectKey(explicit, catalog);
	if (briefProjectBySession) {
		const fromBrief = briefProjectBySession.get(ref);
		return fromBrief ? canonicalProjectKey(fromBrief, catalog) : null;
	}
	const brief = listConversationBriefs(app, conversationsFolder).find((b) => b.sessions.includes(ref));
	return brief?.project ? canonicalProjectKey(brief.project, catalog) : null;
}

/**
 * Copies a session's project assignment to a replacement/derived session (e.g. after ACP
 * `rewindToMessage`, Pi `cloneSession`/fork/duplicate, or a `session/load` fallback) without
 * clobbering an existing assignment on `toSessionFile`.
 */
export function inheritSessionProjectEntry(
	sessionProjects: Record<string, string>,
	fromSessionFile: string | null | undefined,
	toSessionFile: string | null | undefined,
	opts?: { fallbackProject?: string | null; catalog?: ProjectCatalogConfig },
): { changed: boolean; project: string | null } {
	if (!toSessionFile) return { changed: false, project: null };
	const toRef = normalizeSessionRef(toSessionFile);
	if (!toRef) return { changed: false, project: null };
	if (fromSessionFile && normalizeSessionRef(fromSessionFile) === toRef) {
		const existing = sessionProjects[toRef] ?? null;
		return { changed: false, project: existing ? canonicalProjectKey(existing, opts?.catalog) : null };
	}
	if (sessionProjects[toRef]) {
		return { changed: false, project: canonicalProjectKey(sessionProjects[toRef], opts?.catalog) };
	}
	const fromRef = fromSessionFile ? normalizeSessionRef(fromSessionFile) : "";
	const rawSource =
		opts?.fallbackProject ??
		(fromRef ? sessionProjects[fromRef] : undefined) ??
		(fromSessionFile ? sessionProjects[basename(fromSessionFile)] : undefined) ??
		null;
	const norm = canonicalProjectKey(rawSource, opts?.catalog);
	if (!norm) return { changed: false, project: null };
	sessionProjects[toRef] = norm;
	return { changed: true, project: norm };
}

/**
 * Migrates project references (`activeProject`, `sessionProjects`, and `projectCatalog`) when
 * a backing markdown note is renamed or moved in the vault.
 */
export function renameProjectKeyInSettings(
	state: {
		activeProject: string | null;
		sessionProjects: Record<string, string>;
		projectCatalog: ProjectCatalogConfig;
	},
	oldPath: string,
	newPath: string,
): {
	changed: boolean;
	activeProject: string | null;
	sessionProjects: Record<string, string>;
	projectCatalog: ProjectCatalogConfig;
} {
	if (!oldPath.endsWith(".md") || !newPath.endsWith(".md")) {
		return { changed: false, ...state };
	}
	const oldKey = formatWikilink(oldPath);
	const newKey = formatWikilink(newPath);
	const oldMatch = projectMatchKey(oldKey);
	const newMatch = projectMatchKey(newKey);
	if (!oldKey || !newKey || !oldMatch || !newMatch || oldMatch === newMatch) {
		return { changed: false, ...state };
	}
	const oldBase = matchBase(oldMatch);
	const matchesOld = (raw: string | null | undefined): boolean => {
		const norm = normalizeProjectKey(raw);
		if (!norm || !norm.startsWith("[[")) return false;
		const mk = projectMatchKey(norm);
		return mk === oldMatch || (!mk.includes("/") && mk === oldBase);
	};

	let changed = false;
	const rewrite = (raw: string): string => {
		if (!matchesOld(raw)) return raw;
		changed = true;
		return newKey;
	};

	const activeProject = state.activeProject && matchesOld(state.activeProject) ? ((changed = true), newKey) : state.activeProject;

	const sessionProjects: Record<string, string> = {};
	for (const [ref, proj] of Object.entries(state.sessionProjects)) {
		sessionProjects[ref] = rewrite(proj);
	}

	const cat = state.projectCatalog;
	const loaded = cat.loaded.map(rewrite);
	const custom = cat.custom.map(rewrite);
	const hidden = cat.hidden.map(rewrite);
	const groups = cat.groups.map((g) => ({ name: g.name, projects: g.projects.map(rewrite) }));

	const projectLabels: Record<string, string[]> = {};
	for (const [k, tags] of Object.entries(cat.projectLabels)) {
		const nextKey = rewrite(k);
		projectLabels[nextKey] = normalizeLabelList([...(projectLabels[nextKey] ?? []), ...tags]);
	}

	const projectSkills: Record<string, ProjectSkillOverride> = {};
	for (const [k, ov] of Object.entries(cat.projectSkills)) {
		const nextKey = rewrite(k);
		projectSkills[nextKey] = ov;
	}

	const labels: Record<string, string> = {};
	for (const [k, v] of Object.entries(cat.labels)) {
		if (matchesOld(k)) {
			changed = true;
			if (!(newKey in labels) && v.trim().toLowerCase() !== projectDisplayName(newKey).toLowerCase()) {
				labels[newKey] = v;
			}
		} else {
			labels[k] = v;
		}
	}

	const merges: Record<string, string> = {};
	for (const [child, parent] of Object.entries(cat.merges)) {
		const nextChild = rewrite(child);
		const nextParent = rewrite(parent);
		if (!sameProject(nextChild, nextParent)) merges[nextChild] = nextParent;
	}

	if (!changed) return { changed: false, ...state };
	return {
		changed: true,
		activeProject,
		sessionProjects,
		projectCatalog: normalizeProjectCatalog({
			loaded,
			custom,
			groups,
			projectLabels,
			labelSkills: cat.labelSkills,
			projectSkills,
			hidden,
			labels,
			merges,
		}),
	};
}

/** Build a structured prompt that asks an agent to organize the workbench's project catalog via `obsidian_projects`. */
export function buildOrganizeProjectsPrompt(opts: {
	userInstruction: string;
	projects: ProjectOption[];
	catalog: ProjectCatalogConfig;
	activeProject: string | null;
}): string {
	const lines = opts.projects.map((p) => {
		const flags: string[] = [];
		if (opts.activeProject && sameProject(p.key, opts.activeProject, opts.catalog)) flags.push("ACTIVE");
		flags.push(p.loaded ? "loaded" : "unloaded");
		if (p.hidden) flags.push("hidden");
		if (p.tags?.length) flags.push(`labels:${p.tags.join("+")}`);
		else if (p.group) flags.push(`group:${p.group}`);
		if (p.folder) flags.push(`folder:${p.folder}`);
		if (p.status) flags.push(`status:${p.status}`);
		if (p.count > 0) flags.push(`refs:${p.count}`);
		if (p.mergedCount > 0) flags.push(`merged:${p.mergedCount}`);
		const labelPart = p.label !== projectDisplayName(p.key) ? ` (display: "${p.label}")` : "";
		return `- ${p.key}${labelPart} [${flags.join(", ")}]`;
	});

	const existingMerges = Object.entries(opts.catalog.merges);
	const mergesSection = existingMerges.length
		? `\nCurrent merges (child -> parent):\n${existingMerges.map(([c, p]) => `- ${c} -> ${p}`).join("\n")}\n`
		: "";

	const existingLabelSkills = Object.entries(opts.catalog.labelSkills);
	const labelSkillsSection = existingLabelSkills.length
		? `\nCurrent label -> skill mappings:\n${existingLabelSkills
				.map(([l, m]) => `- ${l}: functional=[${m.functional.join(", ")}], opinionated=[${m.opinionated.join(", ")}]${m.defaultMode ? `, defaultMode=${m.defaultMode}` : ""}`)
				.join("\n")}\n`
		: "";

	return [
		`Organize my Agent Workbench projects according to this instruction:`,
		``,
		`> ${opts.userInstruction.trim()}`,
		``,
		`Current project catalog (${opts.projects.length} projects, ${opts.projects.filter((p) => p.loaded).length} loaded, ${opts.projects.filter((p) => p.hidden).length} hidden):`,
		...lines,
		mergesSection,
		labelSkillsSection,
		`Apply the organization directly using the \`obsidian_projects\` tool with \`mode: "organize"\`.`,
		`Guidelines:`,
		`- Use the exact project keys listed above (e.g. \`[[Projects/...]]\` or plain custom names).`,
		`- \`loaded\`: projects that should stay loaded and visible in the Navigator (unloaded projects stay hidden until searched).`,
		`- \`projectLabels\`: map of \`{ projectKey: ["label1", "label2"] }\` using short, **composable** lowercase labels (e.g. \`["gaming", "graphics", "linux"]\` instead of a compound group like "Gaming, Graphics & Linux"). Leave \`groups: []\` empty.`,
		`- \`labelSkills\`: optional map of \`{ label: { functional: [...], opinionated: [...], defaultMode?: "functional" | "opinionated" } }\` mapping each label to domain pack IDs or skill names so projects inherit skills automatically.`,
		`- \`hidden\`: projects to hide from the default unloaded list (e.g. archives, logs, finished/reference notes). Never put loaded projects in \`hidden\`.`,
		`- \`merges\`: optional map of \`{ childKey: parentKey }\` to collapse related sub-notes/logs into one parent project.`,
		`- \`labels\`: optional map of \`{ key: "Short Name" }\` for cleaner display names.`,
		`- Inspect note frontmatter/contents with \`obsidian_note_info\` only if genuinely ambiguous.`,
		`- After calling \`obsidian_projects\`, give a brief, clear summary of the changes (loaded projects, composable labels, label->skill mappings, merged notes, hidden count).`,
	].join("\n");
}

function clipBriefText(text: string, maxChars: number): string {
	const trimmed = text.trim();
	if (trimmed.length <= maxChars) return trimmed;
	const slice = trimmed.slice(0, Math.max(1, maxChars - 1)).trimEnd();
	const lastSpace = slice.lastIndexOf(" ");
	const cut = lastSpace > maxChars * 0.7 ? slice.slice(0, lastSpace).trimEnd() : slice;
	return `${cut}…`;
}

/**
 * Extracts a compact, capped summary card from a project note (key frontmatter + leading
 * `[!abstract]`/callout block or opening paragraph) for one-time injection into `<obsidian-context>`.
 */
export function extractProjectBrief(
	markdown: string,
	frontmatter?: Record<string, unknown> | null,
	maxChars = 700,
): string | null {
	const metaParts: string[] = [];
	const strVal = (k: string): string | null => {
		const v = frontmatter?.[k];
		return typeof v === "string" && v.trim() ? v.trim() : null;
	};
	const status = strVal("status");
	if (status) metaParts.push(`Status: ${status}`);
	const repo = strVal("repo") ?? strVal("repository") ?? strVal("code");
	if (repo) metaParts.push(`Repo: ${repo}`);
	const up = strVal("up");
	if (up) metaParts.push(`Up: ${up}`);

	const body = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
	const lines = body ? body.split(/\r?\n/) : [];

	let summary = "";
	// Prefer a leading callout block (e.g. `> [!abstract] Goal`) before the first `## ` section.
	let idx = 0;
	while (idx < lines.length && (!lines[idx].trim() || /^#\s+/.test(lines[idx]))) idx++;
	if (idx < lines.length && /^>\s*\[![^\]]+\]/i.test(lines[idx])) {
		idx++; // skip the callout title line
		const calloutLines: string[] = [];
		while (idx < lines.length && /^>/.test(lines[idx])) {
			calloutLines.push(lines[idx].replace(/^>\s?/, "").trimEnd());
			idx++;
		}
		summary = calloutLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
	} else {
		// Otherwise grab the opening prose block before the first `## ` heading.
		const paraLines: string[] = [];
		for (let i = idx; i < lines.length; i++) {
			const line = lines[i];
			if (/^#{1,6}\s+/.test(line)) {
				if (paraLines.length) break;
				continue;
			}
			if (!line.trim()) {
				if (paraLines.length) break;
				continue;
			}
			paraLines.push(line.trimEnd());
		}
		summary = paraLines.join("\n").trim();
	}

	const sections = [metaParts.length ? metaParts.join(" | ") : "", summary].filter(Boolean);
	if (!sections.length) return null;
	return clipBriefText(sections.join("\n"), maxChars);
}

export async function readProjectBrief(
	app: App,
	projectKey: string | null | undefined,
	maxChars = 700,
): Promise<string | null> {
	const file = resolveProjectFile(app, projectKey);
	if (!file) return null;
	try {
		const raw = await app.vault.cachedRead(file);
		const fm = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
		return extractProjectBrief(raw, fm, maxChars);
	} catch {
		return null;
	}
}
