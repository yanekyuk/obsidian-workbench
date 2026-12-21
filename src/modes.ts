import { promises as fs } from "fs";
import { join } from "path";
import type { AgentBackend } from "./rpc/AgentClient";
import type { SlashCommand } from "./rpc/types";

export type AgentModeKind = "functional" | "opinionated";
export type PackKind = "functional" | "opinionated";

export interface PackSkillMeta {
	name: string;
	description: string;
	/** Absolute directory containing SKILL.md (passed to Pi via --skill). */
	dirPath: string;
	/** Vault-relative path to SKILL.md (e.g. ".agents/packs/tools/skills/daily-notes/SKILL.md"). */
	relSkillPath: string;
	backends?: AgentBackend[];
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
}

export interface PackCatalog {
	manifest: ModesManifest;
	packs: PackDefinition[];
}

export interface TabModeState {
	mode: AgentModeKind;
	enabledPacks: string[];
	disabledSkills: Record<string, string[]>;
	manualOverride: boolean;
}

export interface ModeDefaults {
	mode: AgentModeKind;
	enabledPacks: string[];
	disabledSkills: Record<string, string[]>;
}

export interface ProjectModeFrontmatter {
	mode?: AgentModeKind;
	packs?: string[];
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
};

export const DEFAULT_TAB_MODE_STATE: TabModeState = {
	mode: "functional",
	enabledPacks: [],
	disabledSkills: {},
	manualOverride: false,
};

export function emptyPackCatalog(): PackCatalog {
	return {
		manifest: { ...DEFAULT_MODES_MANIFEST, defaultPacks: [], packOrder: [] },
		packs: [],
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
	if (v === "functional" || v === "non-opinionated" || v === "non_opinionated" || v === "off" || v === "base") {
		return "functional";
	}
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

export function normalizeTabModeState(raw: unknown): TabModeState | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const obj = raw as Record<string, unknown>;
	const mode = normalizeModeKind(obj.mode);
	if (!mode) return null;
	return {
		mode,
		enabledPacks: normalizeStringArray(obj.enabledPacks),
		disabledSkills: normalizeDisabledSkills(obj.disabledSkills),
		manualOverride: Boolean(obj.manualOverride),
	};
}

export function normalizeModeDefaults(raw: unknown): ModeDefaults | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const obj = raw as Record<string, unknown>;
	const mode = normalizeModeKind(obj.mode);
	if (!mode) return null;
	return {
		mode,
		enabledPacks: normalizeStringArray(obj.enabledPacks),
		disabledSkills: normalizeDisabledSkills(obj.disabledSkills),
	};
}

export function parseProjectModeFrontmatter(frontmatter: Record<string, unknown> | null | undefined): ProjectModeFrontmatter | null {
	if (!frontmatter || typeof frontmatter !== "object") return null;
	const mode = normalizeModeKind(frontmatter["agent-mode"] ?? frontmatter["agentMode"]);
	const rawPacks = frontmatter["agent-packs"] ?? frontmatter["agentPacks"];
	const packs = rawPacks !== undefined ? normalizeStringArray(rawPacks) : undefined;
	if (!mode && (!packs || packs.length === 0)) return null;
	return { ...(mode ? { mode } : {}), ...(packs ? { packs } : {}) };
}

function humanizePackId(id: string): string {
	return id
		.split(/[-_]+/)
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join(" ");
}

/** Extracts name and description from SKILL.md YAML frontmatter without needing a YAML parser. */
export function parseSkillFrontmatter(markdown: string, fallbackName: string): { name: string; description: string } {
	const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!match) return { name: fallbackName, description: "" };
	const block = match[1];
	const lines = block.split(/\r?\n/);
	let name = fallbackName;
	let description = "";

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const nameMatch = line.match(/^name:\s*(.+)$/);
		if (nameMatch) {
			name = stripYamlQuotes(nameMatch[1]);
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
	return { name: name || fallbackName, description };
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

/** Discovers `.agents/modes.json` and `.agents/packs/*` inside a vault. Safe on Mobile (returns empty catalog). */
export async function loadPackCatalog(vaultPath: string): Promise<PackCatalog> {
	if (!vaultPath || typeof fs?.readdir !== "function") return emptyPackCatalog();

	const agentsDir = join(vaultPath, ".agents");
	const manifestJson = await readJsonFile(join(agentsDir, "modes.json"));
	const manifest: ModesManifest = {
		defaultMode: normalizeModeKind(manifestJson?.defaultMode) ?? "functional",
		defaultPacks: normalizeStringArray(manifestJson?.defaultPacks),
		packOrder: normalizeStringArray(manifestJson?.packOrder),
		opinionatedStance: typeof manifestJson?.opinionatedStance === "string" ? manifestJson.opinionatedStance.trim() : "",
	};

	const packsRoot = join(agentsDir, "packs");
	let entries: Array<{ name: string; isDirectory(): boolean; isSymbolicLink?(): boolean }> = [];
	try {
		entries = await fs.readdir(packsRoot, { withFileTypes: true });
	} catch {
		return { manifest, packs: [] };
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

		// Optional skill-level backend overrides in pack.json
		const skillBackendsRaw =
			packJson?.skillBackends && typeof packJson.skillBackends === "object" && !Array.isArray(packJson.skillBackends)
				? (packJson.skillBackends as Record<string, unknown>)
				: {};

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
			const backends = normalizeBackends(skillBackendsRaw[parsed.name] ?? skillBackendsRaw[se.name]);
			skills.push({
				name: parsed.name,
				description: parsed.description,
				dirPath: sDir,
				relSkillPath: `.agents/packs/${id}/skills/${se.name}/SKILL.md`,
				...(backends ? { backends } : {}),
			});
		}
		skills.sort((a, b) => a.name.localeCompare(b.name));

		const stance = typeof packJson?.stance === "string" ? packJson.stance.trim() : "";
		const rawKind = packJson?.kind;
		const kind: PackKind =
			rawKind === "functional" || rawKind === "opinionated"
				? rawKind
				: rulesContent || stance
					? "opinionated"
					: "functional";

		const label = typeof packJson?.label === "string" && packJson.label.trim() ? packJson.label.trim() : humanizePackId(id);
		const description = typeof packJson?.description === "string" ? packJson.description.trim() : "";
		const backends = normalizeBackends(packJson?.backends);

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
		if (a.kind !== b.kind) return a.kind === "functional" ? -1 : 1;
		return a.label.localeCompare(b.label);
	});

	return { manifest, packs };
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

export function effectiveVaultDefaults(catalog: PackCatalog, savedDefaults?: ModeDefaults | null): ModeDefaults {
	if (savedDefaults) {
		const validIds = new Set(catalog.packs.map((p) => p.id));
		return {
			mode: savedDefaults.mode,
			enabledPacks: savedDefaults.enabledPacks.filter((id) => validIds.has(id)),
			disabledSkills: Object.fromEntries(
				Object.entries(savedDefaults.disabledSkills).filter(([id]) => validIds.has(id)),
			),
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
			manualOverride: false,
		};
	}

	const packs = projectFrontmatter.packs
		? projectFrontmatter.packs.filter((id) => validIds.has(id))
		: [...base.enabledPacks];

	// If frontmatter lists any opinionated pack without an explicit agent-mode, imply opinionated mode.
	let mode: AgentModeKind = projectFrontmatter.mode ?? base.mode;
	if (!projectFrontmatter.mode && projectFrontmatter.packs?.length) {
		const hasOpinionated = packs.some((id) => catalog.packs.find((p) => p.id === id)?.kind === "opinionated");
		if (hasOpinionated) mode = "opinionated";
	}

	return {
		mode,
		enabledPacks: packs,
		disabledSkills: cloneDisabledSkills(base.disabledSkills),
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
		manualOverride: state.manualOverride,
	};
}

export function modeStatesEqual(a: Pick<TabModeState, "mode" | "enabledPacks" | "disabledSkills">, b: Pick<TabModeState, "mode" | "enabledPacks" | "disabledSkills">): boolean {
	if (a.mode !== b.mode) return false;
	const aPacks = [...new Set(a.enabledPacks)].sort();
	const bPacks = [...new Set(b.enabledPacks)].sort();
	if (aPacks.length !== bPacks.length || aPacks.some((v, i) => v !== bPacks[i])) return false;
	const aKeys = Object.keys(a.disabledSkills).filter((k) => (a.disabledSkills[k]?.length ?? 0) > 0).sort();
	const bKeys = Object.keys(b.disabledSkills).filter((k) => (b.disabledSkills[k]?.length ?? 0) > 0).sort();
	if (aKeys.length !== bKeys.length || aKeys.some((k, i) => k !== bKeys[i])) return false;
	for (const k of aKeys) {
		const av = [...new Set(a.disabledSkills[k])].sort();
		const bv = [...new Set(b.disabledSkills[k])].sort();
		if (av.length !== bv.length || av.some((v, i) => v !== bv[i])) return false;
	}
	return true;
}

/** Sticky mode switch: remembers checked opinionated packs across Functional <-> Opinionated flips. */
export function setTabMode(
	state: TabModeState,
	mode: AgentModeKind,
	catalog: PackCatalog,
	savedDefaults?: ModeDefaults | null,
): TabModeState {
	const next = cloneTabModeState(state);
	next.mode = mode;
	next.manualOverride = true;

	if (mode === "opinionated") {
		const hasOpinionatedSelected = next.enabledPacks.some(
			(id) => catalog.packs.find((p) => p.id === id)?.kind === "opinionated",
		);
		if (!hasOpinionatedSelected) {
			const defaults = effectiveVaultDefaults(catalog, savedDefaults);
			const defaultOpinionated = defaults.enabledPacks.filter(
				(id) => catalog.packs.find((p) => p.id === id)?.kind === "opinionated",
			);
			const fallback = defaultOpinionated.length
				? defaultOpinionated
				: catalog.packs.filter((p) => p.kind === "opinionated" && !p.archived && !p.baseline).map((p) => p.id);
			next.enabledPacks = [...new Set([...next.enabledPacks, ...fallback])];
		}
	}
	return next;
}

/** Toggles a pack. Enabling an opinionated pack while Functional auto-flips the tab to Opinionated. */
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
	const currentlyOn = next.enabledPacks.includes(packId);
	const effectiveOn = pack.kind === "opinionated" ? next.mode === "opinionated" && currentlyOn : currentlyOn;
	const target = forceEnabled !== undefined ? forceEnabled : !effectiveOn;

	if (target) {
		if (!next.enabledPacks.includes(packId)) next.enabledPacks.push(packId);
		if (pack.kind === "opinionated") next.mode = "opinionated";
		// If all skills had been disabled previously, re-enable them when turning the pack back on.
		const disabled = next.disabledSkills[packId];
		if (disabled && disabled.length >= pack.skills.length) delete next.disabledSkills[packId];
	} else {
		next.enabledPacks = next.enabledPacks.filter((id) => id !== packId);
	}
	return next;
}

/** Toggles an individual skill inside a pack. */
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
	if (!visible.some((s) => s.name === skillName)) return state;

	const next = cloneTabModeState(state);
	next.manualOverride = true;

	const packSelected = next.enabledPacks.includes(packId);
	const packActive = pack.baseline || (pack.kind === "opinionated" ? next.mode === "opinionated" && packSelected : packSelected);
	const disabled = new Set(next.disabledSkills[packId] ?? []);
	const skillCurrentlyOn = packActive && !disabled.has(skillName);
	const target = forceEnabled !== undefined ? forceEnabled : !skillCurrentlyOn;

	if (target) {
		if (!pack.baseline && !packActive) {
			// Turning on one skill in an inactive pack activates the pack with ONLY this skill enabled
			// (unless the pack was previously selected with specific disabledSkills).
			if (!packSelected) {
				next.enabledPacks.push(packId);
				for (const s of visible) {
					if (s.name !== skillName) disabled.add(s.name);
				}
			}
			if (pack.kind === "opinionated") next.mode = "opinionated";
		}
		disabled.delete(skillName);
	} else {
		disabled.add(skillName);
		// If every visible skill in a non-baseline pack without rules is now off, turn the pack off cleanly.
		const anyLeft = visible.some((s) => !disabled.has(s.name));
		if (!anyLeft && !pack.baseline && !pack.rulesContent && !pack.stance) {
			next.enabledPacks = next.enabledPacks.filter((id) => id !== packId);
			disabled.clear();
		}
	}

	if (disabled.size) next.disabledSkills[packId] = [...disabled];
	else delete next.disabledSkills[packId];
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
		const isSelected = state.enabledPacks.includes(pack.id);
		const isActive =
			pack.baseline ||
			(pack.kind === "functional" ? isSelected : state.mode === "opinionated" && isSelected);
		if (!isActive) continue;

		activePacks.push(pack);
		if (pack.kind === "opinionated") activeOpinionatedPacks.push(pack);
		else if (!pack.baseline) activeToolPacks.push(pack);

		const disabled = new Set(state.disabledSkills[pack.id] ?? []);
		for (const skill of visibleSkillsForBackend(pack, backend)) {
			if (disabled.has(skill.name)) continue;
			if (seenSkillNames.has(skill.name)) continue;
			seenSkillNames.add(skill.name);
			activeSkills.push(skill);
			skillDirs.push(skill.dirPath);
		}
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
 * Because `session/load` can keep the original session's initial system prompt, injecting this
 * once on the next turn guarantees immediate compliance without losing conversation history.
 */
export function formatModeDeltaBlock(resolved: ResolvedModeRuntime): string {
	const lines: string[] = [
		`Mode is now: ${resolved.mode === "opinionated" ? "Opinionated" : "Functional (non-opinionated)"}`,
		"This update replaces any earlier <opinionated-mode> and <active-pack-skills> blocks for this tab. Only the packs and skills listed below are currently active; treat any previously listed pack rules or skills omitted here as OFF and do not use them.",
	];
	if (resolved.mode === "functional") {
		lines.push("All opinionated pack rules, stances, and opinionated skills are now OFF. Follow strictly functional vault rules.");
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
	| { kind: "error"; message: string };

/** Parses `/mode` arguments: `/mode`, `/mode functional|opinionated`, `/mode +epistemic`, `/mode -life-ops`, `/mode epistemic`, `/mode status`. */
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

	const available = catalog.packs.filter((p) => !p.baseline && !p.archived).map((p) => p.id);
	return {
		kind: "error",
		message: available.length
			? `Unknown mode or pack "${arg}". Try functional, opinionated, or: ${available.join(", ")}.`
			: `Unknown mode "${arg}". Try functional or opinionated.`,
	};
}

/** Compact pill state for the composer footer (calm: icon alone when baseline Functional, icon + count when active). */
export function describeModePill(resolved: ResolvedModeRuntime, pending: boolean): {
	opinionated: boolean;
	count: number;
	label: string;
	tooltip: string;
} {
	const nonBaseline = resolved.activePacks.filter((p) => !p.baseline);
	const count = nonBaseline.length;
	const opinionated = resolved.mode === "opinionated";
	const names = nonBaseline.map((p) => p.label).join(", ");
	const modeLabel = opinionated ? "Opinionated" : "Functional";
	const baseTooltip = names ? `Mode: ${modeLabel} · ${names}` : `Mode: ${modeLabel}`;
	const tooltip = pending ? `${baseTooltip} (syncs on send)` : baseTooltip;
	const label = count > 0 ? `${count}${pending ? "·" : ""}` : pending ? "·" : "";
	return { opinionated, count, label, tooltip };
}
