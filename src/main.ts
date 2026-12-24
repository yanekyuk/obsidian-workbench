import { FileSystemAdapter, Notice, Platform, Plugin, TFile, addIcon, type Editor } from "obsidian";
import { existsSync, promises as fs } from "fs";
import { homedir, hostname } from "os";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "path";
import { readAdvisorConfig, writeAdvisorConfig } from "./advisor";
import {
	DEFAULT_INHERITANCE,
	HARNESS_AGENT_DIR,
	USER_AGENT_DIR,
	migratePiSessionsToVault,
	prepareAgentDir,
	sessionDirFor,
	vaultSessionDirFor,
} from "./agentDir";
import { loadsAllSkills, readPackageEntries, sourceOf } from "./packages";
import { MCP_ADAPTER, Requirements, type InstalledPackage } from "./requirements";
import { BrowserControl } from "./browser";
import { ObsidianMcpBridge } from "./mcpBridge";
import { ObsidianControl, type ConversationsRequest, type ObsidianCallerContext, type SkillsRequest } from "./obsidianControl";
import {
	buildFallbackDigest,
	listAllConversationIndexes,
	moveConversationIndexEntry,
	paginateTranscriptTurns,
	readConversationIndex,
	readSessionTranscriptTurns,
	searchConversationEntries,
	upsertConversationIndexEntry,
	type ConversationIndexEntry,
	type TranscriptTurn,
} from "./conversationIndex";
import { VaultSearch } from "./search/VaultSearch";
import { extractBundledFiles } from "./bundled";
import { StatusBar } from "./statusBar";
import { linkedSession, resolveLinked, sessionDirs } from "./noteLink";
import {
	BRIEF_TYPE,
	appendSessionToBrief,
	buildContinuePrompt,
	findBriefForSession,
	formatBriefContinuationTitle,
	isConversationBrief,
	listConversationBriefs,
	normalizeFolderPath,
	normalizeSessionRef,
	readConversationBrief,
	stripFrontmatter,
	type BriefSuggestion,
	type ConversationBrief,
} from "./conversationBriefs";
import { suggestBriefMetadata } from "./briefSuggest";
import {
	DEFAULT_PROJECT_CATALOG,
	DEFAULT_PROJECT_FOLDERS,
	activeRealProjectOfScope,
	allKnownProjectLabels,
	applyProjectCatalogPatch,
	buildOrganizeProjectsPrompt,
	canonicalProjectKey,
	inheritSessionProjectEntry,
	isNoProjectScope,
	listProjectOptions,
	normalizeLabelList,
	normalizeLabelSlug,
	normalizeProjectCatalog,
	normalizeProjectKey,
	normalizeProjectScope,
	projectDisplayName,
	projectForNote,
	projectLabelsOf,
	renameProjectKeyInSettings,
	resolveSessionProject,
	sameProject,
	type ProjectCatalogConfig,
	type ProjectCatalogPatch,
	type ProjectOption,
	type ProjectScopeSelection,
} from "./projectScope";
import {
	applyProjectMemoryUpdate,
	buildProjectMemoryPromptInput,
	createEmptyProjectMemory,
	formatProjectMemoryContext,
	projectMemoryPath,
	readProjectMemory,
	runBackgroundMemoryModel,
	writeProjectMemory,
	type ConversationTurnExcerpt,
	type ProjectMemory,
	type ProjectTaskStatus,
} from "./projectMemory";
import { pickOne, pickProject } from "./view/modals";
import {
	openSkillStudioModal,
	promptCreateProject,
	promptEditProjectLabels,
	promptManageLabelSkills,
	promptOrganizeProjects,
} from "./view/ProjectModals";
import { resolveEnv } from "./env";
import { unusableMcpServers } from "./mcp";
import { modelsFlagPatterns, readEnabledModels } from "./models";
import {
	computeProjectSkillOverride,
	effectiveLabelSkillMap,
	emptyPackCatalog,
	loadPackCatalog,
	normalizeModeDefaults,
	parseProjectModeFrontmatter,
	resolveModeRuntime,
	resolveProjectTabModeState,
	type ModeDefaults,
	type PackCatalog,
	type ProjectModeFrontmatter,
	type ResolvedModeRuntime,
	type SkillLayer,
	type TabModeState,
} from "./modes";
import {
	buildSkillEvolutionPromptContext,
	createOrUpdatePackSkill,
	installInternetSkill,
	normalizeEvolutionLayer,
	readSkillEvolutionStore,
	searchInternetSkills,
	upsertSkillProposals,
	writeSkillEvolutionStore,
	type SkillProposal,
	type SkillSuggestion,
} from "./skillEvolution";
import type { ModePopoverProjectContext } from "./view/ModePopover";
import { sharedPiEnvironment } from "./piEnvironment";
import { buildSystemPrompt } from "./prompt";
import { PiRemoteClient } from "./remote/client";
import { PiRemoteServer, type RemoteSessionOverrides } from "./remote/server";
import { DEFAULT_SERVER_PORT, discoverServerUrls, generateServerToken } from "./remote/ws";
import { AcpClient } from "./rpc/AcpClient";
import type { AcpSpawnOptions, AgentBackend, AgentSpawnOptions } from "./rpc/AgentClient";
import type { PiSpawnOptions } from "./rpc/PiRpcClient";
import { listSessions, type SessionSummary } from "./sessions";
import { DEFAULT_SETTINGS, PiAgentSettingTab, type PiAgentSettings } from "./settings";
import {
	SYNCED_STATE_FILENAME,
	acpTitlesFromSyncedState,
	archivedSessionsFromSyncedState,
	createEmptySyncedState,
	mergeSyncedStates,
	normalizeHostName,
	normalizeSyncedState,
	projectMapFromSyncedState,
	seedSyncedStateFromLegacy,
	serializeSyncedState,
	setSyncedAcpTitle,
	setSyncedProjectCatalog,
	setSyncedSessionArchived,
	setSyncedSessionHost,
	setSyncedSessionProject,
	upsertKnownHost,
	type ExecutionTarget,
	type KnownHostEntry,
	type SyncedWorkbenchState,
} from "./syncedState";
import { appendFriction, readGitSnapshot, runVerifyCommand, type FrictionEntry, type GitSnapshot, type VerifyResult } from "./harness";
import type { ChatSession } from "./view/ChatSession";
import { ChatView, VIEW_TYPE_PI } from "./view/ChatView";
import { pickIdleTabsToUnload } from "./view/idleReaper";
import { snapshotAfter, snapshotBefore, swapVersion, unchangedSince, type FileSnapshot } from "./view/revert";
import { panelsIn, type SavedTab } from "./view/savedTabs";

const MAX_SESSIONS_WITH_HIDDEN_TODOS = 30;
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const { shell } = require("electron") as { shell: { trashItem(path: string): Promise<void>; openPath(path: string): Promise<string> } };
// Panels saved under the names this plugin had before, with the id of the plugin that may own each name now.
const LEGACY_PANELS = [
	{ viewType: "pi-agent-chat", plugin: "pi-agent" }, // before it was published
	{ viewType: "pi-harness-chat", plugin: "pi-harness" }, // up to 0.1.27, before the id changed
];
const PI_ICON = `<path d="M18 30h64M38 30v46M64 30v34c0 8 4 12 12 12" fill="none" stroke="currentColor" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`;

export default class PiAgentPlugin extends Plugin {
	settings: PiAgentSettings = DEFAULT_SETTINGS;
	browser = new BrowserControl(this.app);
	vaultSearch = new VaultSearch(this.app);
	obsidian = new ObsidianControl(
		this.app,
		() => this.settings.commandAllowlist,
		this.vaultSearch,
		{
			list: () => ({
				activeProject: this.activeProject,
				catalog: this.projectCatalog,
				projects: this.listProjects(),
			}),
			organize: (patch) => this.applyProjectOrganization(patch),
		},
		{
			query: (request, caller) => this.queryConversations(request, caller),
		},
		{
			handle: (request, caller) => this.handleSkillsRequest(request, caller),
		},
	);
	mcpBridge = new ObsidianMcpBridge(
		this.obsidian,
		this.browser,
		() => ({
			obsidianControl: this.settings.obsidianControl,
			browserControl: this.settings.browserControl,
		}),
		(params) => this.resolveMcpCaller(params),
	);
	statusBar!: StatusBar;

	requirements = new Requirements({ piCommand: () => this.piCommand() });
	remoteClient = new PiRemoteClient(() => ({
		url: this.settings.remoteUrl,
		token: this.settings.remoteToken || this.settings.serverToken,
	}));
	remoteServer: PiRemoteServer | null = null;
	cachedAdvisorModel: string | undefined = undefined;

	// Cached project catalog, conversation briefs, and discovered project list to avoid
	// repeated full-vault scans and catalog re-normalization on hot UI paths.
	private catalogCacheRaw: ProjectCatalogConfig | null = null;
	private catalogCacheNorm: ProjectCatalogConfig | null = null;
	private briefsCache: {
		folder: string;
		briefs: ConversationBrief[];
		briefPaths: Set<string>;
		sessionProjects: Map<string, string>;
	} | null = null;
	private projectsCache: {
		options: ProjectOption[];
		notePaths: Set<string>;
	} | null = null;
	private idleReapTimer: number | null = null;
	private reapingIdle = false;
	private saveQueue: Promise<void> = Promise.resolve();
	syncedState: SyncedWorkbenchState = createEmptySyncedState();
	private syncedStateMtime = 0;
	private syncedStateQueue: Promise<void> = Promise.resolve();
	private remoteStateSyncInFlight = false;
	private packCatalogCache: PackCatalog = emptyPackCatalog();
	private packCatalogLoaded = false;
	private memorySyncLocks = new Set<string>();

	get packCatalog(): PackCatalog {
		return this.packCatalogCache;
	}

	async loadPackCatalogFresh(target?: ExecutionTarget): Promise<PackCatalog> {
		try {
			if (this.useRemote(target)) {
				const remote = await this.remoteClient.listPacks();
				if (remote.catalog) this.packCatalogCache = remote.catalog;
				if (remote.defaults !== undefined && this.isRemote) {
					this.settings.modeDefaults = normalizeModeDefaults(remote.defaults);
				}
			} else if (this.hasLocalFs) {
				this.packCatalogCache = await loadPackCatalog(this.vaultPath);
			}
			this.packCatalogLoaded = true;
		} catch {
			// Keep last known catalog on transient read/network errors.
		}
		return this.packCatalogCache;
	}

	async ensurePackCatalog(target?: ExecutionTarget): Promise<PackCatalog> {
		if (!this.packCatalogLoaded) return await this.loadPackCatalogFresh(target);
		return this.packCatalogCache;
	}

	readProjectModeFrontmatter(projectKey: string | null | undefined): ProjectModeFrontmatter | null {
		const key = normalizeProjectKey(projectKey);
		if (!key) return null;
		const canonical = canonicalProjectKey(key, this.projectCatalog) ?? key;
		const inner = canonical.replace(/^\[\[|\]\]$/g, "").split("|")[0]?.trim();
		if (!inner) return null;
		const file =
			this.app.vault.getAbstractFileByPath(inner.endsWith(".md") ? inner : `${inner}.md`) ??
			this.app.metadataCache.getFirstLinkpathDest(inner, "");
		if (!(file instanceof TFile)) return null;
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
		return parseProjectModeFrontmatter(fm);
	}

	seedModeStateForProject(projectKey: string | null | undefined): TabModeState {
		const fm = this.readProjectModeFrontmatter(projectKey);
		return resolveProjectTabModeState({
			catalog: this.packCatalogCache,
			projectKey,
			projectCatalog: this.projectCatalog,
			projectFrontmatter: fm,
			savedDefaults: this.settings.modeDefaults,
		}).state;
	}

	resolveProjectModeContext(projectKey: string | null | undefined, backend: AgentBackend): ModePopoverProjectContext | null {
		const canonical = canonicalProjectKey(projectKey, this.projectCatalog);
		if (!canonical) return null;
		const fm = this.readProjectModeFrontmatter(canonical);
		const resolved = resolveProjectTabModeState({
			catalog: this.packCatalogCache,
			projectKey: canonical,
			projectCatalog: this.projectCatalog,
			projectFrontmatter: fm,
			savedDefaults: this.settings.modeDefaults,
			backend,
		});
		return {
			projectKey: canonical,
			projectLabel: projectDisplayName(canonical, this.projectCatalog),
			labels: resolved.labels,
			baseState: resolved.state,
			provenance: resolved.provenance,
		};
	}

	async saveProjectSkillState(projectKey: string, nextState: TabModeState): Promise<void> {
		const catalog = this.projectCatalog;
		const canonical = canonicalProjectKey(projectKey, catalog);
		if (!canonical) return;
		const fm = this.readProjectModeFrontmatter(canonical);
		const override = computeProjectSkillOverride({
			catalog: this.packCatalogCache,
			tabState: nextState,
			projectKey: canonical,
			projectCatalog: catalog,
			projectFrontmatter: fm,
		});
		const nextProjectSkills = { ...catalog.projectSkills };
		if (override) nextProjectSkills[canonical] = override;
		else delete nextProjectSkills[canonical];
		const nextCatalog = normalizeProjectCatalog({ ...catalog, projectSkills: nextProjectSkills });
		await this.updateSyncedState((cur) => setSyncedProjectCatalog(cur, nextCatalog, Date.now()));
		this.refreshProjectSkillsAcrossTabs(canonical);
		new Notice(`Saved skill profile for "${projectDisplayName(canonical, this.projectCatalog)}".`);
	}

	refreshProjectSkillsAcrossTabs(projectKey?: string | null): void {
		const catalog = this.projectCatalog;
		for (const view of this.chatViews()) {
			for (const tab of view.allTabs()) {
				if (!projectKey || sameProject(tab.project, projectKey, catalog)) {
					tab.resyncProjectSkillsIfAutomatic();
				}
			}
			view.refreshProjectUi();
		}
	}

	async editProjectLabelsInteractive(projectKey: string): Promise<void> {
		await this.ensurePackCatalog();
		const catalog = this.projectCatalog;
		const canonical = canonicalProjectKey(projectKey, catalog);
		if (!canonical) return;
		const currentLabels = projectLabelsOf(canonical, catalog);
		const nextLabels = await promptEditProjectLabels(this.app, {
			projectLabel: projectDisplayName(canonical, catalog),
			currentLabels,
			packCatalog: this.packCatalogCache,
			projectCatalog: catalog,
		});
		if (!nextLabels) return;
		const nextProjectLabels = { ...catalog.projectLabels };
		if (nextLabels.length) nextProjectLabels[canonical] = nextLabels;
		else delete nextProjectLabels[canonical];
		const nextCatalog = normalizeProjectCatalog({ ...catalog, projectLabels: nextProjectLabels });
		await this.updateSyncedState((cur) => setSyncedProjectCatalog(cur, nextCatalog, Date.now()));
		this.refreshProjectSkillsAcrossTabs(canonical);
		new Notice(
			nextLabels.length
				? `Updated labels for "${projectDisplayName(canonical, this.projectCatalog)}": ${nextLabels.join(", ")}`
				: `Cleared labels for "${projectDisplayName(canonical, this.projectCatalog)}".`,
		);
	}

	async manageLabelSkillsInteractive(initialLabel?: string): Promise<void> {
		await this.ensurePackCatalog();
		const catalog = this.projectCatalog;
		const nextMap = await promptManageLabelSkills(this.app, {
			packCatalog: this.packCatalogCache,
			projectCatalog: catalog,
			initialLabel,
		});
		if (!nextMap) return;
		const nextCatalog = normalizeProjectCatalog({ ...catalog, labelSkills: nextMap });
		await this.updateSyncedState((cur) => setSyncedProjectCatalog(cur, nextCatalog, Date.now()));
		this.refreshProjectSkillsAcrossTabs();
		new Notice("Updated label → skill mappings.");
	}

	// ---------------------------------------------------------------- Skill Evolution (Auto-Create, Web Search & Assign)

	async assignSkillOrPack(opts: {
		ref: string;
		layer: SkillLayer;
		projectKey?: string | null;
		label?: string | null;
	}): Promise<{ assignedTo: string }> {
		const ref = opts.ref.trim();
		if (!ref) throw new Error("Provide a pack id or packId/skillName reference to assign.");
		const catalog = this.projectCatalog;
		const labelSlug = opts.label ? normalizeLabelSlug(opts.label) : "";
		if (labelSlug) {
			const effective = effectiveLabelSkillMap(this.packCatalogCache, catalog);
			const existing = effective[labelSlug] ?? { functional: [], opinionated: [] };
			const key = opts.layer === "opinionated" ? "opinionated" : "functional";
			const nextArr = [...new Set([...existing[key], ref])];
			const nextLabelSkills = {
				...catalog.labelSkills,
				[labelSlug]: {
					functional: existing.functional,
					opinionated: existing.opinionated,
					...(existing.defaultMode ? { defaultMode: existing.defaultMode } : {}),
					[key]: nextArr,
				},
			};
			const nextCatalog = normalizeProjectCatalog({ ...catalog, labelSkills: nextLabelSkills });
			await this.updateSyncedState((cur) => setSyncedProjectCatalog(cur, nextCatalog, Date.now()));
			this.refreshProjectSkillsAcrossTabs();
			return { assignedTo: `label:#${labelSlug}` };
		}

		const canonical = opts.projectKey ? canonicalProjectKey(opts.projectKey, catalog) : null;
		if (!canonical) return { assignedTo: "pack-only" };
		const prev = catalog.projectSkills[canonical] ?? {};
		const field = opts.layer === "opinionated" ? "addOpinionated" : "addFunctional";
		const nextOverride = {
			...prev,
			[field]: [...new Set([...(prev[field] ?? []), ref])],
		};
		const nextCatalog = normalizeProjectCatalog({
			...catalog,
			projectSkills: { ...catalog.projectSkills, [canonical]: nextOverride },
		});
		await this.updateSyncedState((cur) => setSyncedProjectCatalog(cur, nextCatalog, Date.now()));
		this.refreshProjectSkillsAcrossTabs(canonical);
		return { assignedTo: canonical };
	}

	async createSkillAndAssign(opts: {
		packId: string;
		packLabel?: string;
		skillName: string;
		description?: string;
		layer: SkillLayer;
		content: string;
		assignToProject?: string | null;
		assignToLabel?: string | null;
	}): Promise<{ packId: string; skillName: string; layer: SkillLayer; relSkillPath: string; assignedTo: string }> {
		if (!this.hasLocalFs) throw new Error("Creating skills on disk requires the desktop host.");
		const created = await createOrUpdatePackSkill(this.vaultPath, {
			packId: opts.packId,
			packLabel: opts.packLabel,
			skillName: opts.skillName,
			description: opts.description,
			layer: opts.layer,
			content: opts.content,
			assignToLabel: opts.assignToLabel ?? undefined,
		});
		await this.loadPackCatalogFresh("local");
		const assigned = await this.assignSkillOrPack({
			ref: `${created.packId}/${created.skillName}`,
			layer: created.layer,
			projectKey: opts.assignToProject,
			label: opts.assignToLabel,
		});
		return { ...created, assignedTo: assigned.assignedTo };
	}

	async installWebSkillAndAssign(opts: {
		url?: string;
		source?: string;
		skillId?: string;
		packId: string;
		skillName?: string;
		layer?: SkillLayer;
		assignToProject?: string | null;
		assignToLabel?: string | null;
	}): Promise<{ packId: string; skillName: string; layer: SkillLayer; relSkillPath: string; sourceUrl: string; assignedTo: string }> {
		if (!this.hasLocalFs) throw new Error("Installing web skills requires the desktop host.");
		if (!this.settings.skillEvolutionWebSearch) throw new Error("Internet skill search is disabled in Agent Workbench settings.");
		const installed = await installInternetSkill(this.vaultPath, {
			url: opts.url,
			source: opts.source,
			skillId: opts.skillId,
			packId: opts.packId,
			skillName: opts.skillName,
			layer: opts.layer,
			assignToLabel: opts.assignToLabel ?? undefined,
		});
		await this.loadPackCatalogFresh("local");
		const assigned = await this.assignSkillOrPack({
			ref: `${installed.packId}/${installed.skillName}`,
			layer: installed.layer,
			projectKey: opts.assignToProject,
			label: opts.assignToLabel,
		});
		return { ...installed, assignedTo: assigned.assignedTo };
	}

	async getPendingSkillProposals(projectKey?: string | null): Promise<SkillProposal[]> {
		if (!this.hasLocalFs) return [];
		const store = await readSkillEvolutionStore(this.vaultPath);
		const canonical = projectKey ? canonicalProjectKey(projectKey, this.projectCatalog) : null;
		return store.proposals.filter((p) => {
			if (p.status !== "pending") return false;
			if (!canonical) return true;
			return sameProject(p.project, canonical, this.projectCatalog);
		});
	}

	async applySkillProposal(proposalId: string): Promise<SkillProposal | null> {
		if (!this.hasLocalFs) return null;
		const store = await readSkillEvolutionStore(this.vaultPath);
		const prop = store.proposals.find((p) => p.id === proposalId);
		if (!prop) return null;

		const assignLabel = prop.targetScope === "label" ? (prop.targetLabel || prop.labels[0] || null) : null;
		const assignProject = assignLabel ? null : prop.project;

		if (prop.action === "assign-existing") {
			await this.assignSkillOrPack({
				ref: `${prop.packId}/${prop.skillName}`,
				layer: prop.layer,
				projectKey: assignProject,
				label: assignLabel,
			});
			prop.status = "applied";
			prop.updatedAt = Date.now();
		} else if (prop.action === "create") {
			const res = await this.createSkillAndAssign({
				packId: prop.packId,
				skillName: prop.skillName,
				description: prop.description || prop.rationale,
				layer: prop.layer,
				content: prop.draftContent || `# ${prop.skillName}\n\n${prop.rationale}\n`,
				assignToProject: assignProject,
				assignToLabel: assignLabel,
			});
			prop.status = "applied";
			prop.appliedPath = res.relSkillPath;
			prop.updatedAt = Date.now();
		} else if (prop.action === "search-web") {
			if (!this.settings.skillEvolutionWebSearch) return null;
			const hits = await searchInternetSkills(prop.searchQuery || prop.skillName, { limit: 5 });
			const top = hits[0];
			if (!top) return null;
			const res = await this.installWebSkillAndAssign({
				source: top.source,
				skillId: top.skillId,
				url: top.url,
				packId: prop.packId,
				skillName: top.name,
				layer: prop.layer,
				assignToProject: assignProject,
				assignToLabel: assignLabel,
			});
			prop.status = "applied";
			prop.appliedPath = res.relSkillPath;
			prop.sourceUrl = res.sourceUrl;
			prop.updatedAt = Date.now();
		}

		store.updatedAt = Date.now();
		await writeSkillEvolutionStore(this.vaultPath, store);
		return prop;
	}

	async dismissSkillProposal(proposalId: string): Promise<boolean> {
		if (!this.hasLocalFs) return false;
		const store = await readSkillEvolutionStore(this.vaultPath);
		const prop = store.proposals.find((p) => p.id === proposalId);
		if (!prop) return false;
		prop.status = "dismissed";
		prop.updatedAt = Date.now();
		store.updatedAt = Date.now();
		await writeSkillEvolutionStore(this.vaultPath, store);
		return true;
	}

	private async processSkillSuggestions(projectKey: string, suggestions: SkillSuggestion[]): Promise<void> {
		if (!this.hasLocalFs || !suggestions.length || this.settings.skillEvolutionMode === "off") return;
		const labels = projectLabelsOf(projectKey, this.projectCatalog);
		const store = await readSkillEvolutionStore(this.vaultPath);
		const { store: nextStore, added } = upsertSkillProposals(store, {
			project: projectKey,
			labels,
			suggestions,
		});
		await writeSkillEvolutionStore(this.vaultPath, nextStore);
		if (!added.length || this.settings.skillEvolutionMode !== "auto") return;

		for (const prop of added) {
			if (prop.action === "search-web" && !this.settings.skillEvolutionWebSearch) continue;
			try {
				await this.applySkillProposal(prop.id);
			} catch (err) {
				console.warn("[agent-workbench] auto skill evolution skipped proposal", prop.skillName, err);
			}
		}
	}

	async handleSkillsRequest(request: SkillsRequest, caller?: ObsidianCallerContext): Promise<Record<string, unknown>> {
		await this.ensurePackCatalog();
		const callerProject = caller?.project ?? this.activeProject;

		switch (request.mode) {
			case "list": {
				const proposals = await this.getPendingSkillProposals(callerProject);
				return {
					evolutionMode: this.settings.skillEvolutionMode,
					webSearchEnabled: this.settings.skillEvolutionWebSearch,
					baselineSkills: this.packCatalogCache.baselineSkills.map((s) => ({
						name: s.name,
						layer: "agnostic",
						description: s.description,
					})),
					packs: this.packCatalogCache.packs
						.filter((p) => !p.archived)
						.map((p) => ({
							id: p.id,
							label: p.label,
							kind: p.kind,
							hasRules: Boolean(p.rulesContent || p.stance),
							agnosticSkills: p.skills.filter((s) => s.layer === "functional").map((s) => ({ name: s.name, description: s.description })),
							opinionatedSkills: p.skills.filter((s) => s.layer === "opinionated").map((s) => ({ name: s.name, description: s.description })),
						})),
					labelSkills: effectiveLabelSkillMap(this.packCatalogCache, this.projectCatalog),
					pendingProposals: proposals,
				};
			}
			case "create": {
				const layer = normalizeEvolutionLayer(request.layer);
				if (!layer) throw new Error('Specify layer: "agnostic" (purely functional) or "opinionated" (ideas, taste, choices).');
				if (!request.skillName?.trim()) throw new Error("Provide skillName.");
				if (!request.packId?.trim()) throw new Error("Provide packId (existing or new domain pack id).");
				const res = await this.createSkillAndAssign({
					packId: request.packId,
					packLabel: request.packLabel,
					skillName: request.skillName,
					description: request.description,
					layer,
					content: request.content ?? "",
					assignToProject: request.assignToLabel ? null : (request.assignToProject ?? callerProject),
					assignToLabel: request.assignToLabel ?? null,
				});
				return { ok: true, ...res, modeLabel: res.layer === "opinionated" ? "opinionated" : "agnostic" };
			}
			case "search_web": {
				if (!this.settings.skillEvolutionWebSearch) throw new Error("Internet skill search is disabled in settings.");
				const q = request.query?.trim() ?? "";
				if (!q) throw new Error("Provide a search query.");
				const candidates = await searchInternetSkills(q, { limit: request.limit ?? 8 });
				return { query: q, count: candidates.length, candidates };
			}
			case "install_web": {
				if (!request.packId?.trim()) throw new Error("Provide target packId.");
				const explicitLayer = request.layer ? normalizeEvolutionLayer(request.layer) : undefined;
				const res = await this.installWebSkillAndAssign({
					url: request.url,
					source: request.source,
					skillId: request.skillId,
					packId: request.packId,
					skillName: request.skillName,
					layer: explicitLayer,
					assignToProject: request.assignToLabel ? null : (request.assignToProject ?? callerProject),
					assignToLabel: request.assignToLabel ?? null,
				});
				return { ok: true, ...res, modeLabel: res.layer === "opinionated" ? "opinionated" : "agnostic" };
			}
			case "assign": {
				const layer = normalizeEvolutionLayer(request.layer);
				if (!layer) throw new Error('Specify layer: "agnostic" (functional) or "opinionated".');
				const ref = request.ref?.trim() || (request.packId && request.skillName ? `${request.packId}/${request.skillName}` : request.packId?.trim() || "");
				if (!ref) throw new Error('Provide ref (e.g. "software" or "software/project-harness").');
				const res = await this.assignSkillOrPack({
					ref,
					layer,
					projectKey: request.assignToLabel ? null : (request.assignToProject ?? callerProject),
					label: request.assignToLabel ?? null,
				});
				return { ok: true, ref, layer: layer === "opinionated" ? "opinionated" : "agnostic", ...res };
			}
			case "proposals": {
				const store = await readSkillEvolutionStore(this.vaultPath);
				return { proposals: store.proposals };
			}
			case "apply_proposal": {
				if (!request.proposalId) throw new Error("Provide proposalId.");
				const applied = await this.applySkillProposal(request.proposalId);
				if (!applied) throw new Error(`Proposal "${request.proposalId}" could not be applied.`);
				return { ok: true, proposal: applied };
			}
			case "dismiss_proposal": {
				if (!request.proposalId) throw new Error("Provide proposalId.");
				const ok = await this.dismissSkillProposal(request.proposalId);
				return { ok };
			}
		}
	}

	async openSkillStudioInteractive(projectKey?: string | null): Promise<void> {
		await this.ensurePackCatalog();
		const targetProject = projectKey !== undefined ? projectKey : this.activeProject;
		const canonical = targetProject ? canonicalProjectKey(targetProject, this.projectCatalog) : null;
		const labels = canonical ? projectLabelsOf(canonical, this.projectCatalog) : [];
		openSkillStudioModal(this.app, {
			packCatalog: this.packCatalogCache,
			projectKey: canonical,
			projectLabel: canonical ? projectDisplayName(canonical, this.projectCatalog) : null,
			projectLabels: labels,
			allowWebSearch: this.settings.skillEvolutionWebSearch,
			onCreate: async (input) => {
				const created = await this.createSkillAndAssign(input);
				new Notice(`Created ${created.layer === "opinionated" ? "opinionated" : "agnostic"} skill "${created.skillName}" in ${created.packId}.`);
			},
			onSearchWeb: (q) => searchInternetSkills(q, { limit: 10 }),
			onInstallWeb: async (input) => {
				const installed = await this.installWebSkillAndAssign({
					source: input.candidate.source,
					skillId: input.candidate.skillId,
					url: input.candidate.url,
					packId: input.packId,
					skillName: input.candidate.name,
					layer: input.layer,
					assignToProject: input.assignToProject,
					assignToLabel: input.assignToLabel,
				});
				new Notice(`Installed "${installed.skillName}" (${installed.layer === "opinionated" ? "opinionated" : "agnostic"}) into ${installed.packId}.`);
			},
		});
	}

	// ---------------------------------------------------------------- Background Project Memory & Auto-Titling

	async getProjectMemory(projectKey: string, target?: ExecutionTarget): Promise<ProjectMemory> {
		const canonical = canonicalProjectKey(projectKey, this.projectCatalog) ?? projectKey;
		if (!canonical) return createEmptyProjectMemory("");
		if (this.useRemote(target)) {
			const remote = await this.remoteClient.getProjectMemory(canonical).catch(() => null);
			return remote ?? createEmptyProjectMemory(canonical);
		}
		if (!this.hasLocalFs) return createEmptyProjectMemory(canonical);
		return await readProjectMemory(this.vaultPath, canonical);
	}

	async readProjectMemoryPromptContext(projectKey: string | null | undefined, target?: ExecutionTarget): Promise<string | null> {
		if (!projectKey || !this.settings.projectMemoryEnabled) return null;
		const mem = await this.getProjectMemory(projectKey, target).catch(() => null);
		return formatProjectMemoryContext(mem);
	}

	async toggleProjectTask(
		projectKey: string,
		taskIndex: number,
		nextStatus: ProjectTaskStatus,
		target?: ExecutionTarget,
	): Promise<ProjectMemory> {
		const canonical = canonicalProjectKey(projectKey, this.projectCatalog) ?? projectKey;
		if (this.useRemote(target)) {
			const updated = await this.remoteClient.toggleProjectTask(canonical, taskIndex, nextStatus).catch(() => null);
			for (const view of this.chatViews()) view.invalidateProjectMemory(canonical);
			return updated ?? createEmptyProjectMemory(canonical);
		}
		const mem = await readProjectMemory(this.vaultPath, canonical);
		if (taskIndex >= 0 && taskIndex < mem.tasks.length) {
			mem.tasks[taskIndex] = { ...mem.tasks[taskIndex], status: nextStatus };
			mem.updatedAt = Date.now();
			await writeProjectMemory(this.vaultPath, mem);
		}
		for (const view of this.chatViews()) view.invalidateProjectMemory(canonical);
		return mem;
	}

	openProjectMemoryFile(projectKey: string): void {
		if (!this.hasLocalFs) {
			new Notice("Project memory files live on the desktop host under .agent-workbench/memory/.");
			return;
		}
		const canonical = canonicalProjectKey(projectKey, this.projectCatalog) ?? projectKey;
		const fullPath = projectMemoryPath(this.vaultPath, canonical);
		if (!existsSync(fullPath)) {
			new Notice("No memory file written for this project yet — it creates automatically after your first synced chat.");
			return;
		}
		void shell.openPath(fullPath);
	}

	async markSessionTitleLocked(sessionFile: string | null, projectKey: string | null): Promise<void> {
		if (!this.hasLocalFs || !sessionFile || !projectKey) return;
		const canonical = canonicalProjectKey(projectKey, this.projectCatalog);
		if (!canonical) return;
		const ref = normalizeSessionRef(sessionFile) || sessionFile;
		const mem = await readProjectMemory(this.vaultPath, canonical);
		const prev = mem.sessions[ref] ?? { messageCount: 0, updatedAt: Date.now() };
		mem.sessions[ref] = { ...prev, titleLocked: true };
		await writeProjectMemory(this.vaultPath, mem).catch(() => {});
	}

	async syncConversationMemory(opts: {
		projectKey: string | null;
		sessionFile: string;
		backend: AgentBackend;
		currentTitle: string;
		turns: ConversationTurnExcerpt[];
		messageCount: number;
		titleLocked?: boolean;
		target?: ExecutionTarget;
		archiving?: boolean;
		force?: boolean;
	}): Promise<{ title?: string; memory?: ProjectMemory | null }> {
		if (!this.settings.projectMemoryEnabled) return {};
		if (!opts.sessionFile || !opts.turns.length) return {};

		const canonical = opts.projectKey ? canonicalProjectKey(opts.projectKey, this.projectCatalog) : null;
		if (this.useRemote(opts.target)) {
			const res = await this.remoteClient
				.syncConversationMemory({
					projectKey: canonical,
					sessionFile: opts.sessionFile,
					backend: opts.backend,
					currentTitle: opts.currentTitle,
					turns: opts.turns,
					messageCount: opts.messageCount,
					titleLocked: opts.titleLocked,
					archiving: opts.archiving,
					force: opts.force,
				})
				.catch(() => ({} as { title?: string; memory?: ProjectMemory | null }));
			if (canonical) {
				for (const view of this.chatViews()) view.invalidateProjectMemory(canonical);
			}
			return res;
		}

		if (!this.hasLocalFs) return {};
		const lockKey = `${canonical ?? "__unscoped__"}::${normalizeSessionRef(opts.sessionFile) || opts.sessionFile}`;
		if (this.memorySyncLocks.has(lockKey)) return {};
		this.memorySyncLocks.add(lockKey);

		try {
			const ref = normalizeSessionRef(opts.sessionFile) || opts.sessionFile;
			const currentMem = canonical ? await readProjectMemory(this.vaultPath, canonical) : null;
			const currentIndex = await readConversationIndex(this.vaultPath, canonical).catch(() => null);
			const existingEntry = currentIndex?.entries[ref];
			const watermark = currentMem?.sessions[ref];
			const prevCount = watermark?.messageCount ?? 0;
			if (!opts.archiving && !opts.force && opts.messageCount <= prevCount && prevCount > 0) {
				return { memory: currentMem };
			}
			const titleLocked = Boolean(opts.titleLocked || watermark?.titleLocked);
			const newTurns =
				!opts.archiving && prevCount > 0 && prevCount < opts.turns.length ? opts.turns.slice(prevCount) : opts.turns;
			if (!newTurns.length) return { memory: currentMem };

			const existingDigest = existingEntry
				? {
						summary: existingEntry.summary,
						decisions: existingEntry.decisions,
						topics: existingEntry.topics,
						filesTouched: existingEntry.filesTouched,
					}
				: null;

			let skillContext: string | null = null;
			if (canonical && this.settings.skillEvolutionMode !== "off") {
				await this.ensurePackCatalog();
				const projResolved = resolveProjectTabModeState({
					catalog: this.packCatalogCache,
					projectKey: canonical,
					projectCatalog: this.projectCatalog,
					projectFrontmatter: this.readProjectModeFrontmatter(canonical),
					savedDefaults: this.settings.modeDefaults,
					backend: opts.backend,
				});
				const activeFunc: string[] = [];
				const activeOpin: string[] = [];
				for (const [name, prov] of projResolved.provenance.entries()) {
					if (!prov.selected || prov.source === "baseline") continue;
					const meta = this.packCatalogCache.packs.flatMap((p) => p.skills).find((s) => s.name === name);
					if (meta?.layer === "opinionated") activeOpin.push(name);
					else activeFunc.push(name);
				}
				skillContext = buildSkillEvolutionPromptContext({
					catalog: this.packCatalogCache,
					projectLabels: projResolved.labels,
					activeFunctionalSkills: activeFunc,
					activeOpinionatedSkills: activeOpin,
					allowWebSearch: this.settings.skillEvolutionWebSearch,
				});
			}

			const input = buildProjectMemoryPromptInput({
				project: canonical,
				currentMemory: currentMem,
				currentTitle: opts.currentTitle,
				titleLocked,
				newTurns,
				archiving: opts.archiving,
				existingDigest,
				skillContext,
			});

			const [piEnv, agyEnv] = await Promise.all([this.piEnv(), resolveEnv()]);
			const update = await runBackgroundMemoryModel({
				backend: opts.backend,
				input,
				cwd: this.vaultPath,
				piBinary: this.settings.piPath || "pi",
				piEnv,
				piModel: this.settings.memoryBriefingModelPi || null,
				agyBinary: this.settings.agyPath || "agy",
				agyArgs: this.settings.agyArgs.split(/\s+/).filter(Boolean),
				agyEnv,
				agyModel: this.settings.memoryBriefingModelAgy || null,
			});
			if (!update) return { memory: currentMem };

			const now = Date.now();
			let nextMem: ProjectMemory | null = currentMem;
			if (canonical && currentMem) {
				nextMem = applyProjectMemoryUpdate(currentMem, update, opts.sessionFile, opts.messageCount, now);
				await writeProjectMemory(this.vaultPath, nextMem);
				for (const view of this.chatViews()) view.invalidateProjectMemory(canonical);
			}

			const nextTitle = !titleLocked && update.conversationTitle ? update.conversationTitle : undefined;
			if (nextTitle) {
				if (opts.backend === "acp") {
					await this.setAcpSessionTitle(opts.sessionFile, nextTitle);
				}
				const holder = this.holderOf(opts.sessionFile);
				if (holder) {
					void holder.tab.applyAutoTitle(nextTitle);
				}
			}

			const fallbackDigest = buildFallbackDigest(opts.turns, nextTitle ?? opts.currentTitle);
			const modelDigest = update.conversationDigest;
			const mergedDigest = {
				summary: modelDigest?.summary || existingEntry?.summary || fallbackDigest.summary,
				decisions: modelDigest?.decisions?.length ? modelDigest.decisions : fallbackDigest.decisions,
				topics: modelDigest?.topics?.length ? modelDigest.topics : fallbackDigest.topics,
				filesTouched: modelDigest?.filesTouched?.length ? modelDigest.filesTouched : fallbackDigest.filesTouched,
			};
			await upsertConversationIndexEntry(this.vaultPath, canonical, {
				sessionRef: ref,
				sessionPath: opts.sessionFile,
				backend: opts.backend,
				title: nextTitle ?? opts.currentTitle,
				status: opts.archiving ? "archived" : "active",
				updatedAt: now,
				...(opts.archiving ? { archivedAt: now } : {}),
				messageCount: opts.messageCount,
				digest: mergedDigest,
				preserveArchived: !opts.archiving,
			}).catch((err) => console.warn("[agent-workbench] couldn't update conversation index", err));

			if (canonical && update.skillSuggestions?.length && this.settings.skillEvolutionMode !== "off") {
				void this.processSkillSuggestions(canonical, update.skillSuggestions).catch((err) =>
					console.warn("[agent-workbench] skill evolution error", err),
				);
			}

			return { title: nextTitle, memory: nextMem };
		} finally {
			this.memorySyncLocks.delete(lockKey);
		}
	}

	isSessionArchived(sessionFile: string | null | undefined): boolean {
		if (!sessionFile) return false;
		const ref = normalizeSessionRef(sessionFile);
		if (!ref) return false;
		return this.syncedState.archivedSessions?.[ref]?.value === true;
	}

	private resolveMcpCaller(params: URLSearchParams): ObsidianCallerContext {
		const tabId = params.get("tab") ?? "";
		if (tabId) {
			const tab = this.chatViews()
				.flatMap((v) => v.allTabs())
				.find((t) => t.tabId === tabId);
			if (tab) {
				return {
					project: tab.project,
					sessionFile: tab.heldSessionFile,
					target: tab.target,
					tabId: tab.tabId,
				};
			}
		}
		const sessionParam = params.get("session") || null;
		const projectParam = params.get("project") || null;
		return {
			project: projectParam || (sessionParam ? this.projectOfSession(sessionParam) : null) || this.activeProject,
			sessionFile: sessionParam,
			...(tabId ? { tabId } : {}),
		};
	}

	async archiveSession(opts: {
		sessionFile: string;
		projectKey?: string | null;
		backend?: AgentBackend;
		title?: string;
		turns?: ConversationTurnExcerpt[];
		titleLocked?: boolean;
		target?: ExecutionTarget;
	}): Promise<{ ok: boolean }> {
		const ref = normalizeSessionRef(opts.sessionFile);
		if (!ref) return { ok: false };
		const projectKey =
			opts.projectKey !== undefined
				? canonicalProjectKey(opts.projectKey, this.projectCatalog)
				: this.projectOfSession(opts.sessionFile);
		const backend: AgentBackend = opts.backend ?? (opts.sessionFile.startsWith("acp:") ? "acp" : "pi");
		const title = opts.title?.trim() || (backend === "acp" ? "Agy session" : "Pi session");
		const now = Date.now();

		await this.updateSyncedState(
			(cur) => setSyncedSessionArchived(cur, ref, true, now, this.deviceName),
			{ refreshUi: true },
		);

		if (this.settings.lastSessionFile && normalizeSessionRef(this.settings.lastSessionFile) === ref) {
			this.settings.lastSessionFile = "";
			await this.saveSettings();
		}

		if (this.useRemote(opts.target)) {
			void this.remoteClient
				.archiveSession({
					sessionFile: opts.sessionFile,
					projectKey,
					backend,
					title,
					turns: opts.turns,
					titleLocked: opts.titleLocked,
				})
				.catch((err) => console.warn("[agent-workbench] remote archive failed", err));
			return { ok: true };
		}

		if (this.hasLocalFs) {
			void this.feedArchivedSessionLocally({
				sessionFile: opts.sessionFile,
				ref,
				projectKey,
				backend,
				title,
				turns: opts.turns,
				titleLocked: opts.titleLocked,
			}).catch((err) => console.warn("[agent-workbench] archive feed failed", err));
		}

		return { ok: true };
	}

	private async feedArchivedSessionLocally(opts: {
		sessionFile: string;
		ref: string;
		projectKey: string | null;
		backend: AgentBackend;
		title: string;
		turns?: ConversationTurnExcerpt[];
		titleLocked?: boolean;
	}): Promise<void> {
		const now = Date.now();
		let turns = opts.turns?.length ? opts.turns : [];
		if (!turns.length) {
			const diskTurns = await readSessionTranscriptTurns(opts.sessionFile, { sessionDirs: this.sessionDirectories() });
			turns = diskTurns.map((t) => ({ role: t.role, text: t.text }));
		}

		if (!turns.length) {
			await upsertConversationIndexEntry(this.vaultPath, opts.projectKey, {
				sessionRef: opts.ref,
				sessionPath: opts.sessionFile,
				backend: opts.backend,
				title: opts.title,
				status: "archived",
				updatedAt: now,
				archivedAt: now,
				messageCount: 0,
				digest: { summary: opts.title },
			}).catch(() => {});
			return;
		}

		// Persist deterministic fallback immediately so the archived entry is searchable even if the model fails or is disabled.
		const fallback = buildFallbackDigest(turns, opts.title);
		await upsertConversationIndexEntry(this.vaultPath, opts.projectKey, {
			sessionRef: opts.ref,
			sessionPath: opts.sessionFile,
			backend: opts.backend,
			title: opts.title,
			status: "archived",
			updatedAt: now,
			archivedAt: now,
			messageCount: turns.length,
			digest: fallback,
		}).catch(() => {});

		if (this.settings.projectMemoryEnabled) {
			await this.syncConversationMemory({
				projectKey: opts.projectKey,
				sessionFile: opts.sessionFile,
				backend: opts.backend,
				currentTitle: opts.title,
				turns,
				messageCount: turns.length,
				titleLocked: opts.titleLocked,
				target: "local",
				archiving: true,
				force: true,
			});
		}
	}

	private resolveConversationQueryScope(rawProject: string | undefined, caller?: ObsidianCallerContext): string | "all" {
		const trimmed = rawProject?.trim();
		if (trimmed === "all" || trimmed === "*") return "all";
		if (trimmed) {
			const options = this.listProjects();
			const lower = trimmed.toLowerCase();
			const matched = options.find(
				(o) => sameProject(o.key, trimmed, this.projectCatalog) || o.label.toLowerCase() === lower,
			);
			return matched ? matched.key : (canonicalProjectKey(trimmed, this.projectCatalog) ?? trimmed);
		}
		const fallback = canonicalProjectKey(caller?.project ?? this.activeProject, this.projectCatalog);
		return fallback ?? "all";
	}

	private matchesQueryScope(project: string | null | undefined, scope: string | "all"): boolean {
		if (scope === "all") return true;
		if (!project) return false;
		return sameProject(project, scope, this.projectCatalog);
	}

	async queryConversations(request: ConversationsRequest, caller?: ObsidianCallerContext): Promise<Record<string, unknown>> {
		if (!this.hasLocalFs) {
			return await this.remoteClient.queryConversations(request, caller);
		}
		await this.refreshSyncedStateFromDisk(false);

		const scope = this.resolveConversationQueryScope(request.project, caller);
		const archivedSet = archivedSessionsFromSyncedState(this.syncedState);
		const callerRef = caller?.sessionFile ? normalizeSessionRef(caller.sessionFile) : "";

		// Live open tabs
		const openTabs = this.chatViews().flatMap((v) => v.allTabs());
		const openTabByRef = new Map<string, ChatSession>();
		const openTabList: Array<{ ref: string; tab: ChatSession; project: string | null; isCurrent: boolean }> = [];
		for (const tab of openTabs) {
			const ref = tab.heldSessionFile ? normalizeSessionRef(tab.heldSessionFile) : `tab:${tab.tabId}`;
			if (tab.heldSessionFile && archivedSet.has(ref)) continue;
			const hasContent = Boolean(tab.heldSessionFile) || tab.getTurnExcerpts().length > 0;
			if (!hasContent) continue;
			const proj = tab.project ? canonicalProjectKey(tab.project, this.projectCatalog) : null;
			const isCurrent = Boolean(
				(caller?.tabId && tab.tabId === caller.tabId) ||
					(callerRef && tab.heldSessionFile && ref === callerRef),
			);
			openTabByRef.set(ref, tab);
			openTabList.push({ ref, tab, project: proj, isCurrent });
		}

		// Indexed entries (scoped or cross-project)
		const indexes =
			scope === "all"
				? await listAllConversationIndexes(this.vaultPath)
				: [await readConversationIndex(this.vaultPath, scope)];
		const indexedByRef = new Map<string, ConversationIndexEntry>();
		for (const idx of indexes) {
			for (const [ref, entry] of Object.entries(idx.entries)) {
				const prev = indexedByRef.get(ref);
				if (!prev || entry.updatedAt >= prev.updatedAt) {
					indexedByRef.set(ref, entry);
				}
			}
		}

		const mode = request.mode ?? "list";

		// Helper to load live or disk turns for any conversation id/entry
		const loadTurnsFor = async (ref: string, sessionPath?: string): Promise<TranscriptTurn[]> => {
			const liveTab = openTabByRef.get(ref);
			if (liveTab) {
				const live = await liveTab.captureTurnExcerpts();
				if (live.length) return live.map((t, index) => ({ index, role: t.role, text: t.text }));
			}
			const pathToRead = sessionPath || liveTab?.heldSessionFile || ref;
			if (pathToRead.startsWith("tab:")) return [];
			return await readSessionTranscriptTurns(pathToRead, { sessionDirs: this.sessionDirectories() });
		};

		// mode: "read" searches across ALL indexes if needed so an id returned from any query works seamlessly
		if (mode === "read") {
			const rawId = request.id?.trim();
			if (!rawId) throw new Error('Give a conversation "id" returned by list or search.');
			const ref = rawId.startsWith("tab:") ? rawId : normalizeSessionRef(rawId);
			let entry = indexedByRef.get(ref);
			if (!entry && scope !== "all") {
				const allIdx = await listAllConversationIndexes(this.vaultPath);
				for (const idx of allIdx) {
					if (idx.entries[ref]) {
						entry = idx.entries[ref];
						break;
					}
				}
			}
			const liveTab = openTabByRef.get(ref);
			const isArchived = archivedSet.has(ref) || entry?.status === "archived";
			const sessionPath = liveTab?.heldSessionFile ?? entry?.sessionPath ?? (ref.startsWith("tab:") ? undefined : ref);
			const turns = await loadTurnsFor(ref, sessionPath);
			if (!entry && !liveTab && !turns.length) {
				throw new Error(`Conversation not found: ${rawId}`);
			}
			const transcript = paginateTranscriptTurns(turns, request.offset ?? 0, request.limit ?? 20);
			const project = liveTab?.project ?? entry?.project ?? (ref.startsWith("tab:") ? null : this.projectOfSession(ref));
			return {
				id: ref,
				project,
				status: isArchived ? "archived" : "active",
				...(liveTab ? { state: liveTab.isBusy ? "open-busy" : "open-idle" } : {}),
				backend: liveTab?.backend ?? entry?.backend ?? (ref.startsWith("acp:") ? "acp" : "pi"),
				title: liveTab?.title ?? entry?.title ?? ref,
				updatedAt: entry?.updatedAt ?? Date.now(),
				...(entry?.archivedAt !== undefined ? { archivedAt: entry.archivedAt } : {}),
				digest: entry
					? {
							summary: entry.summary,
							decisions: entry.decisions,
							topics: entry.topics,
							filesTouched: entry.filesTouched,
						}
					: null,
				transcript,
			};
		}

		// Collect unarchived closed recent sessions (Pi + Agy)
		const [piSessions, acpSessions] = await Promise.all([
			listSessions(this.sessionDirectories()).catch(() => [] as SessionSummary[]),
			this.listAcpSessions().catch(() => [] as SessionSummary[]),
		]);
		const recentSessions = [...piSessions, ...acpSessions].sort((a, b) => b.mtime - a.mtime);

		const activeEntries: Array<ConversationIndexEntry & { state: "open-busy" | "open-idle" | "closed"; isCurrent: boolean }> = [];
		const seenActiveRefs = new Set<string>();

		for (const item of openTabList) {
			if (!this.matchesQueryScope(item.project, scope)) continue;
			const idx = indexedByRef.get(item.ref);
			const liveCount = item.tab.getTurnExcerpts().length;
			seenActiveRefs.add(item.ref);
			activeEntries.push({
				sessionRef: item.ref,
				sessionPath: item.tab.heldSessionFile ?? undefined,
				project: item.project,
				backend: item.tab.backend,
				title: item.tab.title,
				status: "active",
				state: item.tab.isBusy ? "open-busy" : "open-idle",
				isCurrent: item.isCurrent,
				updatedAt: Math.max(idx?.updatedAt ?? 0, Date.now()),
				messageCount: Math.max(idx?.messageCount ?? 0, liveCount),
				summary: idx?.summary ?? "",
				decisions: idx?.decisions ?? [],
				topics: idx?.topics ?? [],
				filesTouched: idx?.filesTouched ?? [],
			});
		}

		for (const session of recentSessions) {
			const ref = normalizeSessionRef(session.path);
			if (!ref || archivedSet.has(ref) || seenActiveRefs.has(ref)) continue;
			const proj = this.projectOfSession(session.path) ?? indexedByRef.get(ref)?.project ?? null;
			if (!this.matchesQueryScope(proj, scope)) continue;
			const idx = indexedByRef.get(ref);
			seenActiveRefs.add(ref);
			activeEntries.push({
				sessionRef: ref,
				sessionPath: session.path,
				project: proj,
				backend: session.path.startsWith("acp:") ? "acp" : "pi",
				title: session.title || idx?.title || ref,
				status: "active",
				state: "closed",
				isCurrent: Boolean(callerRef && ref === callerRef),
				updatedAt: Math.max(session.mtime, idx?.updatedAt ?? 0),
				messageCount: idx?.messageCount ?? 0,
				summary: idx?.summary ?? "",
				decisions: idx?.decisions ?? [],
				topics: idx?.topics ?? [],
				filesTouched: idx?.filesTouched ?? [],
			});
		}

		const archivedEntries: ConversationIndexEntry[] = [];
		const seenArchivedRefs = new Set<string>();
		for (const entry of indexedByRef.values()) {
			if (entry.status !== "archived" && !archivedSet.has(entry.sessionRef)) continue;
			if (!this.matchesQueryScope(entry.project, scope)) continue;
			seenArchivedRefs.add(entry.sessionRef);
			archivedEntries.push({ ...entry, status: "archived" });
		}
		// Synthesize minimal entries for any archived session not yet written to the index (e.g. mid-feed).
		for (const ref of archivedSet) {
			if (seenArchivedRefs.has(ref)) continue;
			const proj = this.projectOfSession(ref);
			if (!this.matchesQueryScope(proj, scope)) continue;
			const stamp = this.syncedState.archivedSessions[ref]?.updatedAt ?? 0;
			archivedEntries.push({
				sessionRef: ref,
				project: proj,
				backend: ref.startsWith("acp:") ? "acp" : "pi",
				title: ref.startsWith("acp:") ? this.acpSessionTitle(ref) ?? "Agy session" : ref,
				status: "archived",
				updatedAt: stamp,
				archivedAt: stamp,
				messageCount: 0,
				summary: "",
				decisions: [],
				topics: [],
				filesTouched: [],
			});
		}
		archivedEntries.sort((a, b) => (b.archivedAt ?? b.updatedAt) - (a.archivedAt ?? a.updatedAt));

		const statusFilter = request.status ?? "all";
		const limit = Math.min(Math.max(1, Math.round(request.limit ?? 20)), 50);

		if (mode === "list") {
			const active =
				statusFilter === "archived"
					? []
					: activeEntries.slice(0, limit).map((e) => ({
							id: e.sessionRef,
							project: e.project,
							backend: e.backend,
							title: e.title,
							state: e.state,
							isCurrent: e.isCurrent,
							updatedAt: e.updatedAt,
							messageCount: e.messageCount,
							...(e.summary ? { summary: e.summary } : {}),
							...(e.topics.length ? { topics: e.topics } : {}),
						}));
			const archived =
				statusFilter === "active"
					? []
					: archivedEntries.slice(0, limit).map((e) => ({
							id: e.sessionRef,
							project: e.project,
							backend: e.backend,
							title: e.title,
							updatedAt: e.updatedAt,
							...(e.archivedAt !== undefined ? { archivedAt: e.archivedAt } : {}),
							messageCount: e.messageCount,
							...(e.summary ? { summary: e.summary } : {}),
							...(e.decisions.length ? { decisions: e.decisions } : {}),
							...(e.topics.length ? { topics: e.topics } : {}),
							...(e.filesTouched.length ? { filesTouched: e.filesTouched } : {}),
						}));
			return { project: scope, active, archived };
		}

		if (mode === "search") {
			const query = request.query?.trim() ?? "";
			if (!query) throw new Error('Give search keywords in "query".');
			const pool: ConversationIndexEntry[] = [
				...(statusFilter === "archived" ? [] : activeEntries),
				...(statusFilter === "active" ? [] : archivedEntries),
			];
			const hits = await searchConversationEntries({
				query,
				entries: pool,
				includeTranscripts: request.includeTranscripts !== false,
				readTurns: (entry) => loadTurnsFor(entry.sessionRef, entry.sessionPath),
				limit,
			});
			return { project: scope, query, status: statusFilter, hits };
		}

		throw new Error(`Unknown conversations mode: ${String(mode)}`);
	}

	async syncProjectMemoryNow(projectKey: string): Promise<void> {
		const canonical = canonicalProjectKey(projectKey, this.projectCatalog);
		if (!canonical) return;
		const matchingTabs: ChatSession[] = [];
		for (const view of this.chatViews()) {
			for (const tab of view.allTabs()) {
				if (sameProject(tab.project, canonical, this.projectCatalog)) {
					matchingTabs.push(tab);
				}
			}
		}
		if (!matchingTabs.length) {
			new Notice(`No open conversations in "${projectDisplayName(canonical, this.projectCatalog)}" to sync.`);
			return;
		}
		let synced = 0;
		for (const tab of matchingTabs) {
			const ok = await tab.syncMemoryNow(true);
			if (ok) synced++;
		}
		new Notice(
			synced > 0
				? `Synced project memory for "${projectDisplayName(canonical, this.projectCatalog)}".`
				: `Project memory for "${projectDisplayName(canonical, this.projectCatalog)}" is already up to date.`,
		);
	}

	async saveModeDefaults(defaults: ModeDefaults | null, target?: ExecutionTarget): Promise<void> {
		this.settings.modeDefaults = defaults ? normalizeModeDefaults(defaults) : null;
		await this.saveSettings();
		if (this.useRemote(target)) {
			await this.remoteClient.saveModeDefaults(this.settings.modeDefaults).catch(() => {});
		}
	}

	resolveModeForTab(state: TabModeState | null | undefined, backend: AgentBackend): ResolvedModeRuntime {
		const effective = state ?? this.seedModeStateForProject(this.activeProject);
		return resolveModeRuntime(this.packCatalogCache, effective, backend);
	}

	scheduleIdleReap(delayMs = 800): void {
		if (!this.hasLocalFs) return;
		if (this.idleReapTimer !== null) window.clearTimeout(this.idleReapTimer);
		this.idleReapTimer = window.setTimeout(() => {
			this.idleReapTimer = null;
			void this.reapIdleBackgroundTabs();
		}, delayMs);
	}

	async reapIdleBackgroundTabs(overrideMax?: number): Promise<number> {
		if (!this.hasLocalFs || this.reapingIdle) return 0;
		this.reapingIdle = true;
		try {
			const views = this.chatViews();
			const entries: { tab: ChatSession; isActive: boolean }[] = [];
			for (const view of views) {
				const active = view.activeTab();
				for (const tab of view.allTabs()) {
					entries.push({ tab, isActive: tab === active });
				}
			}
			const maxIdleBackground = overrideMax ?? (this.settings.maxIdleBackgroundAgents ?? 1);
			const idleMinutes = this.settings.idleUnloadMinutes ?? 10;
			const idleTtlMs = overrideMax === 0 ? 0 : Math.max(0, idleMinutes) * 60_000;
			const indices = pickIdleTabsToUnload(
				entries.map((entry, index) => ({
					index,
					isActive: entry.isActive,
					canAutoUnload: entry.tab.canAutoUnload,
					lastActiveAt: entry.tab.lastActivityTimestamp,
				})),
				{ maxIdleBackground, idleTtlMs, now: Date.now() },
			);
			let unloaded = 0;
			for (const idx of indices) {
				const tab = entries[idx]?.tab;
				if (!tab || !tab.canAutoUnload) continue;
				await tab.unload();
				unloaded++;
			}
			return unloaded;
		} finally {
			this.reapingIdle = false;
		}
	}

	invalidateProjectCaches(opts: { briefs?: boolean; projects?: boolean } = { briefs: true, projects: true }): void {
		if (opts.briefs) this.briefsCache = null;
		if (opts.projects) this.projectsCache = null;
	}

	private ensureBriefsCache(): NonNullable<typeof this.briefsCache> {
		const folder = this.conversationsFolder;
		if (this.briefsCache && this.briefsCache.folder === folder) return this.briefsCache;
		const briefs = listConversationBriefs(this.app, folder);
		const briefPaths = new Set<string>();
		const sessionProjects = new Map<string, string>();
		for (const brief of briefs) {
			briefPaths.add(brief.path);
			if (brief.project) {
				for (const sessionRef of brief.sessions) {
					if (!sessionProjects.has(sessionRef)) sessionProjects.set(sessionRef, brief.project);
				}
			}
		}
		this.briefsCache = { folder, briefs, briefPaths, sessionProjects };
		return this.briefsCache;
	}

	listBriefs(): ConversationBrief[] {
		return this.ensureBriefsCache().briefs;
	}

	get hasLocalFs(): boolean {
		return !Platform.isMobile && this.app.vault.adapter instanceof FileSystemAdapter;
	}

	get isRemote(): boolean {
		return !this.hasLocalFs;
	}

	get deviceName(): string {
		return normalizeHostName(this.settings.deviceName) || normalizeHostName(hostname()) || (this.hasLocalFs ? "desktop" : "mobile");
	}

	get remoteHostName(): string {
		return (
			normalizeHostName(this.remoteClient.hostName) ||
			normalizeHostName(this.settings.remoteHostName) ||
			"remote"
		);
	}

	get canUseRemote(): boolean {
		return !this.hasLocalFs || (this.settings.remoteEnabled && this.remoteClient.configured);
	}

	get canChooseTarget(): boolean {
		return this.hasLocalFs && this.settings.remoteEnabled && this.remoteClient.configured;
	}

	get defaultTarget(): ExecutionTarget {
		if (!this.hasLocalFs) return "remote";
		return this.canChooseTarget ? this.settings.defaultExecutionTarget : "local";
	}

	useRemote(target?: ExecutionTarget): boolean {
		if (!this.hasLocalFs) return true;
		if (target) return target === "remote";
		return false;
	}

	hostNameForTarget(target: ExecutionTarget): string {
		return target === "remote" ? this.remoteHostName : this.deviceName;
	}

	knownHosts(): Array<{ name: string; entry: KnownHostEntry }> {
		return Object.entries(this.syncedState.knownHosts)
			.map(([name, entry]) => ({ name, entry }))
			.sort((a, b) => b.entry.updatedAt - a.entry.updatedAt);
	}

	async setDefaultTarget(target: ExecutionTarget): Promise<void> {
		if (!this.hasLocalFs) return;
		if (this.settings.defaultExecutionTarget === target) return;
		this.settings.defaultExecutionTarget = target;
		await this.saveSettings();
		for (const view of this.chatViews()) view.refreshProjectUi();
	}

	hostOfSession(sessionFile: string | null | undefined): string | null {
		if (!sessionFile) return null;
		const ref = normalizeSessionRef(sessionFile);
		if (!ref) return null;
		return this.syncedState.sessionHosts[ref]?.value ?? null;
	}

	async setSessionHost(sessionFile: string | null, hostName: string | null): Promise<void> {
		if (!sessionFile) return;
		const ref = normalizeSessionRef(sessionFile);
		if (!ref) return;
		const norm = normalizeHostName(hostName) || null;
		if (this.hostOfSession(ref) === norm) return;
		await this.updateSyncedState((cur) => setSyncedSessionHost(cur, ref, norm, Date.now(), this.deviceName));
	}

	private syncedStatePath(): string {
		const dir = this.manifest.dir || `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
		return `${dir}/${SYNCED_STATE_FILENAME}`;
	}

	private projectSyncedStateToSettings(state: SyncedWorkbenchState): void {
		this.syncedState = state;
		this.settings.projectCatalog = state.projectCatalog;
		this.settings.sessionProjects = projectMapFromSyncedState(state);
		this.settings.acpSessionTitles = acpTitlesFromSyncedState(state);
		this.catalogCacheRaw = null;
		this.catalogCacheNorm = null;
		this.invalidateProjectCaches({ projects: true });
	}

	private async readSyncedStateFromDisk(): Promise<{ state: SyncedWorkbenchState; mtime: number; exists: boolean }> {
		const path = this.syncedStatePath();
		const adapter = this.app.vault.adapter as { stat?: (p: string) => Promise<{ mtime: number } | null>; read?: (p: string) => Promise<string> };
		if (typeof adapter?.stat !== "function" || typeof adapter?.read !== "function") {
			return { state: createEmptySyncedState(), mtime: 0, exists: false };
		}
		try {
			const stat = await adapter.stat(path);
			if (!stat) return { state: createEmptySyncedState(), mtime: 0, exists: false };
			const raw = await adapter.read(path);
			return { state: normalizeSyncedState(JSON.parse(raw)), mtime: stat.mtime, exists: true };
		} catch {
			return { state: createEmptySyncedState(), mtime: 0, exists: false };
		}
	}

	private async writeSyncedStateToDisk(state: SyncedWorkbenchState): Promise<void> {
		const path = this.syncedStatePath();
		const adapter = this.app.vault.adapter as { write?: (p: string, data: string) => Promise<void>; stat?: (p: string) => Promise<{ mtime: number } | null> };
		if (typeof adapter?.write !== "function") return;
		try {
			await adapter.write(path, serializeSyncedState(state));
			const stat = typeof adapter.stat === "function" ? await adapter.stat(path).catch(() => null) : null;
			if (stat) this.syncedStateMtime = stat.mtime;
		} catch (err) {
			console.warn("[pi-workbench] couldn't write shared-state.json", err);
		}
	}

	private async updateSyncedState(
		mutator?: (current: SyncedWorkbenchState) => SyncedWorkbenchState,
		opts?: { pushRemote?: boolean; refreshUi?: boolean },
	): Promise<SyncedWorkbenchState> {
		const run = async (): Promise<SyncedWorkbenchState> => {
			const disk = await this.readSyncedStateFromDisk();
			let next = disk.exists ? mergeSyncedStates(this.syncedState, disk.state) : this.syncedState;
			const beforeJson = serializeSyncedState(next);
			if (mutator) next = mutator(next);
			const afterJson = serializeSyncedState(next);
			const diskJson = disk.exists ? serializeSyncedState(disk.state) : "";
			this.projectSyncedStateToSettings(next);
			if (!disk.exists || afterJson !== diskJson) {
				await this.writeSyncedStateToDisk(next);
			} else if (disk.mtime) {
				this.syncedStateMtime = disk.mtime;
			}
			if (afterJson !== beforeJson || !disk.exists) {
				await this.saveSettings();
			}
			if (opts?.refreshUi) {
				for (const view of this.chatViews()) view.refreshProjectUi();
			}
			return next;
		};
		const task = this.syncedStateQueue.then(run, run);
		this.syncedStateQueue = task.then(
			() => undefined,
			() => undefined,
		);
		const result = await task;
		if (opts?.pushRemote !== false && this.canUseRemote) {
			void this.syncStateWithRemote();
		}
		return result;
	}

	async refreshSyncedStateFromDisk(refreshUi = true): Promise<boolean> {
		const path = this.syncedStatePath();
		const adapter = this.app.vault.adapter as { stat?: (p: string) => Promise<{ mtime: number } | null> };
		if (typeof adapter?.stat !== "function") return false;
		try {
			const stat = await adapter.stat(path);
			if (!stat || stat.mtime === this.syncedStateMtime) return false;
			const before = serializeSyncedState(this.syncedState);
			const next = await this.updateSyncedState(undefined, { pushRemote: false, refreshUi: false });
			const changed = serializeSyncedState(next) !== before;
			if (changed && refreshUi) {
				for (const view of this.chatViews()) view.refreshProjectUi();
			}
			return changed;
		} catch {
			return false;
		}
	}

	async syncStateWithRemote(): Promise<void> {
		if (!this.canUseRemote || this.remoteStateSyncInFlight) return;
		this.remoteStateSyncInFlight = true;
		try {
			const mergedFromRemote = await this.remoteClient.mergeSyncedState(this.syncedState);
			if (this.remoteClient.hostName && this.remoteClient.hostName !== this.settings.remoteHostName) {
				this.settings.remoteHostName = this.remoteClient.hostName;
				void this.saveSettings();
			}
			if (mergedFromRemote) {
				const before = serializeSyncedState(this.syncedState);
				const next = await this.updateSyncedState(
					(cur) => mergeSyncedStates(cur, mergedFromRemote),
					{ pushRemote: false, refreshUi: false },
				);
				if (serializeSyncedState(next) !== before) {
					for (const view of this.chatViews()) view.refreshProjectUi();
				}
			}
		} catch {
			// Remote host may be offline; Syncthing shared-state.json still works locally.
		} finally {
			this.remoteStateSyncInFlight = false;
		}
	}

	get vaultPath(): string {
		const adapter = this.app.vault.adapter;
		if (adapter instanceof FileSystemAdapter) return adapter.getBasePath();
		return this.remoteClient.vaultPath || "/";
	}

	get conversationsFolder(): string {
		return normalizeFolderPath(this.settings.conversationsFolder);
	}

	get projectCatalog(): ProjectCatalogConfig {
		if (this.catalogCacheNorm && this.catalogCacheRaw === this.settings.projectCatalog) {
			return this.catalogCacheNorm;
		}
		const norm = normalizeProjectCatalog(this.settings.projectCatalog);
		this.settings.projectCatalog = norm;
		this.catalogCacheRaw = norm;
		this.catalogCacheNorm = norm;
		return norm;
	}

	get activeProject(): string | null {
		return activeRealProjectOfScope(this.settings.activeProject, this.projectCatalog);
	}

	get projectScope(): ProjectScopeSelection {
		return normalizeProjectScope(this.settings.activeProject, this.projectCatalog);
	}

	async setProjectScope(scope: ProjectScopeSelection): Promise<void> {
		return this.setActiveProject(scope);
	}

	async setActiveProject(project: ProjectScopeSelection): Promise<void> {
		const catalog = this.projectCatalog;
		const norm = normalizeProjectScope(project, catalog);
		const realProj = activeRealProjectOfScope(norm, catalog);
		const alreadyLoaded = !realProj || catalog.loaded.some((k) => sameProject(k, realProj, catalog));
		const currentScope = this.projectScope;
		const unchanged =
			norm === currentScope ||
			(Boolean(realProj) &&
				Boolean(currentScope) &&
				!isNoProjectScope(currentScope) &&
				sameProject(currentScope, realProj, catalog));
		if (alreadyLoaded && unchanged) {
			return;
		}
		if (realProj && !alreadyLoaded) {
			const nextCatalog = normalizeProjectCatalog({
				...catalog,
				loaded: [...catalog.loaded, realProj],
				hidden: catalog.hidden.filter((k) => !sameProject(k, realProj, catalog)),
			});
			this.settings.activeProject = realProj;
			await this.updateSyncedState((cur) => setSyncedProjectCatalog(cur, nextCatalog, Date.now()));
		} else {
			this.settings.activeProject = norm;
			await this.saveSettings();
		}
		for (const view of this.chatViews()) view.onProjectScopeChanged();
	}

	async unloadProject(project: string): Promise<void> {
		const catalog = this.projectCatalog;
		const norm = canonicalProjectKey(project, catalog);
		if (!norm) return;
		for (const view of this.chatViews()) {
			const ok = await view.unloadTabsForProject(norm);
			if (!ok) return;
		}
		const remainingLoaded = catalog.loaded.filter((k) => !sameProject(k, norm, catalog));
		const nextCatalog = normalizeProjectCatalog({
			...catalog,
			loaded: remainingLoaded,
		});
		if (this.activeProject && sameProject(this.activeProject, norm, catalog)) {
			this.settings.activeProject = remainingLoaded[0] ?? null;
		}
		await this.updateSyncedState((cur) => setSyncedProjectCatalog(cur, nextCatalog, Date.now()));
		for (const view of this.chatViews()) view.onProjectScopeChanged();
		new Notice(`Unloaded ${projectDisplayName(norm, this.projectCatalog)}.`);
	}

	async createProjectInteractive(initialName?: string): Promise<void> {
		await this.ensurePackCatalog();
		const catalog = this.projectCatalog;
		const res = await promptCreateProject(this.app, {
			initialName,
			existingLabels: allKnownProjectLabels(catalog, this.listProjects()),
			packCatalog: this.packCatalogCache,
			projectCatalog: catalog,
		});
		if (!res) return;

		let projectKey: string | null = null;
		const custom = [...catalog.custom];

		if (res.folder) {
			const safeName = res.name.replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim();
			if (!safeName) return;
			const folder = normalizeFolderPath(res.folder);
			if (folder && !this.app.vault.getAbstractFileByPath(folder)) {
				await this.app.vault.createFolder(folder).catch(() => {});
			}
			const notePath = folder ? `${folder}/${safeName}.md` : `${safeName}.md`;
			const existing = this.app.vault.getAbstractFileByPath(notePath);
			if (!(existing instanceof TFile)) {
				const today = new Date().toISOString().slice(0, 10);
				const labelYaml = res.labels.length ? `\nagent-labels:\n${res.labels.map((l) => `  - ${l}`).join("\n")}` : "";
				const content = `---\ndate: ${today}\ntags:\n  - project\nstatus: active${labelYaml}\n---\n\n`;
				await this.app.vault.create(notePath, content);
			}
			projectKey = `[[${notePath.replace(/\.md$/i, "")}]]`;
		} else {
			projectKey = normalizeProjectKey(res.name);
			if (projectKey && !custom.some((k) => sameProject(k, projectKey, catalog))) {
				custom.push(projectKey);
			}
		}

		if (!projectKey) return;

		const nextProjectLabels = { ...catalog.projectLabels };
		const normLabels = normalizeLabelList(res.labels);
		if (normLabels.length) nextProjectLabels[projectKey] = normLabels;

		const nextCatalog = normalizeProjectCatalog({
			...catalog,
			loaded: [...catalog.loaded, projectKey],
			custom,
			projectLabels: nextProjectLabels,
			hidden: catalog.hidden.filter((k) => !sameProject(k, projectKey, catalog)),
		});
		this.settings.activeProject = projectKey;
		await this.updateSyncedState((cur) => setSyncedProjectCatalog(cur, nextCatalog, Date.now()));
		for (const view of this.chatViews()) view.onProjectScopeChanged();
		new Notice(`Created and loaded project "${projectDisplayName(projectKey, this.projectCatalog)}".`);
	}

	async organizeProjectsInteractive(defaultBackend?: AgentBackend): Promise<void> {
		const projects = this.listProjects();
		const catalog = this.projectCatalog;
		const action = await promptOrganizeProjects(this.app, {
			projects,
			catalog,
			defaultBackend: defaultBackend ?? this.settings.backend,
		});
		if (!action) return;

		if (action.kind === "unload-inactive") {
			const active = this.activeProject;
			const toUnload = catalog.loaded.filter((k) => !active || !sameProject(k, active, catalog));
			for (const proj of toUnload) {
				await this.unloadProject(proj);
			}
			if (!toUnload.length) new Notice("No other loaded projects to unload.");
			return;
		}

		if (action.kind === "reset") {
			const active = this.activeProject;
			const nextCatalog = normalizeProjectCatalog({
				...DEFAULT_PROJECT_CATALOG,
				loaded: active ? [active] : [],
				custom: catalog.custom,
			});
			await this.updateSyncedState((cur) => setSyncedProjectCatalog(cur, nextCatalog, Date.now()));
			for (const view of this.chatViews()) view.onProjectScopeChanged();
			new Notice("Reset project groups, labels, merges, and hidden list.");
			return;
		}

		const prompt = buildOrganizeProjectsPrompt({
			userInstruction: action.instruction,
			projects,
			catalog,
			activeProject: this.activeProject,
		});
		const view = await this.activateView();
		if (!view) return;
		await view.openFreshTabWithPrompt(prompt, {
			backend: action.backend,
			autoSend: true,
			project: this.activeProject,
		});
	}

	async applyProjectOrganization(
		patch: ProjectCatalogPatch & { activeProject?: string | null; setActiveProject?: boolean },
	): Promise<{ activeProject: string | null; catalog: ProjectCatalogConfig; projects: ProjectOption[] }> {
		let next = applyProjectCatalogPatch(this.projectCatalog, patch);
		let nextActive: ProjectScopeSelection = patch.setActiveProject
			? normalizeProjectScope(patch.activeProject, next)
			: normalizeProjectScope(this.settings.activeProject, next);
		const realNext = activeRealProjectOfScope(nextActive, next);
		if (realNext && !next.loaded.some((k) => sameProject(k, realNext, next))) {
			next = normalizeProjectCatalog({
				...next,
				loaded: [...next.loaded, realNext],
				hidden: next.hidden.filter((k) => !sameProject(k, realNext, next)),
			});
		}
		this.settings.activeProject = nextActive;
		await this.updateSyncedState((cur) => setSyncedProjectCatalog(cur, next, Date.now()));
		this.refreshProjectSkillsAcrossTabs();
		for (const view of this.chatViews()) view.onProjectScopeChanged();
		return {
			activeProject: this.activeProject,
			catalog: this.projectCatalog,
			projects: this.listProjects(),
		};
	}

	projectOfSession(sessionFile: string | null): string | null {
		if (!sessionFile) return null;
		return resolveSessionProject(
			this.app,
			sessionFile,
			this.settings.sessionProjects,
			this.conversationsFolder,
			this.projectCatalog,
			this.ensureBriefsCache().sessionProjects,
		);
	}

	async setSessionProject(sessionFile: string | null, project: string | null): Promise<void> {
		if (!sessionFile) return;
		const ref = normalizeSessionRef(sessionFile);
		if (!ref) return;
		const prevProject = this.projectOfSession(sessionFile);
		const norm = canonicalProjectKey(project, this.projectCatalog);
		await this.updateSyncedState((cur) => setSyncedSessionProject(cur, ref, norm, Date.now(), this.deviceName));
		if (this.hasLocalFs && !sameProject(prevProject, norm, this.projectCatalog)) {
			void moveConversationIndexEntry(this.vaultPath, ref, prevProject, norm).catch(() => {});
		}
		for (const view of this.chatViews()) view.onProjectScopeChanged();
	}

	async inheritSessionMetadata(
		fromSessionFile: string | null,
		toSessionFile: string | null,
		opts?: { project?: string | null; acpTitle?: string | null; backend?: AgentBackend; host?: string | null },
	): Promise<void> {
		if (!toSessionFile || fromSessionFile === toSessionFile) return;
		const toRef = normalizeSessionRef(toSessionFile);
		if (!toRef) return;

		let settingsDirty = false;
		let syncedDirty = false;
		let projectChanged = false;
		let nextProject: string | null | undefined;
		let nextAcpTitle: string | undefined;
		let nextHost: string | null | undefined;

		const sourceProject = opts?.project ?? (fromSessionFile ? this.projectOfSession(fromSessionFile) : null);
		const inherited = inheritSessionProjectEntry(this.settings.sessionProjects, fromSessionFile, toSessionFile, {
			fallbackProject: sourceProject,
			catalog: this.projectCatalog,
		});
		if (inherited.changed) {
			nextProject = inherited.project;
			syncedDirty = true;
			projectChanged = true;
		}

		if (toSessionFile.startsWith("acp:")) {
			const toId = toSessionFile.slice(4);
			const sourceTitle = (opts?.acpTitle ?? (fromSessionFile ? this.acpSessionTitle(fromSessionFile) : undefined) ?? "").trim();
			if (toId && sourceTitle && !this.settings.acpSessionTitles[toId]) {
				nextAcpTitle = sourceTitle;
				syncedDirty = true;
			}
		}

		const sourceHost = opts?.host ?? (fromSessionFile ? this.hostOfSession(fromSessionFile) : null);
		if (sourceHost && !this.hostOfSession(toSessionFile)) {
			nextHost = sourceHost;
			syncedDirty = true;
		}

		if (fromSessionFile) {
			const prevHidden = this.hiddenTodosFor(fromSessionFile);
			if (prevHidden.length && !this.settings.hiddenTodos[toSessionFile]?.length) {
				const { [toSessionFile]: _previous, ...rest } = this.settings.hiddenTodos;
				const kept = Object.entries(rest).slice(-(MAX_SESSIONS_WITH_HIDDEN_TODOS - 1));
				this.settings.hiddenTodos = Object.fromEntries([...kept, [toSessionFile, [...prevHidden]]]);
				settingsDirty = true;
			}
		}

		if (syncedDirty) {
			const now = Date.now();
			await this.updateSyncedState((cur) => {
				let next = cur;
				if (nextProject !== undefined) next = setSyncedSessionProject(next, toRef, nextProject, now, this.deviceName);
				if (nextAcpTitle) next = setSyncedAcpTitle(next, toSessionFile, nextAcpTitle, now, this.deviceName);
				if (nextHost) next = setSyncedSessionHost(next, toRef, nextHost, now, this.deviceName);
				return next;
			});
			if (projectChanged) {
				for (const view of this.chatViews()) view.refreshProjectUi();
			}
		} else if (settingsDirty) {
			await this.saveSettings();
		}

		if (fromSessionFile) {
			const brief = findBriefForSession(this.app, this.conversationsFolder, fromSessionFile);
			if (brief && !brief.sessions.includes(toRef)) {
				const backend: AgentBackend = opts?.backend ?? (toSessionFile.startsWith("acp:") ? "acp" : "pi");
				await appendSessionToBrief(this.app, brief.file, toSessionFile, backend).catch(() => {});
			}
		}
	}

	private async migrateRenamedProjectNote(oldPath: string, newPath: string): Promise<void> {
		const res = renameProjectKeyInSettings(
			{
				activeProject: this.settings.activeProject,
				sessionProjects: this.settings.sessionProjects,
				projectCatalog: this.projectCatalog,
			},
			oldPath,
			newPath,
		);
		if (!res.changed) return;
		this.settings.activeProject = res.activeProject;
		const now = Date.now();
		await this.updateSyncedState((cur) => {
			let next = setSyncedProjectCatalog(cur, res.projectCatalog, now);
			for (const [ref, proj] of Object.entries(res.sessionProjects)) {
				if (cur.sessionProjects[ref]?.value !== proj) {
					next = setSyncedSessionProject(next, ref, proj, now, this.deviceName);
				}
			}
			return next;
		});
		for (const view of this.chatViews()) view.refreshProjectUi();
	}

	listProjects(): ProjectOption[] {
		if (this.projectsCache) return this.projectsCache.options;
		const catalog = this.projectCatalog;
		const briefs = this.listBriefs();
		const options = listProjectOptions(this.app, {
			conversationsFolder: this.conversationsFolder,
			sessionProjects: this.settings.sessionProjects,
			activeProject: this.activeProject,
			catalog,
			briefs,
			archivedSessions: archivedSessionsFromSyncedState(this.syncedState),
		});
		// Bump the active project to the very top of loaded projects.
		const active = this.activeProject;
		if (active) {
			const idx = options.findIndex((o) => sameProject(o.key, active, catalog));
			if (idx > 0) {
				const [item] = options.splice(idx, 1);
				options.unshift(item);
			}
		}
		const notePaths = new Set<string>();
		for (const o of options) if (o.notePath) notePaths.add(o.notePath);
		this.projectsCache = { options, notePaths };
		return options;
	}

	async pickWorkspaceProject(): Promise<void> {
		const picked = await pickProject(this.app, {
			options: this.listProjects(),
			current: this.activeProject,
			clearLabel: "All projects",
			clearNote: "unscoped",
			placeholder: "Switch Agent Workbench project scope…",
		});
		if (picked.cancelled) return;
		await this.setActiveProject(picked.project);
		new Notice(
			picked.project
				? `Scoped workbench to ${projectDisplayName(picked.project, this.projectCatalog)}.`
				: "Project scope cleared (showing all projects).",
		);
	}

	async pickProjectForSession(current: string | null, placeholder = "Assign project to conversation…"): Promise<{ cancelled: true } | { cancelled: false; project: string | null }> {
		return pickProject(this.app, {
			options: this.listProjects(),
			current,
			clearLabel: "No project",
			clearNote: "unassigned",
			placeholder,
		});
	}

	async onload(): Promise<void> {
		const loaded = ((await this.loadData()) ?? {}) as Record<string, unknown>;
		const currentSettings = Object.fromEntries(Object.keys(DEFAULT_SETTINGS).filter((key) => key in loaded).map((key) => [key, loaded[key]])) as Partial<PiAgentSettings>;
		this.settings = {
			...DEFAULT_SETTINGS,
			...currentSettings,
			inherit: { ...DEFAULT_INHERITANCE, ...currentSettings.inherit },
			frictionLog: Array.isArray(currentSettings.frictionLog) ? currentSettings.frictionLog : [],
			sessionProjects:
				currentSettings.sessionProjects && typeof currentSettings.sessionProjects === "object"
					? { ...currentSettings.sessionProjects }
					: {},
			projectCatalog: normalizeProjectCatalog(currentSettings.projectCatalog),
		};

		// Load vault-synced state (projects, session→project mappings, Agy titles, session hosts)
		// and seed any legacy data.json entries on first run.
		const disk = await this.readSyncedStateFromDisk();
		const seeded = seedSyncedStateFromLegacy(
			disk.state,
			{
				projectCatalog: this.settings.projectCatalog,
				sessionProjects: this.settings.sessionProjects,
				acpSessionTitles: this.settings.acpSessionTitles,
			},
			Date.now(),
			this.deviceName,
		);
		this.projectSyncedStateToSettings(seeded.state);
		if (disk.mtime) this.syncedStateMtime = disk.mtime;
		if (seeded.changed || !disk.exists) {
			await this.writeSyncedStateToDisk(seeded.state);
		}
		if (this.settings.activeProject) {
			const normActive = activeRealProjectOfScope(this.settings.activeProject, this.settings.projectCatalog);
			if (normActive && !this.settings.projectCatalog.loaded.some((k) => sameProject(k, normActive, this.settings.projectCatalog))) {
				const nextCatalog = normalizeProjectCatalog({
					...this.settings.projectCatalog,
					loaded: [...this.settings.projectCatalog.loaded, normActive],
				});
				await this.updateSyncedState((cur) => setSyncedProjectCatalog(cur, nextCatalog, Date.now()), { pushRemote: false });
			}
		}
		if (this.settings.remoteHostName) {
			this.remoteClient.setCachedHostName(this.settings.remoteHostName);
		}
		addIcon("pi", PI_ICON);
		if (this.hasLocalFs) {
			void resolveEnv(); // warm the shell PATH lookup before the first spawn
			// Before any chat starts pi, whose PATH includes the launcher.
			if (this.manifest.dir) await extractBundledFiles(join(this.vaultPath, this.manifest.dir)).catch((err) => console.warn("[pi-workbench] couldn't write the bundled launcher", err));
			this.cachedAdvisorModel = readAdvisorConfig().modelKey;
			await this.syncRemoteServer();
			if (this.canUseRemote) {
				void this.syncStateWithRemote();
			}
		} else if (this.remoteClient.configured) {
			void this.refreshAdvisorModel("remote");
			void this.syncStateWithRemote();
		}

		this.addChild(this.vaultSearch);
		this.registerProjectCacheEvents();
		// Watch for external Syncthing updates to shared-state.json.
		if (typeof this.registerInterval === "function") {
			this.registerInterval(window.setInterval(() => void this.refreshSyncedStateFromDisk(true), 15_000));
		}
		if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
			const onFocus = () => {
				void this.refreshSyncedStateFromDisk(true);
				if (this.canUseRemote) void this.syncStateWithRemote();
			};
			window.addEventListener("focus", onFocus);
			if (typeof this.register === "function") {
				this.register(() => window.removeEventListener("focus", onFocus));
			}
		}
		if (this.hasLocalFs) {
			this.registerInterval(window.setInterval(() => void this.reapIdleBackgroundTabs(), 60_000));
		}
		this.registerView(VIEW_TYPE_PI, (leaf) => new ChatView(leaf, this));
		this.app.workspace.onLayoutReady(() => void this.adoptLegacyPanels());
		this.registerHoverLinkSource(VIEW_TYPE_PI, { display: "Agent Workbench", defaultMod: true });
		this.addSettingTab(new PiAgentSettingTab(this.app, this));
		this.addRibbonIcon("pi", "Open Agent Workbench", () => void this.activateView());
		this.statusBar = new StatusBar(this, () => this.chatViews(), (tab) => void this.chatViews().find((view) => view.allTabs().includes(tab))?.revealTab(tab));

		// obsidian://pi-workbench?prompt=…  puts the words in the composer of a new tab; &send=1 sends
		// them; &note=Folder/Note opens chat for that note; &session=<file name> opens that session.
		this.registerObsidianProtocolHandler("pi-workbench", (params) => void this.handleUri(params));

		this.addCommand({
			id: "advisor",
			name: "Set advisor model",
			callback: async () => (await this.activateView())?.configureAdvisor(),
		});
		this.addCommand({ id: "open", name: "Open chat", callback: () => void this.activateView() });
		this.addCommand({ id: "settings", name: "Open settings", callback: () => this.openSettings() });
		this.addCommand({
			id: "new-session",
			name: "New session",
			callback: async () => (await this.activateView())?.newSession(),
		});
		this.addCommand({ id: "new-tab", name: "New tab", callback: async () => (await this.activateView())?.newTab() });
		this.addCommand({ id: "new-pi-tab", name: "New Pi tab", callback: async () => (await this.activateView())?.newTab("pi") });
		this.addCommand({ id: "new-agy-tab", name: "New Agy tab", callback: async () => (await this.activateView())?.newTab("acp") });
		this.addCommand({
			id: "toggle-execution-host",
			name: "Switch default execution host (Local / Remote)",
			checkCallback: (checking) => {
				if (!this.canChooseTarget) return false;
				if (!checking) {
					const next: ExecutionTarget = this.defaultTarget === "remote" ? "local" : "remote";
					void this.setDefaultTarget(next).then(() => {
						new Notice(`New sessions will run on ${this.hostNameForTarget(next)} (${next}).`);
					});
				}
				return true;
			},
		});
		this.addCommand({
			id: "sync-workbench-state",
			name: "Sync projects and session metadata now",
			callback: async () => {
				await this.refreshSyncedStateFromDisk(true);
				if (this.canUseRemote) await this.syncStateWithRemote();
				new Notice("Synced workbench projects and session metadata.");
			},
		});
		this.addCommand({
			id: "open-for-note",
			name: "Open chat for this note",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!(file instanceof TFile) || file.extension !== "md") return false;
				if (!checking) void this.openForNote(file);
				return true;
			},
		});
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (!(file instanceof TFile) || file.extension !== "md") return;
				const proj = projectForNote(this.app, file);
				if (proj) {
					menu.addItem((i) =>
						i
							.setTitle(`Scope workbench to "${projectDisplayName(proj)}"`)
							.setIcon("folder")
							.onClick(async () => {
								await this.activateView();
								await this.setActiveProject(proj);
							}),
					);
				}
				menu.addItem((i) => i.setTitle("Open chat for this note").setIcon("pi").onClick(() => void this.openForNote(file)));
			}),
		);
		this.addCommand({
			id: "switch-project",
			name: "Open projects navigator",
			callback: async () => (await this.activateView())?.toggleProjects(),
		});
		this.addCommand({
			id: "new-project",
			name: "Create new project",
			callback: async () => {
				await this.activateView();
				await this.createProjectInteractive();
			},
		});
		this.addCommand({
			id: "organize-projects",
			name: "Organize projects with prompt",
			callback: async () => {
				await this.activateView();
				await this.organizeProjectsInteractive();
			},
		});
		this.addCommand({
			id: "manage-label-skills",
			name: "Configure label → skill mappings",
			callback: async () => {
				await this.manageLabelSkillsInteractive();
			},
		});
		this.addCommand({
			id: "manage-skills-studio",
			name: "Create or search internet for skills",
			callback: async () => {
				await this.openSkillStudioInteractive();
			},
		});
		this.addCommand({
			id: "clear-project",
			name: "Clear project scope (show all)",
			callback: () => void this.setActiveProject(null),
		});
		this.addCommand({
			id: "set-session-project",
			name: "Set project for current tab",
			callback: async () => (await this.activateView())?.setCurrentTabProject(),
		});
		this.addCommand({ id: "export-session", name: "Export conversation to a note", callback: async () => (await this.activateView())?.current().exportToNote() });
		this.addCommand({ id: "handoff-tab", name: "Handoff to fresh tab", callback: async () => (await this.activateView())?.handoffCurrentTab() });
		this.addCommand({ id: "blind-evaluate", name: "Blind review in fresh tab", callback: async () => (await this.activateView())?.blindEvaluateCurrentTab() });
		this.addCommand({ id: "session-retro", name: "Session retro (promote harness fixes)", callback: async () => (await this.activateView())?.retroCurrentTab() });
		this.addCommand({ id: "close-tab", name: "Close tab", callback: async () => (await this.activateView())?.closeCurrentTab() });
		this.addCommand({ id: "archive-session", name: "Archive current conversation", callback: async () => (await this.activateView())?.archiveCurrentTab() });
		this.addCommand({ id: "switch-tab", name: "Switch conversation", callback: async () => (await this.activateView())?.toggleConversations() });
		this.addCommand({ id: "new-panel", name: "Open another chat panel", callback: () => void this.openNewPanel() });
		this.addCommand({
			id: "sessions",
			name: "Open conversations navigator",
			callback: async () => (await this.activateView())?.toggleConversations(),
		});
		this.addCommand({
			id: "rename-session",
			name: "Rename session",
			callback: async () => (await this.activateView())?.renameCurrent(),
		});
		this.addCommand({
			id: "restart",
			name: "Reload agent",
			callback: async () => (await this.activateView())?.reload(),
		});
		this.addCommand({
			id: "sleep-idle-tabs",
			name: "Sleep idle background tabs",
			callback: async () => {
				const count = await this.reapIdleBackgroundTabs(0);
				new Notice(
					count > 0
						? `Put ${count} idle background ${count === 1 ? "tab" : "tabs"} to sleep.`
						: "No idle background tabs to sleep.",
				);
			},
		});
		this.addCommand({
			id: "add-selection",
			name: "Add selection to chat",
			editorCallback: async (editor: Editor) => {
				const selection = editor.getSelection();
				if (!selection) return;
				const quoted = selection.split("\n").map((line) => `> ${line}`).join("\n");
				(await this.activateView())?.insertText(`${quoted}\n\n`);
			},
		});
	}


	onunload(): void {
		if (this.idleReapTimer !== null) {
			window.clearTimeout(this.idleReapTimer);
			this.idleReapTimer = null;
		}
		this.mcpBridge.stop();
		void this.remoteServer?.stop();
		this.remoteServer = null;
	}

	async syncRemoteServer(): Promise<void> {
		if (!this.hasLocalFs) return;
		if (!this.settings.serverEnabled) {
			await this.remoteServer?.stop();
			this.remoteServer = null;
			return;
		}
		let settingsChanged = false;
		if (!this.settings.serverToken) {
			this.settings.serverToken = generateServerToken();
			settingsChanged = true;
		}
		if (!this.settings.remoteToken) {
			this.settings.remoteToken = this.settings.serverToken;
			settingsChanged = true;
		}
		const discovered = discoverServerUrls(this.settings.serverPort || DEFAULT_SERVER_PORT, this.settings.serverBindHost || "0.0.0.0");
		if (!this.settings.remoteUrl && discovered[0]) {
			this.settings.remoteUrl = discovered[0];
			settingsChanged = true;
		}
		if (settingsChanged) await this.saveSettings();
		if (!this.remoteServer) {
			this.remoteServer = new PiRemoteServer({
				vaultName: () => this.app.vault.getName(),
				vaultPath: () => this.vaultPath,
				hostName: () => this.deviceName,
				enabledModelPatterns: (extraArgs) => this.readEnabledModelPatterns(extraArgs, "local"),
				sessionDirectories: () => this.sessionDirectories(),
				listAcpSessions: () => this.listAcpSessions(),
				lastSessionFile: () => this.settings.lastSessionFile,
				heldSessionFiles: () => this.heldSessionFiles(),
				isSessionHeld: (file) => this.isSessionHeld(file),
				buildSpawnOptions: (file, overrides) => this.buildLocalSpawnOptions(file, overrides, true),
				buildAcpSpawnOptions: (file, overrides) => this.buildAcpSpawnOptions(file, overrides, true),
				piCommand: () => this.piCommand(),
				installedPackages: () => this.requirements.installed(),
				trashSession: (path) => shell.trashItem(path),
				swapVersion: (snap) => swapVersion(this.app, this.vaultPath, snap),
				getSyncedState: async () => {
					await this.refreshSyncedStateFromDisk(false);
					return this.syncedState;
				},
				mergeSyncedState: async (incoming) => {
					return await this.updateSyncedState(
						(cur) => mergeSyncedStates(cur, incoming),
						{ pushRemote: false, refreshUi: true },
					);
				},
				listPacks: async () => ({
					catalog: await this.loadPackCatalogFresh("local"),
					defaults: this.settings.modeDefaults,
				}),
				saveModeDefaults: async (defaults) => {
					this.settings.modeDefaults = defaults ? normalizeModeDefaults(defaults) : null;
					await this.saveSettings();
				},
				suggestBrief: async (opts) => await this.suggestBriefMetadataForTab({ ...opts, target: "local" }),
				getProjectMemory: async (projectKey) => await this.getProjectMemory(projectKey, "local"),
				toggleProjectTask: async (projectKey, taskIndex, nextStatus) =>
					await this.toggleProjectTask(projectKey, taskIndex, nextStatus, "local"),
				syncConversationMemory: async (opts) => await this.syncConversationMemory({ ...opts, target: "local" }),
				archiveSession: async (opts) => await this.archiveSession({ ...opts, target: "local" }),
				queryConversations: async (request, caller) => await this.queryConversations(request, caller),
				onSessionsChanged: () => this.chatViews().forEach((v) => v.refreshSessions()),
			});
		}
		try {
			await this.remoteServer.start({
				port: this.settings.serverPort || DEFAULT_SERVER_PORT,
				bindHost: this.settings.serverBindHost || "0.0.0.0",
				token: this.settings.serverToken,
			});
			// Advertise this host's non-secret name + URL in shared-state.json so clients can recognize it.
			void this.updateSyncedState(
				(cur) => upsertKnownHost(cur, this.deviceName, discovered[0], Date.now()),
				{ pushRemote: false, refreshUi: false },
			);
		} catch (err) {
			new Notice(`Couldn't start the Agent Workbench server: ${(err as Error).message}`);
		}
	}

	async refreshAdvisorModel(target?: ExecutionTarget): Promise<string | undefined> {
		try {
			const cfg = this.useRemote(target) ? await this.remoteClient.readAdvisorConfig() : readAdvisorConfig();
			this.cachedAdvisorModel = cfg.modelKey;
		} catch {
			// Ignore when disconnected
		}
		return this.cachedAdvisorModel;
	}

	async setAdvisorModel(modelKey: string | null, effort: string | null, target?: ExecutionTarget): Promise<void> {
		if (this.useRemote(target)) await this.remoteClient.writeAdvisorConfig(modelKey, effort);
		else writeAdvisorConfig(modelKey, effort);
		this.cachedAdvisorModel = modelKey ?? undefined;
	}

	// The scoped-models list pi works from. It is the terminal profile's, whatever the panel's own
	// separation is: which models are in scope is a choice made once in the terminal, and a copy in
	// ~/.pi/harness would drift from it. A trusted vault's own settings still override it, and
	// `--models` in Extra arguments beats both, as each does in pi.
	async readEnabledModelPatterns(extraArgs = this.settings.extraArgs, target?: ExecutionTarget): Promise<string[]> {
		if (this.useRemote(target)) return this.remoteClient.readEnabledModels(extraArgs).catch(() => []);
		const fromFlag = modelsFlagPatterns(extraArgs);
		if (fromFlag) return fromFlag;
		const layers = [join(USER_AGENT_DIR, "settings.json")];
		if (await this.vaultIsTrusted()) layers.push(this.vaultSettingsFile);
		return readEnabledModels(...layers);
	}

	async installedPackages(target?: ExecutionTarget): Promise<InstalledPackage[]> {
		if (this.useRemote(target)) return this.remoteClient.installedPackages();
		return this.requirements.installed();
	}

	async unusableMcp(target?: ExecutionTarget): Promise<{ name: string; url: string; reason: string }[]> {
		if (this.useRemote(target)) return this.remoteClient.unusableMcpServers().catch(() => []);
		return unusableMcpServers(this.vaultPath);
	}

	async loadSessionList(): Promise<{
		sessions: SessionSummary[];
		openElsewhere: Set<string>;
		remoteOffline?: boolean;
		remoteHostName?: string;
	}> {
		await this.refreshSyncedStateFromDisk(false);

		const addHeld = (set: Set<string>, files: string[]) => {
			for (const f of files) {
				set.add(f);
				const ref = normalizeSessionRef(f);
				if (ref) set.add(ref);
			}
		};

		if (!this.hasLocalFs) {
			void this.syncStateWithRemote();
			const res = await this.remoteClient.listSessions();
			const remoteName = normalizeHostName(res.hostName) || this.remoteHostName;
			if (res.hostName && res.hostName !== this.settings.remoteHostName) {
				this.settings.remoteHostName = res.hostName;
				void this.saveSettings();
			}
			const openElsewhere = new Set<string>();
			addHeld(openElsewhere, res.heldSessionFiles);
			const sessions = res.sessions
				.filter((s) => !this.isSessionArchived(s.path))
				.map((s) => ({
					...s,
					host: this.hostOfSession(s.path) ?? remoteName,
					availableOn: ["remote"] as ("local" | "remote")[],
					remotePath: s.path,
				}));
			return { sessions, openElsewhere, remoteHostName: remoteName };
		}

		const localPromise = Promise.all([listSessions(this.sessionDirectories()), this.listAcpSessions()]).then(
			([piSessions, acpSessions]) => [...piSessions, ...acpSessions],
		);

		if (!this.canUseRemote) {
			const local = await localPromise;
			const sessions = local
				.filter((s) => !this.isSessionArchived(s.path))
				.map((s) => ({
					...s,
					host: this.hostOfSession(s.path) ?? this.deviceName,
					availableOn: ["local"] as ("local" | "remote")[],
					localPath: s.path,
				}))
				.sort((a, b) => b.mtime - a.mtime);
			const openElsewhere = new Set<string>();
			addHeld(openElsewhere, this.remoteServer?.heldSessionFiles() ?? []);
			return { sessions, openElsewhere };
		}

		// Desktop client with both local execution and a configured remote host:
		// merge local + remote sessions by normalized session ref (basename for Pi, acp:<id> for Agy).
		void this.syncStateWithRemote();
		const [localRes, remoteRes] = await Promise.allSettled([localPromise, this.remoteClient.listSessions()]);
		const localSessions = localRes.status === "fulfilled" ? localRes.value : [];
		const remoteData = remoteRes.status === "fulfilled" ? remoteRes.value : null;
		const remoteOffline = remoteRes.status === "rejected";
		const remoteName = normalizeHostName(remoteData?.hostName) || this.remoteHostName;
		if (remoteData?.hostName && remoteData.hostName !== this.settings.remoteHostName) {
			this.settings.remoteHostName = remoteData.hostName;
			void this.saveSettings();
		}

		const openElsewhere = new Set<string>();
		if (remoteData) addHeld(openElsewhere, remoteData.heldSessionFiles);

		const merged = new Map<string, SessionSummary>();
		for (const s of localSessions) {
			const ref = normalizeSessionRef(s.path);
			if (!ref) continue;
			merged.set(ref, {
				...s,
				host: this.hostOfSession(s.path) ?? this.deviceName,
				availableOn: ["local"],
				localPath: s.path,
			});
		}

		for (const s of remoteData?.sessions ?? []) {
			const ref = normalizeSessionRef(s.path);
			if (!ref) continue;
			const existing = merged.get(ref);
			const savedHost = this.hostOfSession(s.path);
			if (!existing) {
				merged.set(ref, {
					...s,
					host: savedHost ?? remoteName,
					availableOn: ["remote"],
					remotePath: s.path,
				});
			} else {
				const preferRemote = s.mtime > existing.mtime;
				const title = existing.named ? existing.title : s.named ? s.title : preferRemote ? s.title : existing.title;
				merged.set(ref, {
					path: preferRemote ? s.path : existing.path,
					title,
					named: existing.named || s.named,
					mtime: Math.max(existing.mtime, s.mtime),
					host: savedHost ?? (preferRemote ? remoteName : existing.host ?? this.deviceName),
					availableOn: ["local", "remote"],
					localPath: existing.localPath ?? existing.path,
					remotePath: s.path,
				});
			}
		}

		const sessions = [...merged.values()]
			.filter((s) => !this.isSessionArchived(s.path))
			.sort((a, b) => b.mtime - a.mtime);
		return { sessions, openElsewhere, remoteOffline, remoteHostName: remoteName };
	}

	resolveTargetForSession(
		session: SessionSummary | string,
		preferred?: ExecutionTarget,
	): { target: ExecutionTarget; path: string } {
		if (typeof session === "string") {
			if (!this.hasLocalFs) return { target: "remote", path: session };
			if (!this.canChooseTarget) return { target: "local", path: session };
			if (preferred) return { target: preferred, path: session };
			const savedHost = this.hostOfSession(session);
			if (session.startsWith("acp:")) {
				if (savedHost && savedHost === this.remoteHostName && savedHost !== this.deviceName) {
					return { target: "remote", path: session };
				}
				return { target: this.defaultTarget, path: session };
			}
			const localResolved = existsSync(session) ? session : resolveLinked(normalizeSessionRef(session), this.sessionDirectories());
			if (savedHost && savedHost === this.remoteHostName && savedHost !== this.deviceName) {
				return { target: "remote", path: session };
			}
			if (localResolved) return { target: "local", path: localResolved };
			return { target: "remote", path: session };
		}

		const hasLocal = Boolean(session.localPath || session.availableOn?.includes("local"));
		const hasRemote = Boolean(session.remotePath || session.availableOn?.includes("remote"));

		if (!this.hasLocalFs) {
			return { target: "remote", path: session.remotePath ?? session.path };
		}
		if (!this.canChooseTarget) {
			return { target: "local", path: session.localPath ?? session.path };
		}
		if (preferred === "local" && hasLocal) {
			return { target: "local", path: session.localPath ?? session.path };
		}
		if (preferred === "remote" && hasRemote) {
			return { target: "remote", path: session.remotePath ?? session.path };
		}
		if (hasRemote && !hasLocal) {
			return { target: "remote", path: session.remotePath ?? session.path };
		}
		if (hasLocal && !hasRemote) {
			return { target: "local", path: session.localPath ?? session.path };
		}

		// Available on both local and remote (synced Pi session): prefer saved host if known, else defaultTarget.
		const savedHost = session.host ?? this.hostOfSession(session.path);
		if (savedHost && savedHost === this.remoteHostName && savedHost !== this.deviceName) {
			return { target: "remote", path: session.remotePath ?? session.path };
		}
		if (savedHost && savedHost === this.deviceName) {
			return { target: "local", path: session.localPath ?? session.path };
		}
		if (this.defaultTarget === "remote") {
			return { target: "remote", path: session.remotePath ?? session.path };
		}
		return { target: "local", path: session.localPath ?? session.path };
	}

	acpSessionTitle(sessionFileOrId: string): string | undefined {
		const id = sessionFileOrId.startsWith("acp:") ? sessionFileOrId.slice(4) : sessionFileOrId;
		return id ? this.settings.acpSessionTitles[id] : undefined;
	}

	async setAcpSessionTitle(sessionFileOrId: string, title: string): Promise<void> {
		const id = sessionFileOrId.startsWith("acp:") ? sessionFileOrId.slice(4) : sessionFileOrId;
		if (!id) return;
		const trimmed = title.trim();
		await this.updateSyncedState((cur) => setSyncedAcpTitle(cur, id, trimmed || null, Date.now(), this.deviceName));
	}

	async listAcpSessions(): Promise<SessionSummary[]> {
		try {
			const running = this.chatViews()
				.flatMap((v) => v.allTabs())
				.find((t) => !t.isRemote && t.acpClient)?.acpClient;
			const raw = running
				? await running.listSessions(this.vaultPath)
				: await AcpClient.listSessionsOnce({
						binary: this.settings.agyPath,
						args: this.settings.agyArgs.split(/\s+/).filter(Boolean),
						cwd: this.vaultPath,
						env: await resolveEnv(),
						skipPermissions: this.settings.agySkipPermissions,
					});
			return raw.map((s) => {
				const custom = this.acpSessionTitle(s.path);
				return custom ? { ...s, title: custom, named: true } : s;
			});
		} catch (err) {
			console.warn("[pi-workbench] couldn't list Agy sessions", err);
			return [];
		}
	}

	canRestoreTab(sessionFile: string, except?: ChatSession, target?: ExecutionTarget): boolean {
		if (!sessionFile || this.isSessionArchived(sessionFile) || this.isSessionHeld(sessionFile, except)) return false;
		if (sessionFile.startsWith("acp:")) return true;
		if (this.useRemote(target)) return true;
		return existsSync(sessionFile) || Boolean(resolveLinked(normalizeSessionRef(sessionFile), this.sessionDirectories()));
	}

	async sessionExists(path: string, target?: ExecutionTarget): Promise<boolean> {
		if (!path) return false;
		if (path.startsWith("acp:")) return true;
		if (this.useRemote(target)) return this.remoteClient.sessionExists(path);
		return existsSync(path) || Boolean(resolveLinked(normalizeSessionRef(path), this.sessionDirectories()));
	}

	async resolveLinkedSession(value: string, target?: ExecutionTarget): Promise<string | null> {
		if (!value) return null;
		if (this.useRemote(target)) return this.remoteClient.resolveLinked(value);
		const local = resolveLinked(value, this.sessionDirectories());
		if (local) return local;
		if (!target && this.canUseRemote) {
			return this.remoteClient.resolveLinked(value).catch(() => null);
		}
		return null;
	}

	async trashSessionFile(path: string, target?: ExecutionTarget): Promise<void> {
		if (path.startsWith("acp:")) throw new Error("Agy sessions cannot be moved to trash.");
		if (this.useRemote(target)) await this.remoteClient.trashSession(path);
		else {
			const resolved = existsSync(path) ? path : resolveLinked(normalizeSessionRef(path), this.sessionDirectories()) ?? path;
			await shell.trashItem(resolved);
		}
	}

	remoteBtwUrl(target?: ExecutionTarget): string | null {
		return this.useRemote(target) ? this.remoteClient.wsUrl("/btw") : null;
	}

	async readImageBytes(rawPath: string, target?: ExecutionTarget): Promise<Uint8Array> {
		const abs = resolve(this.vaultPath, rawPath.replace(/^~(?=$|\/)/, homedir() || "/"));
		const rel = abs.startsWith(`${this.vaultPath}/`) ? abs.slice(this.vaultPath.length + 1) : rawPath;
		const vaultFile = this.app.vault.getAbstractFileByPath(rel);
		if (vaultFile instanceof TFile) {
			const buf = await this.app.vault.readBinary(vaultFile);
			if (buf.byteLength > MAX_IMAGE_BYTES) throw new Error("the file is too large to preview");
			return new Uint8Array(buf);
		}
		if (this.useRemote(target)) return this.remoteClient.readImage(rawPath);
		if ((await fs.stat(abs)).size > MAX_IMAGE_BYTES) throw new Error("the file is too large to preview");
		return await fs.readFile(abs);
	}

	async openExternalFile(file: string, target?: ExecutionTarget): Promise<string | null> {
		if (this.useRemote(target)) return "External files on the server cannot be opened on this device.";
		if (!existsSync(file)) return "it is no longer there";
		return (await shell.openPath(file)) || null;
	}

	snapshotBeforeEdit(absPath: string, target?: ExecutionTarget): Promise<FileSnapshot | undefined> {
		if (this.useRemote(target)) return this.remoteClient.snapshotBefore(absPath).catch(() => undefined);
		return Promise.resolve(snapshotBefore(absPath));
	}

	snapshotAfterEdit(
		snapshot: FileSnapshot,
		toolName: string,
		args: Record<string, unknown>,
		details?: Record<string, unknown> | null,
		target?: ExecutionTarget,
	): Promise<FileSnapshot | undefined> {
		if (this.useRemote(target)) return this.remoteClient.snapshotAfter(snapshot, toolName, args, details).catch(() => undefined);
		return Promise.resolve(snapshotAfter(snapshot, toolName, args, details));
	}

	isSnapshotUnchanged(snapshot: FileSnapshot, target?: ExecutionTarget): Promise<boolean> {
		if (this.useRemote(target)) return this.remoteClient.unchangedSince(snapshot).catch(() => false);
		return Promise.resolve(unchangedSince(snapshot));
	}

	async swapSnapshotVersion(snapshot: FileSnapshot, target?: ExecutionTarget): Promise<FileSnapshot> {
		if (this.useRemote(target)) return this.remoteClient.swapVersion(snapshot);
		return swapVersion(this.app, this.vaultPath, snapshot);
	}

	hiddenTodosFor(sessionFile: string | null): string[] {
		return (sessionFile && this.settings.hiddenTodos[sessionFile]) || [];
	}

	// Cleared tasks are remembered per session, for the most recent sessions only.
	async setHiddenTodos(sessionFile: string | null, hidden: string[]): Promise<void> {
		if (!sessionFile) return;
		const { [sessionFile]: _previous, ...rest } = this.settings.hiddenTodos;
		const kept = Object.entries(rest).slice(-(MAX_SESSIONS_WITH_HIDDEN_TODOS - 1));
		this.settings.hiddenTodos = Object.fromEntries([...kept, [sessionFile, hidden]]);
		await this.saveSettings();
	}

	// Enabled is not the same as running: Obsidian keeps an id in its enabled list after the
	// plugin's folder is gone, which is exactly what a rename leaves behind.
	isPluginRunning(id: string): boolean {
		const plugins = (this.app as unknown as { plugins?: { plugins?: Record<string, unknown> } }).plugins;
		return Boolean(plugins?.plugins?.[id]);
	}

	// Opens Obsidian's settings on this plugin's tab. Not in the public API, hence the guards.
	openSettings(): void {
		const setting = (this.app as unknown as { setting?: { open?(): void; openTabById?(id: string): void } }).setting;
		setting?.open?.();
		setting?.openTabById?.(this.manifest.id);
	}

	isPluginEnabled(id: string): boolean {
		// Not in the public API, hence the guard: a wrong "no" only costs a hint in a warning.
		const plugins = (this.app as unknown as { plugins?: { enabledPlugins?: Set<string> } }).plugins;
		return plugins?.enabledPlugins?.has(id) ?? false;
	}

	// How to run the pi binary for anything other than the chat process itself.
	async piCommand(): Promise<{ binary: string; env: NodeJS.ProcessEnv; cwd: string }> {
		return { binary: this.settings.piPath, env: await this.piEnv(), cwd: this.vaultPath };
	}

	// The plugin was called Pi Agent before it was published, and its id was pi-harness up to
	// 0.1.27. Its panels are still in the workspace layout under those view types, as dead panes
	// holding their open tabs. Their tabs move to a live panel and the dead pane is closed.
	//
	// The layout file is read from disk: what a pane whose plugin is gone reports about itself at
	// run time is Obsidian's business and has proved unreliable, while the file says plainly what
	// was saved. Another plugin may now own an old name, so a pane is only touched while that
	// plugin isn't running and the state in it is plainly ours. Each pane is adopted once, so a tab the
	// user closes afterwards stays closed even if the dead pane could not be removed.
	private async adoptLegacyPanels(): Promise<void> {
		const names = LEGACY_PANELS.filter((legacy) => !this.isPluginRunning(legacy.plugin));
		if (names.length === 0) return;
		try {
			const layout: unknown = JSON.parse(await this.app.vault.adapter.read(`${this.app.vault.configDir}/workspace.json`));
			const found = names.flatMap((legacy) => panelsIn(layout, legacy.viewType));

			for (const { id, tabs } of found) {
				if (!this.settings.adoptedLegacyPanels.includes(id)) {
					this.settings.adoptedLegacyPanels = [...this.settings.adoptedLegacyPanels, id];
					await this.saveSettings();
					const live = this.chatViews()[0];
					if (live) live.adoptTabs(tabs);
					else this.pendingTabs.push(...tabs); // for the first panel that opens
					console.debug(`[pi-workbench] adopted ${tabs.length} tabs from the old panel ${id}${live ? "" : " (waiting for a panel)"}`);
				}
				this.app.workspace.getLeafById(id)?.detach();
			}
		} catch (err) {
			console.warn("[pi-workbench] couldn't look for panels from before the rename", err);
		}
	}

	private pendingTabs: SavedTab[] = [];

	takePendingTabs(): SavedTab[] {
		return this.pendingTabs.splice(0);
	}

	// The settings files pi reads its package lists from: the panel's pi, and the vault's own .pi folder.
	get panelSettingsFile(): string {
		return join(this.settings.isolate ? HARNESS_AGENT_DIR : USER_AGENT_DIR, "settings.json");
	}

	get vaultSettingsFile(): string {
		return join(this.vaultPath, ".pi", "settings.json");
	}

	// The profile whose trust.json holds the decision about this vault.
	private get trustFile(): string {
		return join(this.settings.isolate ? HARNESS_AGENT_DIR : USER_AGENT_DIR, "trust.json");
	}

	// The environment every pi process the plugin starts uses: chats, side questions, and package inspection.
	private async piEnv(): Promise<NodeJS.ProcessEnv> {
		const env = sharedPiEnvironment(await resolveEnv());
		// The Obsidian CLI skill calls `obsidian`. The plugin's launcher goes last on the PATH, so
		// a command of that name the user already has wins.
		if (this.manifest.dir) env.PATH = [env.PATH, join(this.vaultPath, this.manifest.dir, "bin")].filter(Boolean).join(delimiter);
		if (this.settings.isolate) {
			env.PI_CODING_AGENT_DIR = await prepareAgentDir(this.vaultPath, this.settings.inherit);
			// pi's MCP adapter reads global files outside any pi folder. In this mode it reads one
			// file only: the one --mcp-config names (the vault's, see buildSpawnOptions).
			if (!this.settings.inherit.mcpServers) env.PI_MCP_CONFIG_MODE = "exclusive";
		}
		return env;
	}

	private registerProjectCacheEvents(): void {
		const affectsBriefs = (path: string, frontmatter?: Record<string, unknown>): boolean => {
			if (!path.endsWith(".md")) return false;
			if (this.briefsCache?.briefPaths.has(path)) return true;
			const prefix = `${this.conversationsFolder}/`;
			if (path.startsWith(prefix)) return true;
			return frontmatter?.type === BRIEF_TYPE;
		};
		const affectsProjects = (path: string, briefHit: boolean): boolean => {
			if (briefHit) return true;
			if (!path.endsWith(".md")) return false;
			if (this.projectsCache?.notePaths.has(path)) return true;
			const top = path.split("/")[0];
			return DEFAULT_PROJECT_FOLDERS.includes(top);
		};
		this.registerEvent(
			this.app.metadataCache.on("changed", (file, _data, cache) => {
				const briefHit = affectsBriefs(file.path, cache?.frontmatter as Record<string, unknown> | undefined);
				const projHit = affectsProjects(file.path, briefHit);
				if (briefHit || projHit) this.invalidateProjectCaches({ briefs: briefHit, projects: projHit });
			}),
		);
		this.registerEvent(
			this.app.metadataCache.on("deleted", (file) => {
				const briefHit = affectsBriefs(file.path);
				const projHit = affectsProjects(file.path, briefHit);
				if (briefHit || projHit) this.invalidateProjectCaches({ briefs: briefHit, projects: projHit });
			}),
		);
		this.registerEvent(
			this.app.vault.on("create", (file) => {
				if (!(file instanceof TFile)) return;
				const briefHit = affectsBriefs(file.path);
				const projHit = affectsProjects(file.path, briefHit);
				if (briefHit || projHit) this.invalidateProjectCaches({ briefs: briefHit, projects: projHit });
			}),
		);
		this.registerEvent(
			this.app.metadataCache.on("resolved", () => {
				this.invalidateProjectCaches({ briefs: true, projects: true });
				for (const view of this.chatViews()) view.refreshProjectUi();
			}),
		);
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				const briefHit = affectsBriefs(file.path) || affectsBriefs(oldPath);
				const projHit = affectsProjects(file.path, briefHit) || affectsProjects(oldPath, briefHit);
				if (briefHit || projHit) this.invalidateProjectCaches({ briefs: briefHit, projects: projHit });
				if (file instanceof TFile && file.extension === "md") {
					void this.migrateRenamedProjectNote(oldPath, file.path);
				}
			}),
		);
	}

	async saveSettings(): Promise<void> {
		this.projectsCache = null;
		const run = () => this.saveData(this.settings);
		const next = this.saveQueue.then(run, run);
		this.saveQueue = next;
		await next;
	}

	recordFriction(entry: FrictionEntry): void {
		this.settings.frictionLog = appendFriction(this.settings.frictionLog, entry);
		void this.saveSettings();
	}

	async runVerify(command = this.settings.verifyCommand): Promise<VerifyResult | null> {
		const cmd = command.trim();
		if (!this.hasLocalFs || !cmd) return null;
		const env = await resolveEnv();
		return runVerifyCommand(cmd, this.vaultPath, env);
	}

	async readGitSnapshot(): Promise<GitSnapshot | null> {
		if (!this.hasLocalFs) return null;
		return readGitSnapshot(this.vaultPath);
	}

	chatViews(): ChatView[] {
		return this.app.workspace
			.getLeavesOfType(VIEW_TYPE_PI)
			.map((leaf) => leaf.view)
			.filter((view): view is ChatView => view instanceof ChatView);
	}

	// The tab that has this session file, in whichever chat panel. Each file gets at most one pi process.
	holderOf(sessionFile: string, except?: ChatSession): { view: ChatView; tab: ChatSession } | null {
		for (const view of this.chatViews()) {
			const tab = view.tabFor(sessionFile, except);
			if (tab) return { view, tab };
		}
		return null;
	}

	isSessionHeld(sessionFile: string, except?: ChatSession): boolean {
		return Boolean(this.holderOf(sessionFile, except) || this.remoteServer?.isSessionHeld(sessionFile));
	}

	heldSessionFiles(except?: ChatSession | null): string[] {
		return [
			...this.chatViews().flatMap((view) => view.heldSessionFiles(except)),
			...(this.remoteServer?.heldSessionFiles() ?? []),
		];
	}

	// A second chat panel, for having two conversations side by side. It starts on a fresh session.
	async openNewPanel(): Promise<void> {
		const { workspace } = this.app;
		const leaf = workspace.getRightLeaf(false);
		if (!leaf) return;
		await leaf.setViewState({ type: VIEW_TYPE_PI, active: true, state: { fresh: true } });
		await workspace.revealLeaf(leaf);
	}

	// Focuses the chat the user was last in, or opens the first one.
	private async handleUri(params: Record<string, string>): Promise<void> {
		const view = await this.activateView();
		if (!view) return;
		if (params.session) {
			const path = await this.resolveLinkedSession(params.session);
			if (!path) return void new Notice("No such session here.");
			await view.openSession(path);
		} else if (params.note) {
			const file = this.app.vault.getAbstractFileByPath(params.note.endsWith(".md") ? params.note : `${params.note}.md`);
			if (!(file instanceof TFile)) return void new Notice(`No note at ${params.note}.`);
			await this.openForNote(file);
		} else if (params.prompt) view.newTab();
		if (!params.prompt) return;
		const tab = view.current();
		tab.insertText(params.prompt);
		if (params.send && params.send !== "0" && params.send !== "false") await tab.sendDraft();
	}

	// Where the panel's pi keeps this vault's sessions.
	vaultSessionDir(): string {
		return vaultSessionDirFor(this.vaultPath);
	}

	legacySessionDirs(): string[] {
		const vault = this.vaultPath;
		return [...new Set([sessionDirFor(vault), sessionDirFor(vault, HARNESS_AGENT_DIR)])];
	}

	async migratePiSessions(): Promise<{ copied: number; skipped: number }> {
		if (!this.hasLocalFs) return { copied: 0, skipped: 0 };
		const res = await migratePiSessionsToVault(this.legacySessionDirs(), this.vaultSessionDir());
		this.chatViews().forEach((v) => v.refreshSessions());
		return res;
	}

	sessionDir(): string {
		const s = this.settings;
		if (s.syncPiSessionsInVault) return this.vaultSessionDir();
		return s.isolate && !s.inherit.sessions ? sessionDirFor(this.vaultPath, HARNESS_AGENT_DIR) : sessionDirFor(this.vaultPath);
	}

	// Vault .pi/sessions/ comes first so synced copies win deduplication and linked-note resolution.
	// Legacy profiles remain included so older sessions stay visible until migrated.
	sessionDirectories(): string[] {
		const vault = this.vaultPath;
		return [...new Set([
			this.vaultSessionDir(),
			...sessionDirs(this.sessionDir(), this.settings.lastSessionFile),
			sessionDirFor(vault),
			sessionDirFor(vault, HARNESS_AGENT_DIR),
			...this.heldSessionFiles().filter((p) => !p.startsWith("acp:")).map(dirname),
		])];
	}

	// The note's own session when it has one here; otherwise a new tab that becomes its session.
	async openForNote(file: TFile): Promise<void> {
		const view = await this.activateView();
		if (!view) return;
		const noteProj = projectForNote(this.app, file);
		if (noteProj && this.activeProject && !sameProject(this.activeProject, noteProj)) {
			await this.setActiveProject(noteProj);
		}
		const linked = linkedSession(this.app, file);
		const path = linked ? await this.resolveLinkedSession(linked).catch(() => null) : null;
		if (path) {
			if (noteProj && !this.projectOfSession(path)) await this.setSessionProject(path, noteProj);
			const resolved = this.resolveTargetForSession(path);
			return view.openSession(resolved.path, resolved.target);
		}
		if (linked) new Notice("The session linked to this note isn't on this machine, so a new one starts.");
		view.newTab(undefined, noteProj ?? this.activeProject);
		view.current().linkToNote(file);
	}

	async continueFromBrief(file: TFile, backend: AgentBackend): Promise<void> {
		const view = await this.activateView();
		if (!view) return;
		const brief = readConversationBrief(this.app, file);
		const briefProj = normalizeProjectKey(brief.project);
		if (briefProj && this.activeProject && !sameProject(this.activeProject, briefProj)) {
			await this.setActiveProject(briefProj);
		}
		const raw = await this.app.vault.read(file);
		const body = stripFrontmatter(raw);
		const prompt = buildContinuePrompt({
			briefPath: file.path,
			title: brief.title,
			goal: brief.goal || undefined,
			project: brief.project,
			tags: brief.tags,
			body,
		});
		const continuationTitle = formatBriefContinuationTitle(brief.title);
		await view.openFreshTabWithPrompt(prompt, {
			backend,
			autoSend: false,
			briefFile: file,
			project: briefProj ?? this.activeProject,
			title: continuationTitle,
		});
		new Notice(`Brief loaded in a fresh ${backend === "acp" ? "Agy" : "Pi"} tab. Add your focus and press Enter.`);
	}

	async suggestBriefMetadataForTab(opts: {
		backend: AgentBackend;
		input: string;
		model?: { provider: string; id: string } | null;
		target?: ExecutionTarget;
		signal?: AbortSignal;
	}): Promise<BriefSuggestion | null> {
		if (!opts.input.trim() || opts.signal?.aborted) return null;
		if (this.useRemote(opts.target)) {
			try {
				return await this.remoteClient.suggestBrief({
					backend: opts.backend,
					input: opts.input,
					model: opts.model ?? null,
				});
			} catch {
				return null;
			}
		}
		if (!this.hasLocalFs) return null;
		const [piEnv, agyEnv] = await Promise.all([this.piEnv(), resolveEnv()]);
		const piModel =
			opts.backend === "pi" && opts.model && opts.model.provider !== "antigravity"
				? opts.model
				: null;
		return await suggestBriefMetadata({
			backend: opts.backend,
			input: opts.input,
			cwd: this.vaultPath,
			piBinary: this.settings.piPath,
			piEnv,
			piModel,
			agyBinary: this.settings.agyPath,
			agyArgs: this.settings.agyArgs.split(/\s+/).filter(Boolean),
			agyEnv,
			signal: opts.signal,
		});
	}

	async pickAndContinueBrief(backend: AgentBackend): Promise<void> {
		const active = this.app.workspace.getActiveFile();
		if (active instanceof TFile && isConversationBrief(this.app, active, this.conversationsFolder)) {
			await this.continueFromBrief(active, backend);
			return;
		}
		const briefs = this.listBriefs();
		if (!briefs.length) {
			new Notice(`No conversation briefs yet in ${this.conversationsFolder}/. Save one from any chat tab first.`);
			return;
		}
		const picked = await pickOne(
			this.app,
			briefs,
			(b) => [b.title, b.goal ? `— ${b.goal}` : "", b.tags.length ? b.tags.map((t) => `#${t}`).join(" ") : ""].filter(Boolean).join(" "),
			`Continue brief in ${backend === "acp" ? "Agy" : "Pi"}…`,
		);
		if (picked) await this.continueFromBrief(picked.file, backend);
	}

	async activateView(): Promise<ChatView | null> {
		const { workspace } = this.app;
		const active = workspace.getActiveViewOfType(ChatView);
		let leaf = active?.leaf ?? workspace.getLeavesOfType(VIEW_TYPE_PI)[0];
		if (!leaf) {
			const right = workspace.getRightLeaf(false);
			if (!right) return null;
			leaf = right;
			await leaf.setViewState({ type: VIEW_TYPE_PI, active: true });
		}
		await workspace.revealLeaf(leaf);
		if (!(leaf.view instanceof ChatView)) return null;
		leaf.view.focusComposer();
		return leaf.view;
	}

	async buildSpawnOptions(
		sessionFile: string | null,
		backend: AgentBackend = this.settings.backend,
		target?: ExecutionTarget,
		modeState?: TabModeState,
		caller?: { tabId?: string; project?: string | null; sessionFile?: string | null },
	): Promise<AgentSpawnOptions> {
		if (this.useRemote(target)) {
			const s = this.settings;
			return this.remoteClient.buildSpawnOptions(
				sessionFile,
				{
					model: s.model,
					systemPromptAddendum: s.systemPromptAddendum,
					extraArgs: s.extraArgs,
					browserControl: s.browserControl && this.hasLocalFs,
					obsidianControl: s.obsidianControl,
					trimToolOutput: s.trimToolOutput,
					hashlineEdit: s.hashlineEdit,
					...(modeState ? { modeState } : {}),
					...(caller?.project !== undefined ? { callerProject: caller.project } : {}),
					...(caller?.sessionFile !== undefined ? { callerSessionFile: caller.sessionFile } : {}),
				},
				backend,
			);
		}
		if (backend === "acp") {
			return this.buildAcpSpawnOptions(
				sessionFile,
				{
					...(modeState ? { modeState } : {}),
					...(caller?.project !== undefined ? { callerProject: caller.project } : {}),
					...(caller?.sessionFile !== undefined ? { callerSessionFile: caller.sessionFile } : {}),
				},
				false,
				caller?.tabId,
			);
		}
		const localSession =
			sessionFile && !existsSync(sessionFile)
				? (resolveLinked(normalizeSessionRef(sessionFile), this.sessionDirectories()) ?? sessionFile)
				: sessionFile;
		return this.buildLocalSpawnOptions(localSession, modeState ? { modeState } : undefined);
	}

	private async buildAcpSpawnOptions(
		sessionFile: string | null,
		overrides?: RemoteSessionOverrides,
		fromRemote = false,
		tabId?: string,
	): Promise<AcpSpawnOptions> {
		if (!fromRemote && sessionFile) await this.remoteServer?.reclaimDetachedSession(sessionFile);
		const s = this.settings;
		const env = await resolveEnv();
		const mcp = await this.mcpBridge.stdioConfig({
			obsidianControl: overrides?.obsidianControl,
			browserControl: overrides?.browserControl,
			tabId,
			callerProject: overrides?.callerProject ?? (sessionFile ? this.projectOfSession(sessionFile) : null),
			callerSessionFile: overrides?.callerSessionFile ?? sessionFile,
		});
		const sessionId = sessionFile?.startsWith("acp:") ? sessionFile.slice(4) : null;
		const model = overrides?.model ?? s.model;
		const addendum = overrides?.systemPromptAddendum ?? s.systemPromptAddendum;
		await this.loadPackCatalogFresh("local");
		const resolvedMode = this.resolveModeForTab(overrides?.modeState, "acp");
		return {
			binary: s.agyPath,
			args: s.agyArgs.split(/\s+/).filter(Boolean),
			cwd: this.vaultPath,
			env,
			sessionId,
			model: model || undefined,
			systemPromptAppend: buildSystemPrompt(this.app.vault.getName(), addendum, resolvedMode.systemPromptSection),
			skipPermissions: s.agySkipPermissions,
			mcpServers: mcp ? [mcp] : [],
		};
	}

	private async buildLocalSpawnOptions(
		sessionFile: string | null,
		overrides?: RemoteSessionOverrides,
		fromRemote = false,
	): Promise<PiSpawnOptions> {
		if (!fromRemote && sessionFile) await this.remoteServer?.reclaimDetachedSession(sessionFile);
		const s = this.settings;
		const vault = this.vaultPath;
		const addendum = overrides?.systemPromptAddendum ?? s.systemPromptAddendum;
		const model = overrides?.model ?? s.model;
		const extraArgs = overrides?.extraArgs ?? s.extraArgs;
		const browserControl = overrides?.browserControl ?? s.browserControl;
		const obsidianControl = overrides?.obsidianControl ?? s.obsidianControl;
		const trimToolOutput = overrides?.trimToolOutput ?? s.trimToolOutput;
		const hashlineEdit = overrides?.hashlineEdit ?? s.hashlineEdit;

		await this.loadPackCatalogFresh("local");
		const resolvedMode = this.resolveModeForTab(overrides?.modeState, "pi");
		const args: string[] = [
			"--append-system-prompt",
			buildSystemPrompt(this.app.vault.getName(), addendum, resolvedMode.systemPromptSection),
		];
		const extraTokens = extraArgs.split(/\s+/).filter(Boolean);
		const hasExplicitSessionDir = extraTokens.some((t) => t === "--session-dir" || t.startsWith("--session-dir="));

		if (model) args.push("--model", model);
		if (sessionFile) args.push("--session", sessionFile);
		if (s.syncPiSessionsInVault && !hasExplicitSessionDir) {
			const vaultSessions = this.vaultSessionDir();
			await fs.mkdir(vaultSessions, { recursive: true }).catch(() => {});
			args.push("--session-dir", vaultSessions);
		}
		// pi resolves its own scope from --models or its profile's enabledModels, and startup
		// selection and Ctrl+P cycling follow it. The panel's scope comes from the terminal
		// profile (readEnabledModelPatterns), so pi is handed the same list and the two agree.
		if (!modelsFlagPatterns(extraArgs)) {
			const scope = await this.readEnabledModelPatterns(extraArgs, "local");
			if (scope.length) args.push("--models", scope.join(","));
		}

		const env = await this.piEnv();
		const skillDirs = s.extraSkillPaths
			.split("\n")
			.map((p) => p.trim())
			.filter(Boolean)
			.map((p) => (isAbsolute(p) ? p : join(vault, p)));
		// Keep panel-only overrides out of shell commands that can launch other apps.
		if (this.manifest.dir) args.push("-e", join(vault, this.manifest.dir, "pi-extension", "panel-shell.ts"));
		if (s.isolate) {
			// A config folder of its own doesn't stop pi from finding ~/.agents/skills, so skills are
			// named one by one instead: those of installed packages and the vault's own. The vault's
			// count only once the user has trusted it, as they would if pi went looking by itself.
			args.push("--no-skills");
			if (!s.syncPiSessionsInVault && s.inherit.sessions && !hasExplicitSessionDir) {
				args.push("--session-dir", sessionDirFor(vault));
			}
			const packages = await this.requirements.installed().catch(() => []);
			// Naming a skills folder would load it whatever the package's entry says, so a package
			// that is switched off, or whose skills the user has narrowed down, is not named.
			const entries = [...(await readPackageEntries(this.panelSettingsFile)), ...(await readPackageEntries(this.vaultSettingsFile))];
			const narrowed = new Set(entries.filter((entry) => !loadsAllSkills(entry)).map(sourceOf));
			skillDirs.unshift(...packages.filter((pkg) => !narrowed.has(pkg.source)).map((pkg) => join(pkg.path, "skills")));
			if (await this.vaultIsTrusted()) skillDirs.push(join(vault, ".pi", "skills"), join(vault, ".agents", "skills"));
			if (s.inherit.skills) skillDirs.push(join(homedir(), ".agents", "skills"), join(USER_AGENT_DIR, "skills"));
			// The flag belongs to the adapter; pi refuses flags nobody registered.
			const mcpConfig = join(vault, ".mcp.json");
			if (!s.inherit.mcpServers && existsSync(mcpConfig) && packages.some((pkg) => basename(pkg.path) === MCP_ADAPTER)) args.push("--mcp-config", mcpConfig);
		}
		// Inject active pack skill directories individually so per-skill overrides work cleanly.
		skillDirs.push(...resolvedMode.skillDirs);
		for (const dir of new Set(skillDirs)) if (existsSync(dir)) args.push("--skill", dir);

		// pi's browser_* tools for Obsidian's web viewer; the file is unpacked next to main.js (see bundled.ts).
		if (browserControl && this.manifest.dir) args.push("-e", join(vault, this.manifest.dir, "pi-extension", "browser.ts"));
		if (obsidianControl && this.manifest.dir) args.push("-e", join(vault, this.manifest.dir, "pi-extension", "obsidian.ts"));
		if (trimToolOutput && this.manifest.dir) args.push("-e", join(vault, this.manifest.dir, "pi-extension", "trim-tool-output.ts"));
		if (hashlineEdit && this.manifest.dir) args.push("-e", join(vault, this.manifest.dir, "pi-extension", "hashline.ts"));

		// Naive split is enough for flags; quote-aware parsing isn't worth it here.
		args.push(...extraArgs.split(/\s+/).filter(Boolean));

		return { binary: s.piPath, args, cwd: vault, env };
	}

	// pi counts a decision about a parent folder as covering the vault, and the nearest decision
	// wins; prepareAgentDir carries the same rule into an isolated profile.
	private async vaultIsTrusted(): Promise<boolean> {
		try {
			const decisions = JSON.parse(await fs.readFile(this.trustFile, "utf8")) as Record<string, unknown>;
			for (let dir = resolve(this.vaultPath); ; dir = dirname(dir)) {
				if (dir in decisions) return decisions[dir] === true;
				if (dirname(dir) === dir) return false;
			}
		} catch {
			return false;
		}
	}
}
