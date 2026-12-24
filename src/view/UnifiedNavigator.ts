import { Menu, moment, prepareFuzzySearch, setIcon } from "obsidian";
import { normalizeSessionRef } from "../conversationBriefs";
import {
	summarizeProjectMemory,
	type ProjectMemory,
	type ProjectTaskStatus,
} from "../projectMemory";
import {
	allKnownProjectLabels,
	canonicalProjectKey,
	projectDisplayName,
	sameProject,
	type ProjectCatalogConfig,
	type ProjectOption,
} from "../projectScope";
import type { AgentBackend } from "../rpc/AgentClient";
import { listSessions, type SessionSummary } from "../sessions";
import type { ExecutionTarget } from "../syncedState";
import type { ChatSession } from "./ChatSession";
import { renderStatus, summarize } from "./TabSwitcher";

export interface UnifiedNavigatorHost {
	projects(): ProjectOption[];
	catalog(): ProjectCatalogConfig;
	activeProject(): string | null;
	tabs(): ChatSession[];
	activeTab(): ChatSession | null;
	sessionDirs(): string[];
	loadSessions?(): Promise<{
		sessions: SessionSummary[];
		openElsewhere?: Iterable<string>;
		remoteOffline?: boolean;
		remoteHostName?: string;
	}>;
	projectOfSession(path: string): string | null;
	loadProjectMemory(projectKey: string): Promise<ProjectMemory>;
	syncProjectMemory(projectKey: string): Promise<void>;
	toggleProjectTask(projectKey: string, taskIndex: number, nextStatus: ProjectTaskStatus): Promise<void>;
	openProjectMemoryFile(projectKey: string): void;
	canChooseTarget(): boolean;
	defaultTarget(): ExecutionTarget;
	hostNameForTarget(target: ExecutionTarget): string;
	setDefaultTarget(target: ExecutionTarget): void;
	selectProject(project: string | null): void | Promise<void>;
	unloadProject(project: string): void | Promise<void>;
	openProjectNote(project: ProjectOption): void;
	editProjectLabels(project: ProjectOption): void;
	manageLabelSkills(): void;
	createProject(initialName?: string): void;
	organizeProjects(): void;
	selectTab(tab: ChatSession): void;
	closeTab(tab: ChatSession): void;
	archiveTab(tab: ChatSession): void;
	reloadTab(tab: ChatSession): void;
	moveTabProject(tab: ChatSession): void;
	newTab(backend?: AgentBackend, project?: string | null, target?: ExecutionTarget): void;
	openSession(session: SessionSummary, target?: ExecutionTarget): void;
	renameSession(session: SessionSummary): void;
	setSessionProject(session: SessionSummary): void;
	duplicateSession(session: SessionSummary): void;
	archiveSession(session: SessionSummary): void;
}

function relativeTime(ts: number): string {
	if (!ts) return "";
	return moment(ts).fromNow();
}

function nextTaskStatus(cur: ProjectTaskStatus): ProjectTaskStatus {
	if (cur === "done") return "todo";
	return "done";
}

/**
 * Unified Navigator drawer replacing ProjectSwitcher, TabSwitcher, and SessionsDrawer.
 * - Search across loaded/unloaded projects, composable labels, open tabs, and recent chats.
 * - Composable label filter chips (AND intersection) + Label -> Skill manager button.
 * - Shows only Loaded projects by default; Unloaded projects stay hidden behind search or disclosure.
 * - Each expanded project shows its live Project Memory strip (Tasks + Knowledge + Dead Ends),
 *   open tabs, recent closed chats, and quick + New Agy / + New Pi buttons.
 */
export class UnifiedNavigator {
	readonly el: HTMLElement;
	private searchEl: HTMLInputElement;
	private labelsBarEl: HTMLElement;
	private hostBarEl: HTMLElement;
	private listEl: HTMLElement;
	private footerEl: HTMLElement;

	private selectedLabels = new Set<string>();
	private expandedProjects = new Set<string>();
	private expandedMemory = new Set<string>();
	private expandedRecent = new Set<string>();
	private showUnloaded = false;

	private sessions: SessionSummary[] = [];
	private remoteOffline = false;
	private remoteHostName = "";
	private memoryCache = new Map<string, ProjectMemory>();
	private syncingProjects = new Set<string>();
	private loadId = 0;

	onClose: () => void = () => {};

	constructor(
		parent: HTMLElement,
		private host: UnifiedNavigatorHost,
	) {
		this.el = parent.createDiv({ cls: "pi-nav" });
		this.el.hide();

		const searchRow = this.el.createDiv({ cls: "pi-nav-search-row" });
		const searchWrap = searchRow.createDiv({ cls: "pi-nav-search-wrap" });
		setIcon(searchWrap.createSpan({ cls: "pi-icon" }), "search");
		this.searchEl = searchWrap.createEl("input", {
			type: "search",
			cls: "pi-nav-search",
			attr: { placeholder: "Search projects, labels, or chats…" },
		});
		this.searchEl.addEventListener("input", () => this.render());
		this.searchEl.addEventListener("keydown", (evt) => {
			if (evt.key === "Escape") {
				evt.preventDefault();
				if (this.searchEl.value) {
					this.searchEl.value = "";
					this.render();
				} else {
					this.close();
				}
			}
		});
		const closeBtn = searchRow.createEl("button", {
			cls: "clickable-icon pi-nav-close",
			attr: { type: "button", "aria-label": "Close navigator" },
		});
		setIcon(closeBtn, "x");
		closeBtn.addEventListener("click", () => this.close());

		this.labelsBarEl = this.el.createDiv({ cls: "pi-nav-labels" });
		this.hostBarEl = this.el.createDiv({ cls: "pi-nav-host-bar" });
		this.listEl = this.el.createDiv({ cls: "pi-nav-list" });
		this.footerEl = this.el.createDiv({ cls: "pi-nav-footer" });
	}

	get isOpen(): boolean {
		return this.el.isShown();
	}

	open(): void {
		this.el.show();
		this.searchEl.value = "";
		this.showUnloaded = false;
		const active = this.host.activeProject();
		if (active) this.expandedProjects.add(active);
		this.render();
		this.searchEl.focus();
		void this.refresh();
	}

	close(): void {
		if (!this.isOpen) return;
		this.el.hide();
		this.onClose();
	}

	toggle(): void {
		if (this.isOpen) this.close();
		else this.open();
	}

	update(): void {
		if (!this.isOpen) return;
		this.render();
	}

	async refresh(): Promise<void> {
		if (!this.isOpen) return;
		const id = ++this.loadId;
		try {
			const loaded = this.host.loadSessions
				? await this.host.loadSessions()
				: { sessions: await listSessions(this.host.sessionDirs()) };
			if (id !== this.loadId) return;
			this.sessions = loaded.sessions;
			this.remoteOffline = Boolean(loaded.remoteOffline);
			this.remoteHostName = loaded.remoteHostName ?? "";
		} catch {
			if (id !== this.loadId) return;
			this.sessions = [];
		}

		// Warm memory cache for all loaded projects
		const loadedProjects = this.host.projects().filter((p) => p.loaded);
		await Promise.all(
			loadedProjects.map(async (p) => {
				try {
					const mem = await this.host.loadProjectMemory(p.key);
					this.memoryCache.set(p.key, mem);
				} catch {
					// ignore
				}
			}),
		);
		if (id !== this.loadId) return;
		this.render();
	}

	invalidateMemory(projectKey?: string): void {
		if (projectKey) this.memoryCache.delete(projectKey);
		else this.memoryCache.clear();
		if (this.isOpen) void this.refresh();
	}

	private render(): void {
		const catalog = this.host.catalog();
		const allProjects = this.host.projects();
		const allTabs = this.host.tabs();
		const activeTab = this.host.activeTab();
		const activeProject = this.host.activeProject();
		const query = this.searchEl.value.trim();

		// 1. Composable label filter chips bar
		this.renderLabelChips(catalog, allProjects);

		// 2. Dual-host target bar (only when local + remote is configured)
		this.renderHostBar();

		// 3. Index open tabs and closed recent sessions by canonical project key
		const openSessionRefs = new Set<string>();
		const tabsByProject = new Map<string, ChatSession[]>();
		const unassignedTabs: ChatSession[] = [];
		for (const tab of allTabs) {
			if (tab.heldSessionFile) openSessionRefs.add(normalizeSessionRef(tab.heldSessionFile));
			const proj = canonicalProjectKey(tab.project, catalog);
			if (!proj) {
				unassignedTabs.push(tab);
				continue;
			}
			let list = tabsByProject.get(proj);
			if (!list) tabsByProject.set(proj, (list = []));
			list.push(tab);
		}

		const recentByProject = new Map<string, SessionSummary[]>();
		const unassignedRecent: SessionSummary[] = [];
		for (const session of this.sessions) {
			const ref = normalizeSessionRef(session.path);
			if (openSessionRefs.has(ref)) continue;
			const proj = canonicalProjectKey(this.host.projectOfSession(session.path), catalog);
			if (!proj) {
				unassignedRecent.push(session);
				continue;
			}
			let list = recentByProject.get(proj);
			if (!list) recentByProject.set(proj, (list = []));
			list.push(session);
		}

		// Helper to check composable label intersection filter
		const matchesLabels = (option: ProjectOption): boolean => {
			if (this.selectedLabels.size === 0) return true;
			for (const wanted of this.selectedLabels) {
				if (!option.tags.includes(wanted)) return false;
			}
			return true;
		};

		this.listEl.empty();

		if (this.remoteOffline) {
			this.listEl.createDiv({
				cls: "pi-nav-notice",
				text: `${this.remoteHostName || "Remote host"} is offline — showing local sessions.`,
			});
		}

		if (query) {
			this.renderSearchView(
				query,
				allProjects.filter(matchesLabels),
				tabsByProject,
				recentByProject,
				unassignedTabs,
				unassignedRecent,
				activeTab,
				activeProject,
				catalog,
			);
		} else {
			const loaded = allProjects.filter((p) => p.loaded && matchesLabels(p));
			const unloaded = allProjects.filter((p) => !p.loaded && !p.hidden && matchesLabels(p));
			const hidden = allProjects.filter((p) => !p.loaded && p.hidden && matchesLabels(p));

			if (loaded.length) {
				for (const proj of loaded) {
					const key = canonicalProjectKey(proj.key, catalog) ?? proj.key;
					this.renderProjectSection(
						proj,
						tabsByProject.get(key) ?? [],
						recentByProject.get(key) ?? [],
						activeTab,
						Boolean(activeProject) && sameProject(proj.key, activeProject, catalog),
						catalog,
					);
				}
			} else if (this.selectedLabels.size > 0) {
				this.listEl.createDiv({
					cls: "pi-nav-empty",
					text: `No loaded projects match [${[...this.selectedLabels].join(" + ")}]. Expand Unloaded below or clear filters.`,
				});
			} else {
				this.listEl.createDiv({
					cls: "pi-nav-empty",
					text: "No loaded projects yet. Search below or create a project.",
				});
			}

			// Unassigned chats (only shown when non-empty and no label filter is active)
			if (this.selectedLabels.size === 0 && (unassignedTabs.length > 0 || unassignedRecent.length > 0)) {
				this.renderUnassignedSection(unassignedTabs, unassignedRecent, activeTab);
			}

			// Unloaded disclosure (hidden by default!)
			const totalUnloaded = unloaded.length + hidden.length;
			if (totalUnloaded > 0) {
				const toggle = this.listEl.createEl("button", {
					cls: "pi-nav-unloaded-toggle",
					attr: { type: "button", "aria-expanded": String(this.showUnloaded) },
				});
				setIcon(toggle.createSpan({ cls: "pi-icon" }), this.showUnloaded ? "chevron-down" : "chevron-right");
				toggle.createSpan({ text: `Unloaded projects (${totalUnloaded})` });
				toggle.addEventListener("click", () => {
					this.showUnloaded = !this.showUnloaded;
					this.render();
				});

				if (this.showUnloaded) {
					const wrap = this.listEl.createDiv({ cls: "pi-nav-unloaded-list" });
					for (const proj of [...unloaded, ...hidden]) {
						this.renderUnloadedRow(wrap, proj);
					}
				}
			}
		}

		// 4. Footer actions
		this.renderFooter();
	}

	private renderLabelChips(catalog: ProjectCatalogConfig, projects: ProjectOption[]): void {
		this.labelsBarEl.empty();
		const labels = allKnownProjectLabels(catalog, projects);

		const chipsWrap = this.labelsBarEl.createDiv({ cls: "pi-nav-label-chips" });
		for (const slug of labels) {
			const active = this.selectedLabels.has(slug);
			const chip = chipsWrap.createEl("button", {
				cls: `pi-label-chip is-selectable${active ? " is-active" : ""}`,
				text: slug,
				attr: { type: "button", "aria-pressed": String(active) },
			});
			chip.addEventListener("click", () => {
				if (active) this.selectedLabels.delete(slug);
				else this.selectedLabels.add(slug);
				this.render();
			});
		}
		if (this.selectedLabels.size > 0) {
			const clear = chipsWrap.createEl("button", {
				cls: "pi-label-chip is-clear",
				text: "Clear",
				attr: { type: "button" },
			});
			clear.addEventListener("click", () => {
				this.selectedLabels.clear();
				this.render();
			});
		}

		const manageBtn = this.labelsBarEl.createEl("button", {
			cls: "clickable-icon pi-nav-labels-manage",
			attr: { type: "button", "aria-label": "Configure label → skill mappings" },
		});
		setIcon(manageBtn, "sliders-horizontal");
		manageBtn.addEventListener("click", () => this.host.manageLabelSkills());
	}

	private renderHostBar(): void {
		this.hostBarEl.empty();
		const canChoose = this.host.canChooseTarget();
		this.hostBarEl.toggle(canChoose);
		if (!canChoose) return;
		const target = this.host.defaultTarget();
		this.hostBarEl.createSpan({ cls: "pi-switcher-host-label", text: "Run new on:" });
		for (const t of ["remote", "local"] as ExecutionTarget[]) {
			const btn = this.hostBarEl.createEl("button", {
				cls: `pi-sessions-pill${target === t ? " is-active" : ""}`,
				text: `${this.host.hostNameForTarget(t)} (${t})`,
				attr: { type: "button" },
			});
			btn.addEventListener("click", () => {
				this.host.setDefaultTarget(t);
				this.render();
			});
		}
	}

	private renderProjectSection(
		proj: ProjectOption,
		openTabs: ChatSession[],
		recentSessions: SessionSummary[],
		activeTab: ChatSession | null,
		isCurrentProject: boolean,
		catalog: ProjectCatalogConfig,
	): void {
		const isExpanded = this.expandedProjects.has(proj.key) || isCurrentProject;
		const attention = summarize(openTabs);
		const section = this.listEl.createDiv({
			cls: `pi-nav-project${isCurrentProject ? " is-current" : ""}${isExpanded ? " is-expanded" : ""}`,
		});

		const head = section.createDiv({ cls: "pi-nav-project-head" });

		const chevBtn = head.createEl("button", {
			cls: "pi-nav-chev clickable-icon",
			attr: { type: "button", "aria-label": isExpanded ? "Collapse project" : "Expand project" },
		});
		setIcon(chevBtn, isExpanded ? "chevron-down" : "chevron-right");
		chevBtn.addEventListener("click", (evt) => {
			evt.stopPropagation();
			if (this.expandedProjects.has(proj.key)) this.expandedProjects.delete(proj.key);
			else this.expandedProjects.add(proj.key);
			this.render();
		});

		if (attention) {
			const statusEl = head.createDiv({ cls: "pi-tab-status pi-nav-proj-icon" });
			renderStatus(statusEl, attention.status);
		} else {
			setIcon(head.createDiv({ cls: "pi-nav-proj-icon" }), isCurrentProject ? "folder-open" : "folder");
		}

		const titleArea = head.createDiv({ cls: "pi-nav-proj-main" });
		const titleLine = titleArea.createDiv({ cls: "pi-nav-proj-title-line" });
		titleLine.createSpan({ cls: "pi-nav-proj-name", text: proj.label });
		if (openTabs.length > 0) {
			titleLine.createSpan({ cls: "pi-project-count-pill", text: String(openTabs.length) });
		}
		if (proj.tags.length) {
			const tagsRow = titleArea.createDiv({ cls: "pi-nav-proj-tags" });
			for (const t of proj.tags) {
				tagsRow.createSpan({ cls: "pi-label-chip is-compact", text: t });
			}
		}

		head.addEventListener("click", () => {
			this.expandedProjects.add(proj.key);
			void Promise.resolve(this.host.selectProject(proj.key)).then(() => {
				if (this.isOpen) this.render();
			});
		});

		const actions = head.createDiv({ cls: "pi-nav-proj-actions" });
		const addAction = (icon: string, label: string, fn: () => void) => {
			const btn = actions.createEl("button", {
				cls: "clickable-icon pi-nav-icon-btn",
				attr: { type: "button", "aria-label": label },
			});
			setIcon(btn, icon);
			btn.addEventListener("click", (evt) => {
				evt.stopPropagation();
				fn();
			});
		};
		addAction("tag", `Edit labels for "${proj.label}"`, () => this.host.editProjectLabels(proj));
		if (proj.notePath) {
			addAction("file-text", `Open "${proj.label}" note`, () => {
				this.close();
				this.host.openProjectNote(proj);
			});
		}
		addAction("moon", `Unload "${proj.label}"`, () => {
			void Promise.resolve(this.host.unloadProject(proj.key)).then(() => {
				if (this.isOpen) this.render();
			});
		});

		if (!isExpanded) return;

		const body = section.createDiv({ cls: "pi-nav-project-body" });

		// Living Project Memory strip
		this.renderMemoryStrip(body, proj);

		// Open tabs in this project
		for (const tab of openTabs) {
			this.renderOpenTabRow(body, tab, tab === activeTab, false, catalog);
		}

		// Recent closed chats (collapsed after top 3 unless expanded)
		if (recentSessions.length) {
			const showAll = this.expandedRecent.has(proj.key);
			const slice = showAll ? recentSessions : recentSessions.slice(0, 3);
			for (const session of slice) {
				this.renderRecentSessionRow(body, session);
			}
			if (recentSessions.length > 3) {
				const moreBtn = body.createEl("button", {
					cls: "pi-nav-more-btn",
					text: showAll ? "Show fewer recent chats" : `Show ${recentSessions.length - 3} more recent chats`,
					attr: { type: "button" },
				});
				moreBtn.addEventListener("click", () => {
					if (showAll) this.expandedRecent.delete(proj.key);
					else this.expandedRecent.add(proj.key);
					this.render();
				});
			}
		}

		// Quick + New Agy / + New Pi row inside this project
		const newRow = body.createDiv({ cls: "pi-nav-new-row" });
		const target = this.host.defaultTarget();
		const mkNew = (backend: AgentBackend, icon: string, text: string) => {
			const btn = newRow.createEl("button", {
				cls: "pi-nav-new-btn",
				attr: { type: "button" },
			});
			setIcon(btn.createSpan({ cls: "pi-icon" }), icon);
			btn.createSpan({ text });
			btn.addEventListener("click", () => {
				this.close();
				this.host.newTab(backend, proj.key, target);
			});
		};
		mkNew("acp", "sparkles", "New Agy");
		mkNew("pi", "terminal", "New Pi");
	}

	private renderMemoryStrip(container: HTMLElement, proj: ProjectOption): void {
		const mem = this.memoryCache.get(proj.key);
		const summary = mem ? summarizeProjectMemory(mem) : null;
		const expanded = this.expandedMemory.has(proj.key);
		const syncing = this.syncingProjects.has(proj.key);

		const strip = container.createDiv({ cls: `pi-nav-memory-strip${expanded ? " is-expanded" : ""}` });
		const toggleBtn = strip.createEl("button", {
			cls: "pi-nav-memory-toggle",
			attr: { type: "button", "aria-expanded": String(expanded) },
		});
		setIcon(toggleBtn.createSpan({ cls: "pi-icon" }), "brain");
		const parts: string[] = [];
		if (summary && (summary.openTaskCount > 0 || summary.doneTaskCount > 0)) {
			parts.push(`${summary.openTaskCount} open ${summary.openTaskCount === 1 ? "task" : "tasks"}`);
		}
		if (summary && summary.knowledgeCount > 0) {
			parts.push(`${summary.knowledgeCount} notes`);
		}
		if (summary && summary.updatedAt > 0) {
			parts.push(relativeTime(summary.updatedAt));
		}
		toggleBtn.createSpan({
			cls: "pi-nav-memory-label",
			text: parts.length ? parts.join(" · ") : "Project memory (auto-synced)",
		});
		toggleBtn.addEventListener("click", () => {
			if (expanded) this.expandedMemory.delete(proj.key);
			else this.expandedMemory.add(proj.key);
			this.render();
		});

		const syncBtn = strip.createEl("button", {
			cls: `clickable-icon pi-nav-icon-btn${syncing ? " is-spinning" : ""}`,
			attr: { type: "button", "aria-label": "Sync project memory now" },
		});
		setIcon(syncBtn, "refresh-cw");
		syncBtn.addEventListener("click", (evt) => {
			evt.stopPropagation();
			if (this.syncingProjects.has(proj.key)) return;
			this.syncingProjects.add(proj.key);
			this.render();
			void this.host
				.syncProjectMemory(proj.key)
				.finally(async () => {
					this.syncingProjects.delete(proj.key);
					const fresh = await this.host.loadProjectMemory(proj.key).catch(() => null);
					if (fresh) this.memoryCache.set(proj.key, fresh);
					if (this.isOpen) this.render();
				});
		});

		if (!expanded) return;

		const card = container.createDiv({ cls: "pi-nav-memory-card" });
		if (!mem || (!mem.tasks.length && !mem.knowledge.length && !mem.deadEnds.length)) {
			card.createDiv({
				cls: "pi-nav-memory-empty",
				text: "No tasks or learned facts recorded yet. Memory updates automatically when chats go idle or close.",
			});
			return;
		}

		if (mem.tasks.length) {
			card.createDiv({ cls: "pi-nav-memory-heading", text: "Tasks" });
			const list = card.createDiv({ cls: "pi-nav-memory-tasks" });
			mem.tasks.forEach((task, idx) => {
				const row = list.createDiv({ cls: `pi-nav-task-row is-${task.status}` });
				const cb = row.createEl("input", { attr: { type: "checkbox" } });
				cb.checked = task.status === "done";
				cb.indeterminate = task.status === "in-progress";
				cb.addEventListener("change", () => {
					const next = nextTaskStatus(task.status);
					void this.host.toggleProjectTask(proj.key, idx, next).then(async () => {
						const fresh = await this.host.loadProjectMemory(proj.key).catch(() => null);
						if (fresh) this.memoryCache.set(proj.key, fresh);
						if (this.isOpen) this.render();
					});
				});
				const textWrap = row.createDiv({ cls: "pi-nav-task-text" });
				textWrap.createSpan({ text: task.text });
				if (task.status === "in-progress" || task.status === "blocked") {
					textWrap.createSpan({ cls: `pi-nav-task-status is-${task.status}`, text: task.status });
				}
			});
		}

		if (mem.knowledge.length) {
			card.createDiv({ cls: "pi-nav-memory-heading", text: "Learned knowledge" });
			const ul = card.createEl("ul", { cls: "pi-nav-memory-bullets" });
			for (const k of mem.knowledge.slice(0, 8)) {
				ul.createEl("li", { text: k });
			}
		}

		if (mem.deadEnds.length) {
			card.createDiv({ cls: "pi-nav-memory-heading", text: "Dead ends" });
			const ul = card.createEl("ul", { cls: "pi-nav-memory-bullets is-dead" });
			for (const d of mem.deadEnds.slice(0, 5)) {
				ul.createEl("li", { text: d });
			}
		}

		const openFileBtn = card.createEl("button", {
			cls: "pi-nav-more-btn",
			text: "Open memory file",
			attr: { type: "button" },
		});
		openFileBtn.addEventListener("click", () => this.host.openProjectMemoryFile(proj.key));
	}

	private renderOpenTabRow(
		container: HTMLElement,
		tab: ChatSession,
		isActive: boolean,
		showProjectBadge: boolean,
		catalog: ProjectCatalogConfig,
	): void {
		const row = container.createDiv({ cls: `pi-nav-chat is-open${isActive ? " is-current" : ""}` });
		const statusEl = row.createDiv({ cls: "pi-tab-status pi-nav-chat-status" });
		renderStatus(statusEl, tab.status);

		const main = row.createDiv({ cls: "pi-nav-chat-main" });
		const line = main.createDiv({ cls: "pi-nav-chat-line" });
		const badge = line.createSpan({ cls: "pi-backend-badge", text: tab.backendLabel });
		badge.dataset.backend = tab.backend;
		if (this.host.canChooseTarget() || tab.isRemote) {
			const h = line.createSpan({ cls: "pi-host-badge", text: tab.hostName });
			h.dataset.target = tab.target;
		}
		if (showProjectBadge && tab.project) {
			line.createSpan({ cls: "pi-project-badge", text: projectDisplayName(tab.project, catalog) });
		}
		line.createSpan({ cls: "pi-nav-chat-title", text: tab.title });
		if (tab.detail) {
			main.createDiv({ cls: "pi-nav-chat-sub", text: tab.detail });
		}

		const actions = row.createDiv({ cls: "pi-nav-chat-actions" });
		const addAct = (icon: string, label: string, fn: () => void) => {
			const b = actions.createEl("button", {
				cls: "clickable-icon pi-nav-icon-btn",
				attr: { type: "button", "aria-label": label },
			});
			setIcon(b, icon);
			b.addEventListener("click", (evt) => {
				evt.stopPropagation();
				fn();
			});
		};
		addAct("folder-input", "Move chat to project", () => this.host.moveTabProject(tab));
		addAct("refresh-cw", `Reload ${tab.backendLabel}`, () => this.host.reloadTab(tab));
		if (tab.heldSessionFile || !tab.isEmpty) {
			addAct("archive", "Archive conversation", () => {
				this.host.archiveTab(tab);
				this.render();
			});
		}
		addAct("x", "Close tab", () => {
			this.host.closeTab(tab);
			this.render();
		});

		row.addEventListener("click", () => {
			this.close();
			this.host.selectTab(tab);
		});
	}

	private renderRecentSessionRow(container: HTMLElement, session: SessionSummary): void {
		const row = container.createDiv({ cls: "pi-nav-chat is-recent" });
		const icon = row.createDiv({ cls: "pi-nav-chat-status" });
		setIcon(icon, "clock");

		const main = row.createDiv({ cls: "pi-nav-chat-main" });
		const line = main.createDiv({ cls: "pi-nav-chat-line" });
		const isAcp = session.path.startsWith("acp:");
		const badge = line.createSpan({ cls: "pi-backend-badge", text: isAcp ? "Agy" : "Pi" });
		badge.dataset.backend = isAcp ? "acp" : "pi";
		line.createSpan({ cls: "pi-nav-chat-title", text: session.title });

		const metaParts = [relativeTime(session.mtime)];
		if (session.host) metaParts.push(session.host);
		main.createDiv({ cls: "pi-nav-chat-sub", text: metaParts.filter(Boolean).join(" · ") });

		const actions = row.createDiv({ cls: "pi-nav-chat-actions" });
		const archiveBtn = actions.createEl("button", {
			cls: "clickable-icon pi-nav-icon-btn",
			attr: { type: "button", "aria-label": "Archive conversation" },
		});
		setIcon(archiveBtn, "archive");
		archiveBtn.addEventListener("click", (evt) => {
			evt.stopPropagation();
			this.host.archiveSession(session);
		});

		const moreBtn = actions.createEl("button", {
			cls: "clickable-icon pi-nav-icon-btn pi-nav-chat-more",
			attr: { type: "button", "aria-label": "Session actions" },
		});
		setIcon(moreBtn, "more-horizontal");
		moreBtn.addEventListener("click", (evt) => {
			evt.stopPropagation();
			const menu = new Menu();
			menu.addItem((i) => i.setTitle("Rename…").setIcon("pencil").onClick(() => this.host.renameSession(session)));
			menu.addItem((i) => i.setTitle("Move to project…").setIcon("folder-input").onClick(() => this.host.setSessionProject(session)));
			if (!isAcp) {
				menu.addItem((i) => i.setTitle("Duplicate").setIcon("copy").onClick(() => this.host.duplicateSession(session)));
			}
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("Archive").setIcon("archive").onClick(() => this.host.archiveSession(session)));
			menu.showAtMouseEvent(evt);
		});

		row.addEventListener("click", () => {
			this.close();
			this.host.openSession(session);
		});
	}

	private renderUnassignedSection(openTabs: ChatSession[], recentSessions: SessionSummary[], activeTab: ChatSession | null): void {
		const catalog = this.host.catalog();
		const section = this.listEl.createDiv({ cls: "pi-nav-unassigned" });
		section.createDiv({ cls: "pi-nav-section-label", text: "Unassigned chats" });
		for (const tab of openTabs) this.renderOpenTabRow(section, tab, tab === activeTab, false, catalog);
		for (const s of recentSessions.slice(0, 5)) this.renderRecentSessionRow(section, s);
	}

	private renderUnloadedRow(container: HTMLElement, proj: ProjectOption): void {
		const row = container.createDiv({ cls: "pi-nav-unloaded-row" });
		setIcon(row.createSpan({ cls: "pi-icon" }), "moon");
		const main = row.createDiv({ cls: "pi-nav-proj-main" });
		main.createDiv({ cls: "pi-nav-proj-name", text: proj.label });
		if (proj.tags.length) {
			const tagsRow = main.createDiv({ cls: "pi-nav-proj-tags" });
			for (const t of proj.tags) tagsRow.createSpan({ cls: "pi-label-chip is-compact", text: t });
		}
		row.addEventListener("click", () => {
			this.expandedProjects.add(proj.key);
			void Promise.resolve(this.host.selectProject(proj.key)).then(() => {
				if (this.isOpen) this.render();
			});
		});
	}

	private renderSearchView(
		query: string,
		projects: ProjectOption[],
		tabsByProject: Map<string, ChatSession[]>,
		recentByProject: Map<string, SessionSummary[]>,
		unassignedTabs: ChatSession[],
		unassignedRecent: SessionSummary[],
		activeTab: ChatSession | null,
		activeProject: string | null,
		catalog: ProjectCatalogConfig,
	): void {
		const match = prepareFuzzySearch(query);

		// Matching projects (loaded AND unloaded!)
		const projHits = projects
			.map((p) => {
				const haystack = [p.label, ...p.tags, p.folder ?? "", p.notePath ?? ""].join(" ");
				const score = match(haystack)?.score;
				return score === undefined ? null : { p, score };
			})
			.filter((x): x is { p: ProjectOption; score: number } => x !== null)
			.sort((a, b) => (a.p.loaded !== b.p.loaded ? (a.p.loaded ? -1 : 1) : b.score - a.score));

		if (projHits.length) {
			this.listEl.createDiv({ cls: "pi-nav-section-label", text: "Projects" });
			for (const { p } of projHits.slice(0, 15)) {
				if (p.loaded) {
					const key = canonicalProjectKey(p.key, catalog) ?? p.key;
					this.renderProjectSection(
						p,
						tabsByProject.get(key) ?? [],
						recentByProject.get(key) ?? [],
						activeTab,
						Boolean(activeProject) && sameProject(p.key, activeProject, catalog),
						catalog,
					);
				} else {
					this.renderUnloadedRow(this.listEl, p);
				}
			}
		}

		// Matching open + recent chats
		const allOpen = [...[...tabsByProject.values()].flat(), ...unassignedTabs];
		const tabHits = allOpen
			.map((t) => ({ t, score: match(`${t.title} ${projectDisplayName(t.project, catalog)}`)?.score }))
			.filter((x): x is { t: ChatSession; score: number } => x.score !== undefined)
			.sort((a, b) => b.score - a.score);

		const allRecent = [...[...recentByProject.values()].flat(), ...unassignedRecent];
		const recentHits = allRecent
			.map((s) => ({ s, score: match(`${s.title} ${projectDisplayName(this.host.projectOfSession(s.path), catalog)}`)?.score }))
			.filter((x): x is { s: SessionSummary; score: number } => x.score !== undefined)
			.sort((a, b) => b.score - a.score);

		if (tabHits.length || recentHits.length) {
			this.listEl.createDiv({ cls: "pi-nav-section-label", text: "Conversations" });
			for (const { t } of tabHits.slice(0, 8)) this.renderOpenTabRow(this.listEl, t, t === activeTab, true, catalog);
			for (const { s } of recentHits.slice(0, 10)) this.renderRecentSessionRow(this.listEl, s);
		}

		if (!projHits.length && !tabHits.length && !recentHits.length) {
			this.listEl.createDiv({ cls: "pi-nav-empty", text: `No projects or conversations match "${query}".` });
		}

		const hasExact = projects.some((p) => p.label.toLowerCase() === query.toLowerCase());
		if (!hasExact) {
			const createBtn = this.listEl.createEl("button", { cls: "pi-nav-create-inline", attr: { type: "button" } });
			setIcon(createBtn.createSpan({ cls: "pi-icon" }), "folder-plus");
			createBtn.createSpan({ text: `Create project "${query}"` });
			createBtn.addEventListener("click", () => {
				this.close();
				this.host.createProject(query);
			});
		}
	}

	private renderFooter(): void {
		this.footerEl.empty();
		const addBtn = (icon: string, text: string, fn: () => void) => {
			const b = this.footerEl.createEl("button", { cls: "pi-nav-footer-btn", attr: { type: "button" } });
			setIcon(b.createSpan({ cls: "pi-icon" }), icon);
			b.createSpan({ text });
			b.addEventListener("click", fn);
		};
		addBtn("folder-plus", "New project", () => {
			this.close();
			this.host.createProject(this.searchEl.value.trim() || undefined);
		});
		addBtn("sparkles", "Organize", () => {
			this.close();
			this.host.organizeProjects();
		});
	}
}
