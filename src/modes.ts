import { promises as fs } from "fs";
import { join } from "path";
import type { LabelSkillMapping, ProjectCatalogConfig, ProjectSkillOverride } from "./projectScope";
import { normalizeLabelList, normalizeLabelSlug, projectLabelsOf, projectSkillOverrideOf } from "./projectScope";
import type { AgentBackend } from "./rpc/AgentClient";
import type { SlashCommand } from "./rpc/types";

export type AgentModeKind = "functional" | "opinionated";
export type PackKind = "domain" | "functional" | "opinionated";
export type SkillLayer = "functional" | "opinionated";

export interface PackSkillMeta {
	name: string;
	packId: string;
	packLabel: string;
	layer: SkillLayer;
	description: string;
	/** Absolute directory containing SKILL.md (passed to Pi via --skill). */
	dirPath: string;
	/** Vault-relative path to SKILL.md (e.g. ".agents/packs/life/skills/daily-notes/SKILL.md"). */
	relSkillPath: string;
	backends?: AgentBackend[];
	baseline?: boolean;
}

export interface PackDefinition {
	id: string;
	label: string;
	description: string;
	kind: PackKind;
	defaultEnabled: boolean;
	baseline: boolean;
	archived: boolean;
	backends?: AgentBackend[];
	stance: string;
	rulesPath: string | null;
	rulesContent: string;
	skills: PackSkillMeta[];
}

export interface ModesManifest {
	defaultMode: AgentModeKind;
	defaultPacks: string[];
	packOrder: string[];
	opinionatedStance: string;
	/** Vault-level default label -> functional/opinionated skill mappings. */
	labelSkills: Record<string, LabelSkillMapping>;
}

export interface PackCatalog {
	manifest: ModesManifest;
	packs: PackDefinition[];
	/** Always-on baseline skills discovered from `.agents/skills/` for transparent display in the picker. */
	baselineSkills: PackSkillMeta[];
}

export interface TabModeState {
	mode: AgentModeKind;
	enabledPacks: string[];
	disabledSkills: Record<string, string[]>;
	/** Individual skill names (or "packId/skillName") explicitly enabled independent of whole pack. */
	enabledSkills?: string[];
	/** Individual skill names explicitly excluded even if granted by a pack. */
	excludedSkills?: string[];
	manualOverride: boolean;
}

export interface ModeDefaults {
	mode: AgentModeKind;
	enabledPacks: string[];
	disabledSkills: Record<string, string[]>;
	enabledSkills?: string[];
	excludedSkills?: string[];
}

export interface ProjectModeFrontmatter {
	mode?: AgentModeKind;
	packs?: string[];
	labels?: string[];
	addFunctional?: string[];
	removeFunctional?: string[];
	addOpinionated?: string[];
	removeOpinionated?: string[];
}

export type SkillProvenanceSource = "baseline" | "label" | "project" | "default" | "tab" | "off";

export interface SkillProvenance {
	source: SkillProvenanceSource;
	labels: string[];
	selected: boolean;
	active: boolean;
}

export interface ResolvedModeRuntime {
	mode: AgentModeKind;
	backend: AgentBackend;
	activePacks: PackDefinition[];
	activeOpinionatedPacks: PackDefinition[];
	activeToolPacks: PackDefinition[];
	activeSkills: PackSkillMeta[];
	skillDirs: string[];
	systemPromptSection: string;
	signature: string;
}

export const DEFAULT_MODES_MANIFEST: ModesManifest = {
	defaultMode: "functional",
	defaultPacks: [],
	packOrder: [],
	opinionatedStance: "",
	labelSkills: {},
};

export const DEFAULT_TAB_MODE_STATE: TabModeState = {
	mode: "functional",
	enabledPacks: [],
	disabledSkills: {},
	enabledSkills: [],
	excludedSkills: [],
	manualOverride: false,
};

export function emptyPackCatalog(): PackCatalog {
	return {
		manifest: { ...DEFAULT_MODES_MANIFEST, defaultPacks: [], packOrder: [], labelSkills: {} },
		packs: [],
		baselineSkills: [],
	};
}

function normalizeBackends(raw: unknown): AgentBackend[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const list = raw.filter((v): v is AgentBackend => v === "pi" || v === "acp");
	return list.length ? [...new Set(list)] : undefined;
}

function normalizeModeKind(raw: unknown): AgentModeKind | undefined {
	if (typeof raw !== "string") return undefined;
	const v = raw.trim().toLowerCase();
	if (v === "opinionated" || v === "on") return "opinionated";
	if (v === "functional" || v === "agnostic" || v === "non-opinionated" || v === "non_opinionated" || v === "off" || v === "base") {
		return "functional";
	}
	return undefined;
}

function normalizeSkillLayer(raw: unknown): SkillLayer | undefined {
	if (typeof raw !== "string") return undefined;
	const v = raw.trim().toLowerCase();
	if (v === "opinionated") return "opinionated";
	if (v === "functional" || v === "agnostic") return "functional";
	return undefined;
}

function normalizeStringArray(raw: unknown): string[] {
	if (Array.isArray(raw)) {
		return [...new Set(raw.map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean))];
	}
	if (typeof raw === "string") {
		return [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))];
	}
	return [];
}

function normalizeDisabledSkills(raw: unknown): Record<string, string[]> {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
	const out: Record<string, string[]> = {};
	for (const [packId, val] of Object.entries(raw as Record<string, unknown>)) {
		const id = packId.trim();
		const list = normalizeStringArray(val);
		if (id && list.length) out[id] = list;
	}
	return out;
}

function normalizeLabelSkillsMap(raw: unknown): Record<string, LabelSkillMapping> {
	const out: Record<string, LabelSkillMapping> = {};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
	for (const [rawLabel, val] of Object.entries(raw as Record<string, unknown>)) {
		const slug = normalizeLabelSlug(rawLabel);
		if (!slug || !val || typeof val !== "object" || Array.isArray(val)) continue;
		const entry = val as Record<string, unknown>;
		const functional = normalizeStringArray(entry.functional);
		const opinionated = normalizeStringArray(entry.opinionated);
		const defaultMode = normalizeModeKind(entry.defaultMode);
		if (functional.length || opinionated.length || defaultMode) {
			out[slug] = {
				functional,
				opinionated,
				...(defaultMode ? { defaultMode } : {}),
			};
		}
	}
	return out;
}

export function normalizeTabModeState(raw: unknown): TabModeState | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const obj = raw as Record<string, unknown>;
	const mode = normalizeModeKind(obj.mode);
	if (!mode) return null;
	const enabledSkills = normalizeStringArray(obj.enabledSkills);
	const excludedSkills = normalizeStringArray(obj.excludedSkills);
	return {
		mode,
		enabledPacks: normalizeStringArray(obj.enabledPacks),
		disabledSkills: normalizeDisabledSkills(obj.disabledSkills),
		...(enabledSkills.length ? { enabledSkills } : {}),
		...(excludedSkills.length ? { excludedSkills } : {}),
		manualOverride: Boolean(obj.manualOverride),
	};
}

export function normalizeModeDefaults(raw: unknown): ModeDefaults | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const obj = raw as Record<string, unknown>;
	const mode = normalizeModeKind(obj.mode);
	if (!mode) return null;
	const enabledSkills = normalizeStringArray(obj.enabledSkills);
	const excludedSkills = normalizeStringArray(obj.excludedSkills);
	return {
		mode,
		enabledPacks: normalizeStringArray(obj.enabledPacks),
		disabledSkills: normalizeDisabledSkills(obj.disabledSkills),
		...(enabledSkills.length ? { enabledSkills } : {}),
		...(excludedSkills.length ? { excludedSkills } : {}),
	};
}

export function parseProjectModeFrontmatter(frontmatter: Record<string, unknown> | null | undefined): ProjectModeFrontmatter | null {
	if (!frontmatter || typeof frontmatter !== "object") return null;
	const mode = normalizeModeKind(frontmatter["agent-mode"] ?? frontmatter["agentMode"]);
	const rawPacks = frontmatter["agent-packs"] ?? frontmatter["agentPacks"];
	const packs = rawPacks !== undefined ? normalizeStringArray(rawPacks) : undefined;
	const rawLabels = frontmatter["agent-labels"] ?? frontmatter["agentLabels"];
	const labels = rawLabels !== undefined ? normalizeLabelList(rawLabels) : undefined;
	const addFunctional = normalizeStringArray(frontmatter["agent-skills-agnostic"] ?? frontmatter["agent-skills-functional"] ?? frontmatter["agent-skills-add"]);
	const removeFunctional = normalizeStringArray(frontmatter["agent-skills-remove"]);
	const addOpinionated = normalizeStringArray(frontmatter["agent-skills-opinionated"]);
	const removeOpinionated = normalizeStringArray(frontmatter["agent-opinionated-remove"]);
	if (
		!mode &&
		(!packs || packs.length === 0) &&
		(!labels || labels.length === 0) &&
		!addFunctional.length &&
		!removeFunctional.length &&
		!addOpinionated.length &&
		!removeOpinionated.length
	) {
		return null;
	}
	return {
		...(mode ? { mode } : {}),
		...(packs ? { packs } : {}),
		...(labels?.length ? { labels } : {}),
		...(addFunctional.length ? { addFunctional } : {}),
		...(removeFunctional.length ? { removeFunctional } : {}),
		...(addOpinionated.length ? { addOpinionated } : {}),
		...(removeOpinionated.length ? { removeOpinionated } : {}),
	};
}

function humanizePackId(id: string): string {
	return id
		.split(/[-_]+/)
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join(" ");
}

/** Extracts name, description, and optional layer from SKILL.md YAML frontmatter without needing a YAML parser. */
export function parseSkillFrontmatter(markdown: string, fallbackName: string): { name: string; description: string; layer?: SkillLayer } {
	const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!match) return { name: fallbackName, description: "" };
	const block = match[1];
	const lines = block.split(/\r?\n/);
	let name = fallbackName;
	let description = "";
	let layer: SkillLayer | undefined;

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const nameMatch = line.match(/^name:\s*(.+)$/);
		if (nameMatch) {
			name = stripYamlQuotes(nameMatch[1]);
			continue;
		}
		const layerMatch = line.match(/^layer:\s*(.+)$/);
		if (layerMatch) {
			layer = normalizeSkillLayer(stripYamlQuotes(layerMatch[1]));
			continue;
		}
		const descMatch = line.match(/^description:\s*(.*)$/);
		if (descMatch) {
			const rest = descMatch[1].trim();
			if (rest === ">" || rest === ">-" || rest === "|" || rest === "|-") {
				const collected: string[] = [];
				for (let j = i + 1; j < lines.length; j++) {
					if (/^\s+/.test(lines[j])) {
						collected.push(lines[j].trim());
						i = j;
					} else if (lines[j].trim() === "") {
						collected.push("");
						i = j;
					} else {
						break;
					}
				}
				description = collected.join(" ").replace(/\s+/g, " ").trim();
			} else {
				description = stripYamlQuotes(rest);
			}
		}
	}
	return { name: name || fallbackName, description, ...(layer ? { layer } : {}) };
}

function stripYamlQuotes(raw: string): string {
	const s = raw.trim();
	if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
		return s.slice(1, -1).replace(/\\"/g, '"').trim();
	}
	return s;
}

async function readJsonFile(path: string): Promise<Record<string, unknown> | null> {
	try {
		const raw = await fs.readFile(path, "utf8");
		const parsed: unknown = JSON.parse(raw);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

async function readTextIfExists(path: string): Promise<string | null> {
	try {
		return await fs.readFile(path, "utf8");
	} catch {
		return null;
	}
}

/** Discovers `.agents/modes.json`, `.agents/skills/*` (baseline), and `.agents/packs/*` inside a vault. Safe on Mobile. */
export async function loadPackCatalog(vaultPath: string): Promise<PackCatalog> {
	if (!vaultPath || typeof fs?.readdir !== "function") return emptyPackCatalog();

	const agentsDir = join(vaultPath, ".agents");
	const manifestJson = await readJsonFile(join(agentsDir, "modes.json"));
	const manifest: ModesManifest = {
		defaultMode: normalizeModeKind(manifestJson?.defaultMode) ?? "functional",
		defaultPacks: normalizeStringArray(manifestJson?.defaultPacks),
		packOrder: normalizeStringArray(manifestJson?.packOrder),
		opinionatedStance: typeof manifestJson?.opinionatedStance === "string" ? manifestJson.opinionatedStance.trim() : "",
		labelSkills: normalizeLabelSkillsMap(manifestJson?.labelSkills),
	};

	// Discover always-on baseline skills in `.agents/skills/` for transparent display in the searchable Skill Picker.
	const baselineSkills: PackSkillMeta[] = [];
	const baselineDir = join(agentsDir, "skills");
	const baseEntries = await fs.readdir(baselineDir, { withFileTypes: true }).catch(() => []);
	for (const se of baseEntries) {
		if (se.name.startsWith(".")) continue;
		const sDir = join(baselineDir, se.name);
		let sIsDir = se.isDirectory();
		if (!sIsDir && se.isSymbolicLink?.()) {
			sIsDir = await fs
				.stat(sDir)
				.then((st) => st.isDirectory())
				.catch(() => false);
		}
		if (!sIsDir) continue;
		const md = await readTextIfExists(join(sDir, "SKILL.md"));
		if (md === null) continue;
		const parsed = parseSkillFrontmatter(md, se.name);
		baselineSkills.push({
			name: parsed.name,
			packId: "baseline",
			packLabel: "Baseline",
			layer: "functional",
			description: parsed.description,
			dirPath: sDir,
			relSkillPath: `.agents/skills/${se.name}/SKILL.md`,
			baseline: true,
		});
	}
	baselineSkills.sort((a, b) => a.name.localeCompare(b.name));

	const packsRoot = join(agentsDir, "packs");
	let entries: Array<{ name: string; isDirectory(): boolean; isSymbolicLink?(): boolean }> = [];
	try {
		entries = await fs.readdir(packsRoot, { withFileTypes: true });
	} catch {
		return { manifest, packs: [], baselineSkills };
	}

	const packs: PackDefinition[] = [];
	for (const entry of entries) {
		if (entry.name.startsWith(".")) continue;
		const packDir = join(packsRoot, entry.name);
		let isDir = entry.isDirectory();
		if (!isDir && entry.isSymbolicLink?.()) {
			isDir = await fs
				.stat(packDir)
				.then((st) => st.isDirectory())
				.catch(() => false);
		}
		if (!isDir) continue;

		const packJson = await readJsonFile(join(packDir, "pack.json"));
		const id = entry.name;

		// Optional rules file (`rules/AGENTS.md` or `rules/GEMINI.md`)
		let rulesPath: string | null = null;
		let rulesContent = "";
		for (const candidate of ["AGENTS.md", "GEMINI.md"]) {
			const text = await readTextIfExists(join(packDir, "rules", candidate));
			if (text !== null && text.trim()) {
				rulesPath = `.agents/packs/${id}/rules/${candidate}`;
				rulesContent = text.trim();
				break;
			}
		}

		const stance = typeof packJson?.stance === "string" ? packJson.stance.trim() : "";
		const rawKind = packJson?.kind;
		const explicitKind: PackKind | undefined =
			rawKind === "domain" || rawKind === "functional" || rawKind === "opinionated" ? rawKind : undefined;

		const label = typeof packJson?.label === "string" && packJson.label.trim() ? packJson.label.trim() : humanizePackId(id);
		const description = typeof packJson?.description === "string" ? packJson.description.trim() : "";
		const backends = normalizeBackends(packJson?.backends);

		const skillBackendsRaw =
			packJson?.skillBackends && typeof packJson.skillBackends === "object" && !Array.isArray(packJson.skillBackends)
				? (packJson.skillBackends as Record<string, unknown>)
				: {};

		const skillLayersRaw =
			packJson?.skillLayers && typeof packJson.skillLayers === "object" && !Array.isArray(packJson.skillLayers)
				? (packJson.skillLayers as Record<string, unknown>)
				: {};
		const functionalList = new Set(normalizeStringArray(packJson?.functionalSkills));
		const opinionatedList = new Set(normalizeStringArray(packJson?.opinionatedSkills));

		const defaultSkillLayer: SkillLayer =
			explicitKind === "opinionated"
				? "opinionated"
				: explicitKind === "functional"
					? "functional"
					: rulesContent || stance
						? "opinionated"
						: "functional";

		// Discover skills/<skill>/SKILL.md
		const skills: PackSkillMeta[] = [];
		const skillsDir = join(packDir, "skills");
		const skillEntries = await fs.readdir(skillsDir, { withFileTypes: true }).catch(() => []);
		for (const se of skillEntries) {
			if (se.name.startsWith(".")) continue;
			const sDir = join(skillsDir, se.name);
			let sIsDir = se.isDirectory();
			if (!sIsDir && se.isSymbolicLink?.()) {
				sIsDir = await fs
					.stat(sDir)
					.then((st) => st.isDirectory())
					.catch(() => false);
			}
			if (!sIsDir) continue;
			const md = await readTextIfExists(join(sDir, "SKILL.md"));
			if (md === null) continue;
			const parsed = parseSkillFrontmatter(md, se.name);
			const skillBackends = normalizeBackends(skillBackendsRaw[parsed.name] ?? skillBackendsRaw[se.name]);
			const explicitSkillLayer =
				normalizeSkillLayer(skillLayersRaw[parsed.name] ?? skillLayersRaw[se.name]) ??
				(functionalList.has(parsed.name) || functionalList.has(se.name)
					? "functional"
					: opinionatedList.has(parsed.name) || opinionatedList.has(se.name)
						? "opinionated"
						: undefined) ??
				parsed.layer ??
				defaultSkillLayer;
			skills.push({
				name: parsed.name,
				packId: id,
				packLabel: label,
				layer: explicitSkillLayer,
				description: parsed.description,
				dirPath: sDir,
				relSkillPath: `.agents/packs/${id}/skills/${se.name}/SKILL.md`,
				...(skillBackends ? { backends: skillBackends } : {}),
			});
		}
		skills.sort((a, b) => a.name.localeCompare(b.name));

		const hasFunctionalSkill = skills.some((s) => s.layer === "functional");
		const hasOpinionatedContent = Boolean(rulesContent || stance) || skills.some((s) => s.layer === "opinionated");
		const kind: PackKind =
			explicitKind ??
			(hasFunctionalSkill && hasOpinionatedContent ? "domain" : hasOpinionatedContent ? "opinionated" : "functional");

		packs.push({
			id,
			label,
			description,
			kind,
			defaultEnabled: Boolean(packJson?.defaultEnabled) || manifest.defaultPacks.includes(id),
			baseline: Boolean(packJson?.baseline),
			archived: Boolean(packJson?.archived),
			...(backends ? { backends } : {}),
			stance,
			rulesPath,
			rulesContent,
			skills,
		});
	}

	const orderMap = new Map(manifest.packOrder.map((id, idx) => [id, idx]));
	packs.sort((a, b) => {
		if (a.archived !== b.archived) return a.archived ? 1 : -1;
		const oa = orderMap.get(a.id);
		const ob = orderMap.get(b.id);
		if (oa !== undefined && ob !== undefined) return oa - ob;
		if (oa !== undefined) return -1;
		if (ob !== undefined) return 1;
		return a.label.localeCompare(b.label);
	});

	return { manifest, packs, baselineSkills };
}

export function packHasLayer(pack: PackDefinition, layer: SkillLayer): boolean {
	if (layer === "opinionated") {
		return Boolean(pack.rulesContent || pack.stance) || pack.skills.some((s) => s.layer === "opinionated");
	}
	return pack.skills.some((s) => s.layer === "functional");
}

export function packMatchesBackend(pack: PackDefinition, backend: AgentBackend): boolean {
	if (!pack.backends?.length) return true;
	return pack.backends.includes(backend);
}

export function skillMatchesBackend(skill: PackSkillMeta, backend: AgentBackend): boolean {
	if (!skill.backends?.length) return true;
	return skill.backends.includes(backend);
}

export function visibleSkillsForBackend(pack: PackDefinition, backend: AgentBackend): PackSkillMeta[] {
	return pack.skills.filter((s) => skillMatchesBackend(s, backend));
}

export function allPackSkills(catalog: PackCatalog, backend?: AgentBackend): PackSkillMeta[] {
	const out: PackSkillMeta[] = [];
	for (const pack of catalog.packs) {
		if (backend && !packMatchesBackend(pack, backend)) continue;
		for (const skill of backend ? visibleSkillsForBackend(pack, backend) : pack.skills) {
			out.push(skill);
		}
	}
	return out;
}

/** Merge vault `.agents/modes.json` label->skill rules with user catalog label->skill rules (catalog overrides per label). */
export function effectiveLabelSkillMap(
	packCatalog: PackCatalog,
	projectCatalog?: ProjectCatalogConfig | null,
): Record<string, LabelSkillMapping> {
	const merged: Record<string, LabelSkillMapping> = {};
	for (const [k, v] of Object.entries(packCatalog.manifest.labelSkills ?? {})) {
		const slug = normalizeLabelSlug(k);
		if (slug) merged[slug] = { functional: [...v.functional], opinionated: [...v.opinionated], ...(v.defaultMode ? { defaultMode: v.defaultMode } : {}) };
	}
	for (const [k, v] of Object.entries(projectCatalog?.labelSkills ?? {})) {
		const slug = normalizeLabelSlug(k);
		if (slug) merged[slug] = { functional: [...v.functional], opinionated: [...v.opinionated], ...(v.defaultMode ? { defaultMode: v.defaultMode } : {}) };
	}
	return merged;
}

export function effectiveVaultDefaults(catalog: PackCatalog, savedDefaults?: ModeDefaults | null): ModeDefaults {
	if (savedDefaults) {
		const validIds = new Set(catalog.packs.map((p) => p.id));
		return {
			mode: savedDefaults.mode,
			enabledPacks: savedDefaults.enabledPacks.filter((id) => validIds.has(id)),
			disabledSkills: Object.fromEntries(
				Object.entries(savedDefaults.disabledSkills).filter(([id]) => validIds.has(id)),
			),
			...(savedDefaults.enabledSkills?.length ? { enabledSkills: [...savedDefaults.enabledSkills] } : {}),
			...(savedDefaults.excludedSkills?.length ? { excludedSkills: [...savedDefaults.excludedSkills] } : {}),
		};
	}
	const defaultPacks = catalog.packs
		.filter((p) => !p.baseline && !p.archived && (p.defaultEnabled || catalog.manifest.defaultPacks.includes(p.id)))
		.map((p) => p.id);
	return {
		mode: catalog.manifest.defaultMode,
		enabledPacks: defaultPacks,
		disabledSkills: {},
	};
}

/** Expand a list of pack IDs or skill names/refs ("pack/skill" or "skill") against the catalog for a specific layer. */
function expandRefsForLayer(
	catalog: PackCatalog,
	refs: ReadonlyArray<string>,
	layer: SkillLayer,
): { skillNames: Set<string>; rulePackIds: Set<string> } {
	const skillNames = new Set<string>();
	const rulePackIds = new Set<string>();
	const packById = new Map(catalog.packs.map((p) => [p.id.toLowerCase(), p]));

	for (const raw of refs) {
		const token = raw.trim();
		if (!token) continue;
		const lower = token.toLowerCase();

		// 1. Exact pack ID match -> include all skills of this layer in that pack (+ opinionated rules if opinionated)
		const pack = packById.get(lower);
		if (pack) {
			for (const s of pack.skills) {
				if (s.layer === layer) skillNames.add(s.name);
			}
			if (layer === "opinionated" && (pack.rulesContent || pack.stance)) {
				rulePackIds.add(pack.id);
			}
			continue;
		}

		// 2. "packId/skillName" match
		const slash = token.indexOf("/");
		if (slash !== -1) {
			const pid = token.slice(0, slash).trim().toLowerCase();
			const sname = token.slice(slash + 1).trim().toLowerCase();
			const p = packById.get(pid);
			if (p) {
				if (sname === "rules" && layer === "opinionated" && (p.rulesContent || p.stance)) {
					rulePackIds.add(p.id);
				} else {
					const found = p.skills.find((s) => s.name.toLowerCase() === sname && s.layer === layer);
					if (found) skillNames.add(found.name);
				}
			}
			continue;
		}

		// 3. Direct skill name match across all packs
		for (const p of catalog.packs) {
			const found = p.skills.find((s) => s.name.toLowerCase() === lower && s.layer === layer);
			if (found) {
				skillNames.add(found.name);
				break;
			}
		}
	}
	return { skillNames, rulePackIds };
}

/**
 * Computes a project's automatic TabModeState + per-skill provenance from:
 * 1. Composable project labels -> union of labelSkills (from `.agents/modes.json` + `ProjectCatalogConfig.labelSkills`)
 * 2. Per-project overrides (`ProjectCatalogConfig.projectSkills` + note frontmatter `agent-*`)
 * 3. Vault defaults when a project has no labels or overrides.
 */
export function resolveProjectTabModeState(opts: {
	catalog: PackCatalog;
	projectKey: string | null | undefined;
	projectCatalog?: ProjectCatalogConfig | null;
	projectFrontmatter?: ProjectModeFrontmatter | null;
	savedDefaults?: ModeDefaults | null;
	backend?: AgentBackend;
}): { state: TabModeState; labels: string[]; provenance: Map<string, SkillProvenance>; hasProjectProfile: boolean } {
	const { catalog, projectKey, projectCatalog, projectFrontmatter, savedDefaults } = opts;
	const provenance = new Map<string, SkillProvenance>();

	for (const baseSkill of catalog.baselineSkills) {
		provenance.set(baseSkill.name, { source: "baseline", labels: [], selected: true, active: true });
	}

	const labels = projectKey && projectCatalog
		? normalizeLabelList([...projectLabelsOf(projectKey, projectCatalog), ...(projectFrontmatter?.labels ?? [])])
		: normalizeLabelList(projectFrontmatter?.labels ?? []);

	const override: ProjectSkillOverride | null =
		projectKey && projectCatalog ? projectSkillOverrideOf(projectKey, projectCatalog) : null;

	const labelMap = effectiveLabelSkillMap(catalog, projectCatalog);
	const matchedLabelRules = labels.map((l) => ({ label: l, rule: labelMap[l] })).filter((x) => Boolean(x.rule));

	const hasProjectProfile = Boolean(
		matchedLabelRules.length > 0 ||
		override ||
		projectFrontmatter?.mode ||
		projectFrontmatter?.packs?.length ||
		projectFrontmatter?.addFunctional?.length ||
		projectFrontmatter?.removeFunctional?.length ||
		projectFrontmatter?.addOpinionated?.length ||
		projectFrontmatter?.removeOpinionated?.length,
	);

	// No project labels, overrides, or frontmatter -> fall back cleanly to vault defaults.
	if (!hasProjectProfile) {
		const seeded = seedTabModeState(catalog, savedDefaults, projectFrontmatter);
		populateProvenanceFromState(provenance, catalog, seeded, "default", opts.backend);
		return { state: seeded, labels, provenance, hasProjectProfile: false };
	}

	const funcSkills = new Set<string>();
	const opinSkills = new Set<string>();
	const opinRulePacks = new Set<string>();
	const skillLabels = new Map<string, Set<string>>();

	const recordLabel = (skillName: string, label: string) => {
		let set = skillLabels.get(skillName);
		if (!set) {
			set = new Set();
			skillLabels.set(skillName, set);
		}
		set.add(label);
	};

	let labelDefaultMode: AgentModeKind | undefined;
	for (const { label, rule } of matchedLabelRules) {
		if (!rule) continue;
		if (rule.defaultMode === "opinionated") labelDefaultMode = "opinionated";
		const f = expandRefsForLayer(catalog, rule.functional, "functional");
		for (const s of f.skillNames) {
			funcSkills.add(s);
			recordLabel(s, label);
		}
		const o = expandRefsForLayer(catalog, rule.opinionated, "opinionated");
		for (const s of o.skillNames) {
			opinSkills.add(s);
			recordLabel(s, label);
		}
		for (const pid of o.rulePackIds) opinRulePacks.add(pid);
	}

	const projectAddedSkills = new Set<string>();

	// Legacy/explicit frontmatter `agent-packs` applies both layers present in each named pack.
	if (projectFrontmatter?.packs?.length) {
		const fmF = expandRefsForLayer(catalog, projectFrontmatter.packs, "functional");
		const fmO = expandRefsForLayer(catalog, projectFrontmatter.packs, "opinionated");
		for (const s of fmF.skillNames) {
			funcSkills.add(s);
			projectAddedSkills.add(s);
		}
		for (const s of fmO.skillNames) {
			opinSkills.add(s);
			projectAddedSkills.add(s);
		}
		for (const pid of fmO.rulePackIds) opinRulePacks.add(pid);
	}

	// Frontmatter + catalog per-project add/remove overrides
	const applyOverride = (ov: ProjectSkillOverride | ProjectModeFrontmatter | null | undefined) => {
		if (!ov) return;
		if (ov.addFunctional?.length) {
			const added = expandRefsForLayer(catalog, ov.addFunctional, "functional");
			for (const s of added.skillNames) {
				funcSkills.add(s);
				projectAddedSkills.add(s);
			}
		}
		if (ov.removeFunctional?.length) {
			const removed = expandRefsForLayer(catalog, ov.removeFunctional, "functional");
			for (const s of removed.skillNames) funcSkills.delete(s);
		}
		if (ov.addOpinionated?.length) {
			const added = expandRefsForLayer(catalog, ov.addOpinionated, "opinionated");
			for (const s of added.skillNames) {
				opinSkills.add(s);
				projectAddedSkills.add(s);
			}
			for (const pid of added.rulePackIds) opinRulePacks.add(pid);
		}
		if (ov.removeOpinionated?.length) {
			const removed = expandRefsForLayer(catalog, ov.removeOpinionated, "opinionated");
			for (const s of removed.skillNames) opinSkills.delete(s);
			for (const pid of removed.rulePackIds) opinRulePacks.delete(pid);
		}
	};
	applyOverride(projectFrontmatter);
	applyOverride(override);

	const vaultBase = effectiveVaultDefaults(catalog, savedDefaults);
	let mode: AgentModeKind = override?.mode ?? projectFrontmatter?.mode ?? labelDefaultMode ?? vaultBase.mode;
	if (!override?.mode && !projectFrontmatter?.mode && !labelDefaultMode && projectFrontmatter?.packs?.length) {
		const hasOpin = opinSkills.size > 0 || opinRulePacks.size > 0;
		const hasFunc = funcSkills.size > 0;
		if (hasOpin && !hasFunc) mode = "opinionated";
	}

	// Compact into TabModeState: enable whole packs when all/rules are active, or use disabledSkills/enabledSkills cleanly.
	const enabledPacks: string[] = [];
	const disabledSkills: Record<string, string[]> = {};
	const enabledSkills: string[] = [];

	for (const pack of catalog.packs) {
		if (pack.baseline) continue;
		const packFunc = pack.skills.filter((s) => s.layer === "functional");
		const packOpin = pack.skills.filter((s) => s.layer === "opinionated");
		const wantedInPack = pack.skills.filter((s) => (s.layer === "functional" ? funcSkills.has(s.name) : opinSkills.has(s.name)));
		const wantsRules = opinRulePacks.has(pack.id);

		if (!wantedInPack.length && !wantsRules) continue;

		const allFuncWanted = packFunc.length > 0 && packFunc.every((s) => funcSkills.has(s.name));
		const allOpinWanted = packOpin.length > 0 && packOpin.every((s) => opinSkills.has(s.name));

		if (wantsRules || (allFuncWanted && (packOpin.length === 0 || allOpinWanted)) || (packFunc.length === 0 && allOpinWanted)) {
			enabledPacks.push(pack.id);
			const off = pack.skills.filter((s) => !(s.layer === "functional" ? funcSkills.has(s.name) : opinSkills.has(s.name))).map((s) => s.name);
			if (off.length) disabledSkills[pack.id] = off;
		} else {
			for (const s of wantedInPack) enabledSkills.push(s.name);
		}
	}

	const state: TabModeState = {
		mode,
		enabledPacks,
		disabledSkills,
		...(enabledSkills.length ? { enabledSkills } : {}),
		manualOverride: false,
	};

	for (const pack of catalog.packs) {
		for (const s of pack.skills) {
			const selected = s.layer === "functional" ? funcSkills.has(s.name) : opinSkills.has(s.name);
			const active = selected && (s.layer === "functional" || mode === "opinionated");
			const fromLabels = [...(skillLabels.get(s.name) ?? [])].sort();
			const source: SkillProvenanceSource = !selected
				? "off"
				: projectAddedSkills.has(s.name) && fromLabels.length === 0
					? "project"
					: fromLabels.length > 0
						? "label"
						: "project";
			provenance.set(s.name, { source, labels: fromLabels, selected, active });
		}
	}

	return { state, labels, provenance, hasProjectProfile: true };
}

function populateProvenanceFromState(
	provenance: Map<string, SkillProvenance>,
	catalog: PackCatalog,
	state: TabModeState,
	defaultSource: SkillProvenanceSource,
	backend?: AgentBackend,
): void {
	for (const pack of catalog.packs) {
		if (backend && !packMatchesBackend(pack, backend)) continue;
		const packOn = pack.baseline || state.enabledPacks.includes(pack.id);
		const disabled = new Set(state.disabledSkills[pack.id] ?? []);
		const explicitOn = new Set(state.enabledSkills ?? []);
		const explicitOff = new Set(state.excludedSkills ?? []);
		for (const s of pack.skills) {
			if (backend && !skillMatchesBackend(s, backend)) continue;
			const selected =
				!explicitOff.has(s.name) &&
				((packOn && !disabled.has(s.name)) || explicitOn.has(s.name) || explicitOn.has(`${pack.id}/${s.name}`));
			const active = selected && (s.layer === "functional" || state.mode === "opinionated");
			provenance.set(s.name, {
				source: pack.baseline ? "baseline" : selected ? defaultSource : "off",
				labels: [],
				selected,
				active,
			});
		}
	}
}

/** Computes a per-project override diff between a tab's current state and the project's label-derived baseline. */
export function computeProjectSkillOverride(opts: {
	catalog: PackCatalog;
	tabState: TabModeState;
	projectKey: string;
	projectCatalog: ProjectCatalogConfig;
	projectFrontmatter?: ProjectModeFrontmatter | null;
}): ProjectSkillOverride | null {
	const { catalog, tabState, projectKey, projectCatalog, projectFrontmatter } = opts;
	// Compute what the project gets from labels alone (without existing projectSkills override).
	const catalogWithoutOverride: ProjectCatalogConfig = {
		...projectCatalog,
		projectSkills: {},
	};
	const base = resolveProjectTabModeState({
		catalog,
		projectKey,
		projectCatalog: catalogWithoutOverride,
		projectFrontmatter: projectFrontmatter ? { labels: projectFrontmatter.labels } : null,
	});

	const baseSelectedFunc = new Set<string>();
	const baseSelectedOpin = new Set<string>();
	const baseRulePacks = new Set<string>();
	for (const pack of catalog.packs) {
		if (pack.baseline) continue;
		const packOn = base.state.enabledPacks.includes(pack.id);
		const disabled = new Set(base.state.disabledSkills[pack.id] ?? []);
		const explicitOn = new Set(base.state.enabledSkills ?? []);
		const explicitOff = new Set(base.state.excludedSkills ?? []);
		if (packOn && (pack.rulesContent || pack.stance)) baseRulePacks.add(pack.id);
		for (const s of pack.skills) {
			const sel = !explicitOff.has(s.name) && ((packOn && !disabled.has(s.name)) || explicitOn.has(s.name));
			if (sel) {
				if (s.layer === "functional") baseSelectedFunc.add(s.name);
				else baseSelectedOpin.add(s.name);
			}
		}
	}

	const tabSelectedFunc = new Set<string>();
	const tabSelectedOpin = new Set<string>();
	const tabRulePacks = new Set<string>();
	for (const pack of catalog.packs) {
		if (pack.baseline) continue;
		const packOn = tabState.enabledPacks.includes(pack.id);
		const disabled = new Set(tabState.disabledSkills[pack.id] ?? []);
		const explicitOn = new Set(tabState.enabledSkills ?? []);
		const explicitOff = new Set(tabState.excludedSkills ?? []);
		if (packOn && (pack.rulesContent || pack.stance)) tabRulePacks.add(pack.id);
		for (const s of pack.skills) {
			const sel = !explicitOff.has(s.name) && ((packOn && !disabled.has(s.name)) || explicitOn.has(s.name));
			if (sel) {
				if (s.layer === "functional") tabSelectedFunc.add(s.name);
				else tabSelectedOpin.add(s.name);
			}
		}
	}

	const addFunctional = [...tabSelectedFunc].filter((s) => !baseSelectedFunc.has(s)).sort();
	const removeFunctional = [...baseSelectedFunc].filter((s) => !tabSelectedFunc.has(s)).sort();
	const addOpinionated = [
		...[...tabSelectedOpin].filter((s) => !baseSelectedOpin.has(s)),
		...[...tabRulePacks].filter((pid) => !baseRulePacks.has(pid)).map((pid) => `${pid}/rules`),
	].sort();
	const removeOpinionated = [
		...[...baseSelectedOpin].filter((s) => !tabSelectedOpin.has(s)),
		...[...baseRulePacks].filter((pid) => !tabRulePacks.has(pid)).map((pid) => `${pid}/rules`),
	].sort();

	const modeDiff = tabState.mode !== base.state.mode ? tabState.mode : undefined;
	if (!modeDiff && !addFunctional.length && !removeFunctional.length && !addOpinionated.length && !removeOpinionated.length) {
		return null;
	}
	return {
		...(modeDiff ? { mode: modeDiff } : {}),
		...(addFunctional.length ? { addFunctional } : {}),
		...(removeFunctional.length ? { removeFunctional } : {}),
		...(addOpinionated.length ? { addOpinionated } : {}),
		...(removeOpinionated.length ? { removeOpinionated } : {}),
	};
}

/** Computes initial TabModeState using precedence: Project frontmatter -> Vault defaults -> functional. */
export function seedTabModeState(
	catalog: PackCatalog,
	savedDefaults?: ModeDefaults | null,
	projectFrontmatter?: ProjectModeFrontmatter | null,
): TabModeState {
	const base = effectiveVaultDefaults(catalog, savedDefaults);
	const validIds = new Set(catalog.packs.map((p) => p.id));
	if (!projectFrontmatter) {
		return {
			mode: base.mode,
			enabledPacks: [...base.enabledPacks],
			disabledSkills: cloneDisabledSkills(base.disabledSkills),
			...(base.enabledSkills?.length ? { enabledSkills: [...base.enabledSkills] } : {}),
			...(base.excludedSkills?.length ? { excludedSkills: [...base.excludedSkills] } : {}),
			manualOverride: false,
		};
	}

	const packs = projectFrontmatter.packs
		? projectFrontmatter.packs.filter((id) => validIds.has(id))
		: [...base.enabledPacks];

	// If frontmatter lists any opinionated pack without an explicit agent-mode, imply opinionated mode.
	let mode: AgentModeKind = projectFrontmatter.mode ?? base.mode;
	if (!projectFrontmatter.mode && projectFrontmatter.packs?.length) {
		const hasOpinionated = packs.some((id) => {
			const p = catalog.packs.find((item) => item.id === id);
			return p ? p.kind === "opinionated" || (p.kind === "domain" && !packHasLayer(p, "functional") && packHasLayer(p, "opinionated")) : false;
		});
		if (hasOpinionated) mode = "opinionated";
	}

	return {
		mode,
		enabledPacks: packs,
		disabledSkills: cloneDisabledSkills(base.disabledSkills),
		...(base.enabledSkills?.length ? { enabledSkills: [...base.enabledSkills] } : {}),
		...(base.excludedSkills?.length ? { excludedSkills: [...base.excludedSkills] } : {}),
		manualOverride: false,
	};
}

function cloneDisabledSkills(map: Record<string, string[]>): Record<string, string[]> {
	const out: Record<string, string[]> = {};
	for (const [k, v] of Object.entries(map)) {
		if (v.length) out[k] = [...v];
	}
	return out;
}

export function cloneTabModeState(state: TabModeState): TabModeState {
	return {
		mode: state.mode,
		enabledPacks: [...state.enabledPacks],
		disabledSkills: cloneDisabledSkills(state.disabledSkills),
		...(state.enabledSkills?.length ? { enabledSkills: [...state.enabledSkills] } : {}),
		...(state.excludedSkills?.length ? { excludedSkills: [...state.excludedSkills] } : {}),
		manualOverride: state.manualOverride,
	};
}

export function modeStatesEqual(
	a: Pick<TabModeState, "mode" | "enabledPacks" | "disabledSkills" | "enabledSkills" | "excludedSkills">,
	b: Pick<TabModeState, "mode" | "enabledPacks" | "disabledSkills" | "enabledSkills" | "excludedSkills">,
): boolean {
	if (a.mode !== b.mode) return false;
	const eqList = (x?: string[], y?: string[]): boolean => {
		const ax = [...new Set(x ?? [])].sort();
		const by = [...new Set(y ?? [])].sort();
		return ax.length === by.length && ax.every((v, i) => v === by[i]);
	};
	if (!eqList(a.enabledPacks, b.enabledPacks)) return false;
	if (!eqList(a.enabledSkills, b.enabledSkills)) return false;
	if (!eqList(a.excludedSkills, b.excludedSkills)) return false;
	const aKeys = Object.keys(a.disabledSkills).filter((k) => (a.disabledSkills[k]?.length ?? 0) > 0).sort();
	const bKeys = Object.keys(b.disabledSkills).filter((k) => (b.disabledSkills[k]?.length ?? 0) > 0).sort();
	if (aKeys.length !== bKeys.length || aKeys.some((k, i) => k !== bKeys[i])) return false;
	for (const k of aKeys) {
		if (!eqList(a.disabledSkills[k], b.disabledSkills[k])) return false;
	}
	return true;
}

/** Check whether a specific skill is selected in `state` (ignoring the mode gate). */
export function isSkillSelectedInState(pack: PackDefinition, skill: PackSkillMeta, state: TabModeState): boolean {
	if (pack.baseline) return true;
	if (state.excludedSkills?.includes(skill.name)) return false;
	const packSelected = state.enabledPacks.includes(pack.id);
	const disabled = state.disabledSkills[pack.id] ?? [];
	if (packSelected && !disabled.includes(skill.name)) return true;
	if (state.enabledSkills?.includes(skill.name) || state.enabledSkills?.includes(`${pack.id}/${skill.name}`)) return true;
	return false;
}

/** Check whether a specific skill is actively loaded at runtime (respecting Functional vs Opinionated mode gate). */
export function isSkillActiveInState(pack: PackDefinition, skill: PackSkillMeta, state: TabModeState): boolean {
	if (!isSkillSelectedInState(pack, skill, state)) return false;
	if (skill.layer === "opinionated" && state.mode !== "opinionated") return false;
	return true;
}

/** Sticky mode switch: remembers checked opinionated packs/skills across Functional <-> Opinionated flips. */
export function setTabMode(
	state: TabModeState,
	mode: AgentModeKind,
	catalog: PackCatalog,
	savedDefaults?: ModeDefaults | null,
	opts?: { skipFallback?: boolean },
): TabModeState {
	const next = cloneTabModeState(state);
	next.mode = mode;
	next.manualOverride = true;

	if (mode === "opinionated" && !opts?.skipFallback) {
		const hasAnyOpinionatedSelected =
			next.enabledPacks.some((id) => {
				const p = catalog.packs.find((item) => item.id === id);
				return p ? packHasLayer(p, "opinionated") : false;
			}) ||
			(next.enabledSkills ?? []).some((name) =>
				catalog.packs.some((p) => p.skills.some((s) => (s.name === name || `${p.id}/${s.name}` === name) && s.layer === "opinionated")),
			);
		// Only seed fallback opinionated packs when the tab has zero packs/skills configured at all (unscoped vault usage).
		const hasAnySelection = next.enabledPacks.length > 0 || (next.enabledSkills?.length ?? 0) > 0;
		if (!hasAnyOpinionatedSelected && !hasAnySelection) {
			const defaults = effectiveVaultDefaults(catalog, savedDefaults);
			const defaultOpinionated = defaults.enabledPacks.filter((id) => {
				const p = catalog.packs.find((item) => item.id === id);
				return p ? packHasLayer(p, "opinionated") : false;
			});
			const fallback = defaultOpinionated.length
				? defaultOpinionated
				: catalog.packs
						.filter((p) => !p.archived && !p.baseline && p.kind === "opinionated")
						.map((p) => p.id);
			if (fallback.length) next.enabledPacks = [...new Set([...next.enabledPacks, ...fallback])];
		}
	}
	return next;
}

/** Toggles a pack. Enabling a pure-opinionated pack while Functional auto-flips the tab to Opinionated. */
export function togglePackInState(
	state: TabModeState,
	packId: string,
	catalog: PackCatalog,
	forceEnabled?: boolean,
): TabModeState {
	const pack = catalog.packs.find((p) => p.id === packId);
	if (!pack || pack.baseline) return state;

	const next = cloneTabModeState(state);
	next.manualOverride = true;

	const pureOpinionated = packHasLayer(pack, "opinionated") && !packHasLayer(pack, "functional");
	const currentlyOn = next.enabledPacks.includes(packId);
	const effectiveOn = pureOpinionated ? next.mode === "opinionated" && currentlyOn : currentlyOn;
	const target = forceEnabled !== undefined ? forceEnabled : !effectiveOn;

	const packSkillNames = new Set(pack.skills.map((s) => s.name));

	if (target) {
		if (!next.enabledPacks.includes(packId)) next.enabledPacks.push(packId);
		if (pureOpinionated) next.mode = "opinionated";
		// Re-enable all skills in this pack when turning the whole pack on.
		delete next.disabledSkills[packId];
		if (next.excludedSkills?.length) {
			next.excludedSkills = next.excludedSkills.filter((n) => !packSkillNames.has(n));
			if (!next.excludedSkills.length) delete next.excludedSkills;
		}
		if (next.enabledSkills?.length) {
			next.enabledSkills = next.enabledSkills.filter((n) => !packSkillNames.has(n) && !n.startsWith(`${packId}/`));
			if (!next.enabledSkills.length) delete next.enabledSkills;
		}
	} else {
		next.enabledPacks = next.enabledPacks.filter((id) => id !== packId);
		delete next.disabledSkills[packId];
		if (next.enabledSkills?.length) {
			next.enabledSkills = next.enabledSkills.filter((n) => !packSkillNames.has(n) && !n.startsWith(`${packId}/`));
			if (!next.enabledSkills.length) delete next.enabledSkills;
		}
	}
	return next;
}

/** Toggles an individual skill inside a pack. Enabling an opinionated skill auto-flips the tab to Opinionated. */
export function toggleSkillInState(
	state: TabModeState,
	packId: string,
	skillName: string,
	catalog: PackCatalog,
	backend: AgentBackend,
	forceEnabled?: boolean,
): TabModeState {
	const pack = catalog.packs.find((p) => p.id === packId);
	if (!pack) return state;

	const visible = visibleSkillsForBackend(pack, backend);
	const skill = visible.find((s) => s.name === skillName);
	if (!skill) return state;

	const next = cloneTabModeState(state);
	next.manualOverride = true;

	const currentlyActive = isSkillActiveInState(pack, skill, next);
	const target = forceEnabled !== undefined ? forceEnabled : !currentlyActive;

	const packSelected = next.enabledPacks.includes(packId);
	const disabled = new Set(next.disabledSkills[packId] ?? []);
	const explicitOn = new Set(next.enabledSkills ?? []);
	const explicitOff = new Set(next.excludedSkills ?? []);

	if (target) {
		explicitOff.delete(skillName);
		if (skill.layer === "opinionated") next.mode = "opinionated";
		if (packSelected) {
			disabled.delete(skillName);
		} else {
			explicitOn.add(skillName);
		}
	} else {
		explicitOn.delete(skillName);
		explicitOn.delete(`${packId}/${skillName}`);
		if (packSelected) {
			disabled.add(skillName);
			const anyLeft = visible.some((s) => !disabled.has(s.name));
			if (!anyLeft && !pack.baseline && !pack.rulesContent && !pack.stance) {
				next.enabledPacks = next.enabledPacks.filter((id) => id !== packId);
				disabled.clear();
			}
		} else {
			explicitOff.add(skillName);
		}
	}

	if (disabled.size) next.disabledSkills[packId] = [...disabled];
	else delete next.disabledSkills[packId];
	if (explicitOn.size) next.enabledSkills = [...explicitOn];
	else delete next.enabledSkills;
	if (explicitOff.size) next.excludedSkills = [...explicitOff];
	else delete next.excludedSkills;

	return next;
}

/** Resolves the active packs, skills, Pi `--skill` dirs, and system prompt injection for a tab + backend. */
export function resolveModeRuntime(
	catalog: PackCatalog,
	state: TabModeState,
	backend: AgentBackend,
): ResolvedModeRuntime {
	const activePacks: PackDefinition[] = [];
	const activeOpinionatedPacks: PackDefinition[] = [];
	const activeToolPacks: PackDefinition[] = [];
	const activeSkills: PackSkillMeta[] = [];
	const skillDirs: string[] = [];

	const seenSkillNames = new Set<string>();

	for (const pack of catalog.packs) {
		if (!packMatchesBackend(pack, backend)) continue;
		const visible = visibleSkillsForBackend(pack, backend);
		const packSelected = pack.baseline || state.enabledPacks.includes(pack.id);

		const packActiveFunc: PackSkillMeta[] = [];
		const packActiveOpin: PackSkillMeta[] = [];

		for (const skill of visible) {
			if (!isSkillActiveInState(pack, skill, state)) continue;
			if (seenSkillNames.has(skill.name)) continue;
			seenSkillNames.add(skill.name);
			activeSkills.push(skill);
			skillDirs.push(skill.dirPath);
			if (skill.layer === "opinionated") packActiveOpin.push(skill);
			else packActiveFunc.push(skill);
		}

		const hasRules = Boolean(pack.rulesContent || pack.stance);
		const rulesActive =
			state.mode === "opinionated" &&
			hasRules &&
			(packSelected || packActiveOpin.length > 0);

		const packIsActive = pack.baseline || packActiveFunc.length > 0 || packActiveOpin.length > 0 || rulesActive;
		if (!packIsActive) continue;

		activePacks.push(pack);
		if (rulesActive || packActiveOpin.length > 0) activeOpinionatedPacks.push(pack);
		if (!pack.baseline && packActiveFunc.length > 0) activeToolPacks.push(pack);
	}

	const promptParts: string[] = [];
	if (state.mode === "opinionated") {
		const rulesBlocks: string[] = [];
		if (catalog.manifest.opinionatedStance) {
			rulesBlocks.push(catalog.manifest.opinionatedStance);
		}
		for (const pack of activeOpinionatedPacks) {
			const pieces: string[] = [];
			if (pack.stance) pieces.push(pack.stance);
			if (pack.rulesContent) pieces.push(pack.rulesContent);
			if (pieces.length) {
				rulesBlocks.push(`### Pack: ${pack.label} (${pack.id})\n\n${pieces.join("\n\n")}`);
			}
		}
		if (rulesBlocks.length) {
			promptParts.push(
				`<opinionated-mode packs="${activeOpinionatedPacks.map((p) => p.id).join(",")}">\n` +
					`Opinionated mode is active for this session. Follow the active pack rules and stances below.\n\n` +
					`${rulesBlocks.join("\n\n---\n\n")}\n</opinionated-mode>`,
			);
		}
	}

	// Agy ACP does not auto-discover `.agents/packs/`; expose active pack skills progressively in the prompt
	// with exact vault-relative SKILL.md paths so Agy reads them on demand just like native skills.
	if (backend === "acp" && activeSkills.length > 0) {
		const lines = activeSkills.map((s) =>
			s.description ? `- **${s.name}** (\`${s.relSkillPath}\`): ${s.description}` : `- **${s.name}** (\`${s.relSkillPath}\`)`,
		);
		promptParts.push(
			`<active-pack-skills>\n` +
				`The following vault pack skills are active for this tab. When a task matches one, read its \`SKILL.md\` via \`read_file\` before proceeding:\n` +
				`${lines.join("\n")}\n</active-pack-skills>`,
		);
	}

	const signature = JSON.stringify({
		mode: state.mode,
		backend,
		packs: activePacks.map((p) => p.id),
		skills: activeSkills.map((s) => s.name),
	});

	return {
		mode: state.mode,
		backend,
		activePacks,
		activeOpinionatedPacks,
		activeToolPacks,
		activeSkills,
		skillDirs,
		systemPromptSection: promptParts.join("\n\n"),
		signature,
	};
}

/**
 * Formats a compact turn-delta block for Agy ACP when the user changes mode/packs mid-session.
 */
export function formatModeDeltaBlock(resolved: ResolvedModeRuntime): string {
	const lines: string[] = [
		`Mode is now: ${resolved.mode === "opinionated" ? "Opinionated (contentful ideas, taste & choices)" : "Agnostic (purely functional)"}`,
		"This update replaces any earlier <opinionated-mode> and <active-pack-skills> blocks for this tab. Only the packs and skills listed below are currently active; treat any previously listed pack rules or skills omitted here as OFF and do not use them.",
	];
	if (resolved.mode === "functional") {
		lines.push("All opinionated pack rules, stances, and opinionated skills are now OFF. Follow strictly agnostic functional vault rules.");
	}
	if (resolved.activeOpinionatedPacks.length) {
		lines.push(`Active opinionated packs: ${resolved.activeOpinionatedPacks.map((p) => p.label).join(", ")}`);
	} else if (resolved.mode === "opinionated") {
		lines.push("Active opinionated packs: none.");
	}
	if (resolved.activeToolPacks.length) {
		lines.push(`Active tool packs: ${resolved.activeToolPacks.map((p) => p.label).join(", ")}`);
	} else {
		lines.push("Active tool packs: none.");
	}
	if (resolved.systemPromptSection) {
		lines.push("", resolved.systemPromptSection);
	} else if (resolved.activeSkills.length === 0) {
		lines.push("Active pack skills: none.");
	}
	return `<agent-mode-update>\n${lines.join("\n")}\n</agent-mode-update>`;
}

/** Converts active pack skills into slash commands so `/` completion on Agy includes active pack skills too. */
export function packSkillsAsSlashCommands(resolved: ResolvedModeRuntime): SlashCommand[] {
	return resolved.activeSkills.map((s) => ({
		name: s.name,
		description: s.description || `Pack skill (${s.relSkillPath})`,
		source: "skill",
	}));
}

export type ModeCommandAction =
	| { kind: "open" }
	| { kind: "status" }
	| { kind: "set_mode"; mode: AgentModeKind }
	| { kind: "toggle_pack"; packId: string; enabled?: boolean }
	| { kind: "toggle_skill"; packId: string; skillName: string; enabled?: boolean }
	| { kind: "error"; message: string };

/** Parses `/mode` arguments: `/mode`, `/mode functional|opinionated`, `/mode +epistemic`, `/mode -life`, `/mode +formal-logic`, `/mode status`. */
export function parseModeCommand(rawArgs: string, catalog: PackCatalog): ModeCommandAction {
	const arg = rawArgs.trim();
	if (!arg) return { kind: "open" };
	const lower = arg.toLowerCase();
	if (lower === "status" || lower === "info") return { kind: "status" };

	const directMode = normalizeModeKind(lower);
	if (directMode) return { kind: "set_mode", mode: directMode };

	let enabled: boolean | undefined;
	let token = lower;
	if (token.startsWith("+")) {
		enabled = true;
		token = token.slice(1).trim();
	} else if (token.startsWith("-")) {
		enabled = false;
		token = token.slice(1).trim();
	}

	const matched =
		catalog.packs.find((p) => p.id.toLowerCase() === token) ??
		catalog.packs.find((p) => p.label.toLowerCase() === token) ??
		catalog.packs.find((p) => p.id.toLowerCase().startsWith(token) && token.length >= 2);
	if (matched) {
		if (matched.baseline) return { kind: "error", message: `${matched.label} is a baseline pack and stays active.` };
		return { kind: "toggle_pack", packId: matched.id, enabled };
	}

	for (const pack of catalog.packs) {
		const skill = pack.skills.find((s) => s.name.toLowerCase() === token);
		if (skill) {
			return { kind: "toggle_skill", packId: pack.id, skillName: skill.name, enabled };
		}
	}

	const available = catalog.packs.filter((p) => !p.baseline && !p.archived).map((p) => p.id);
	return {
		kind: "error",
		message: available.length
			? `Unknown mode, pack, or skill "${arg}". Try agnostic (functional), opinionated, or: ${available.join(", ")}.`
			: `Unknown mode "${arg}". Try agnostic (functional) or opinionated.`,
	};
}

/** Compact pill state for the composer footer (calm: icon alone when baseline Agnostic, icon + active skill count when active). */
export function describeModePill(resolved: ResolvedModeRuntime, pending: boolean): {
	opinionated: boolean;
	count: number;
	label: string;
	tooltip: string;
} {
	const nonBaseline = resolved.activePacks.filter((p) => !p.baseline);
	const count = nonBaseline.length;
	const opinionated = resolved.mode === "opinionated";
	const packNames = nonBaseline.map((p) => p.label).join(", ");
	const modeLabel = opinionated ? "Opinionated" : "Agnostic";
	const detail = packNames
		? `${packNames} (${resolved.activeSkills.length} ${resolved.activeSkills.length === 1 ? "skill" : "skills"})`
		: "Baseline only";
	const baseTooltip = `Mode: ${modeLabel} · ${detail}`;
	const tooltip = pending ? `${baseTooltip} (syncs on send)` : baseTooltip;
	const label = count > 0 ? `${count}${pending ? "·" : ""}` : pending ? "·" : "";
	return { opinionated, count, label, tooltip };
}
