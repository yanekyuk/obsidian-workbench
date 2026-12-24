import { Menu, moment, prepareFuzzySearch, setIcon } from "obsidian";
import { normalizeSessionRef } from "../conversationBriefs";
import {
	summarizeProjectMemory,
	type ProjectMemory,
	type ProjectTaskStatus,
} from "../projectMemory";
import {
	NO_PROJECT_SCOPE,
	matchesProjectScope,
	projectDisplayName,
	sameProject,
	type ProjectCatalogConfig,
	type ProjectOption,
	type ProjectScopeSelection,
} from "../projectScope";
import type { AgentBackend } from "../rpc/AgentClient";
import { listSessions, type SessionSummary } from "../sessions";
import type { ExecutionTarget } from "../syncedState";
import type { ChatSession } from "./ChatSession";
import { renderStatus } from "./TabSwitcher";

const INITIAL_RECENT_LIMIT = 30;

export interface ConversationsNavigatorHost {
	projects(): ProjectOption[];
	catalog(): ProjectCatalogConfig;
	projectScope(): ProjectScopeSelection;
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
	selectScope(scope: ProjectScopeSelection): void | Promise<void>;
	openProjectsNavigator(): void;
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
	return cur === "done" ? "todo" : "done";
}

/**
 * Dedicated Conversations Navigator drawer scoped to the active project selection:
 * - Compact scope strip with quick pills for current/last project, "All projects", and "No project".
 * - Collapsible Project Memory strip when a specific real project is selected.
 * - Open tabs and unarchived Recent chats (archived sessions stay completely invisible).
 */
export class ConversationsNavigator {
	readonly el: HTMLElement;
	private searchEl: HTMLInputElement;
	private scopeBarEl: HTMLElement;
	private hostBarEl: HTMLElement;
	private listEl: HTMLElement;
	private footerEl: HTMLElement;

	private lastRealProject: string | null = null;
	private expandedMemory = new Set<string>();
	private showAllRecent = false;

	private sessions: SessionSummary[] = [];
	private remoteOffline = false;
	private remoteHostName = "";
	private memoryCache = new Map<string, ProjectMemory>();
	private syncingProjects = new Set<string>();
	private loadId = 0;

	onClose: () => void = () => {};

	constructor(
		parent: HTMLElement,
		private host: ConversationsNavigatorHost,
	) {
		this.el = parent.createDiv({ cls: "pi-nav pi-convs-nav" });
		this.el.hide();

		const searchRow = this.el.createDiv({ cls: "pi-nav-search-row" });
		const searchWrap = searchRow.createDiv({ cls: "pi-nav-search-wrap" });
		setIcon(searchWrap.createSpan({ cls: "pi-icon" }), "search");
		this.searchEl = searchWrap.createEl("input", {
			type: "search",
			cls: "pi-nav-search",
			attr: { placeholder: "Search conversations…" },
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
			attr: { type: "button", "aria-label": "Close conversations navigator" },
		});
		setIcon(closeBtn, "x");
		closeBtn.addEventListener("click", () => this.close());

		this.scopeBarEl = this.el.createDiv({ cls: "pi-conv-scope-bar" });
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
		this.showAllRecent = false;
		const active = this.host.activeProject();
		if (active) this.lastRealProject = active;
		this.render();
		this.searchEl.focus();
		void this.refresh();
	}

	close(notify = true): void {
		if (!this.isOpen) return;
		this.el.hide();
		if (notify) this.onClose();
	}

	toggle(): void {
		if (this.isOpen) this.close();
		else this.open();
	}

	update(): void {
		if (!this.isOpen) return;
		const active = this.host.activeProject();
		if (active) this.lastRealProject = active;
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

		const activeProj = this.host.activeProject();
		if (activeProj) {
			try {
				const mem = await this.host.loadProjectMemory(activeProj);
				this.memoryCache.set(activeProj, mem);
			} catch {
				// ignore
			}
		}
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
		const scope = this.host.projectScope();
		const activeProj = this.host.activeProject();
		if (activeProj) this.lastRealProject = activeProj;

		const allTabs = this.host.tabs();
		const activeTab = this.host.activeTab();
		const query = this.searchEl.value.trim();
		const showProjectBadge = scope === null;

		this.renderScopeBar(scope, activeProj, catalog);
		this.renderHostBar();

		const openSessionRefs = new Set<string>();
		let openTabs: ChatSession[] = [];
		for (const tab of allTabs) {
			if (tab.heldSessionFile) openSessionRefs.add(normalizeSessionRef(tab.heldSessionFile));
			if (matchesProjectScope(tab.project, scope, catalog)) {
				openTabs.push(tab);
			}
		}

		let recentSessions: SessionSummary[] = [];
		for (const session of this.sessions) {
			const ref = normalizeSessionRef(session.path);
			if (openSessionRefs.has(ref)) continue;
			const proj = this.host.projectOfSession(session.path);
			if (matchesProjectScope(proj, scope, catalog)) {
				recentSessions.push(session);
			}
		}

		if (query) {
			const match = prepareFuzzySearch(query);
			openTabs = openTabs
				.map((t) => ({ t, score: match(`${t.title} ${projectDisplayName(t.project, catalog)}`)?.score }))
				.filter((x): x is { t: ChatSession; score: number } => x.score !== undefined)
				.sort((a, b) => b.score - a.score)
				.map((x) => x.t);
			recentSessions = recentSessions
				.map((s) => ({
					s,
					score: match(`${s.title} ${projectDisplayName(this.host.projectOfSession(s.path), catalog)}`)?.score,
				}))
				.filter((x): x is { s: SessionSummary; score: number } => x.score !== undefined)
				.sort((a, b) => b.score - a.score)
				.map((x) => x.s);
		}

		this.listEl.empty();

		if (this.remoteOffline) {
			this.listEl.createDiv({
				cls: "pi-nav-notice",
				text: `${this.remoteHostName || "Remote host"} is offline — showing local sessions.`,
			});
		}

		// Living Project Memory strip only when scoped to a specific real project
		if (activeProj && !query) {
			this.renderMemoryStrip(this.listEl, activeProj, catalog);
		}

		if (openTabs.length) {
			this.listEl.createDiv({ cls: "pi-nav-section-label", text: "Open" });
			for (const tab of openTabs) {
				this.renderOpenTabRow(this.listEl, tab, tab === activeTab, showProjectBadge, catalog);
			}
		}

		if (recentSessions.length) {
			this.listEl.createDiv({ cls: "pi-nav-section-label", text: "Recent" });
			const cap = query ? 30 : this.showAllRecent ? recentSessions.length : INITIAL_RECENT_LIMIT;
			const slice = recentSessions.slice(0, cap);
			for (const session of slice) {
				this.renderRecentSessionRow(this.listEl, session, showProjectBadge, catalog);
			}
			if (!query && recentSessions.length > INITIAL_RECENT_LIMIT) {
				const moreBtn = this.listEl.createEl("button", {
					cls: "pi-nav-more-btn",
					text: this.showAllRecent
						? "Show fewer"
						: `Show ${recentSessions.length - INITIAL_RECENT_LIMIT} more`,
					attr: { type: "button" },
				});
				moreBtn.addEventListener("click", () => {
					this.showAllRecent = !this.showAllRecent;
					this.render();
				});
			}
		}

		if (!openTabs.length && !recentSessions.length) {
			const msg = query
				? `No conversations match "${query}".`
				: scope === NO_PROJECT_SCOPE
					? "No unassigned conversations yet."
					: activeProj
						? `No conversations in ${projectDisplayName(activeProj, catalog)} yet.`
						: "No conversations yet.";
			this.listEl.createDiv({ cls: "pi-nav-empty", text: msg });
		}

		this.renderFooter(activeProj);
	}

	private renderScopeBar(
		scope: ProjectScopeSelection,
		activeProj: string | null,
		catalog: ProjectCatalogConfig,
	): void {
		this.scopeBarEl.empty();
		const pills = this.scopeBarEl.createDiv({ cls: "pi-conv-scope-pills" });

		const addPill = (label: string, targetScope: ProjectScopeSelection, isActive: boolean) => {
			const btn = pills.createEl("button", {
				cls: `pi-conv-scope-pill${isActive ? " is-active" : ""}`,
				text: label,
				attr: { type: "button", "aria-pressed": String(isActive) },
			});
			btn.addEventListener("click", () => {
				if (targetScope === scope) return;
				void Promise.resolve(this.host.selectScope(targetScope)).then(() => {
					if (this.isOpen) {
						this.showAllRecent = false;
						this.render();
						void this.refresh();
					}
				});
			});
		};

		const projectPillKey = activeProj ?? this.lastRealProject;
		if (projectPillKey) {
			addPill(
				projectDisplayName(projectPillKey, catalog),
				projectPillKey,
				Boolean(activeProj && sameProject(activeProj, projectPillKey, catalog)),
			);
		}
		addPill("All projects", null, scope === null);
		addPill("No project", NO_PROJECT_SCOPE, scope === NO_PROJECT_SCOPE);

		const switchBtn = this.scopeBarEl.createEl("button", {
			cls: "clickable-icon pi-nav-icon-btn pi-conv-projects-btn",
			attr: { type: "button", "aria-label": "Choose another project" },
		});
		setIcon(switchBtn, "folder");
		switchBtn.addEventListener("click", () => this.host.openProjectsNavigator());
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

	private renderMemoryStrip(container: HTMLElement, projectKey: string, catalog: ProjectCatalogConfig): void {
		const mem = this.memoryCache.get(projectKey);
		const summary = mem ? summarizeProjectMemory(mem) : null;
		const expanded = this.expandedMemory.has(projectKey);
		const syncing = this.syncingProjects.has(projectKey);

		const wrap = container.createDiv({ cls: "pi-conv-memory-wrap" });
		const strip = wrap.createDiv({ cls: `pi-nav-memory-strip${expanded ? " is-expanded" : ""}` });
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
			text: parts.length ? parts.join(" · ") : `${projectDisplayName(projectKey, catalog)} memory`,
		});
		toggleBtn.addEventListener("click", () => {
			if (expanded) this.expandedMemory.delete(projectKey);
			else this.expandedMemory.add(projectKey);
			this.render();
		});

		const syncBtn = strip.createEl("button", {
			cls: `clickable-icon pi-nav-icon-btn${syncing ? " is-spinning" : ""}`,
			attr: { type: "button", "aria-label": "Sync project memory now" },
		});
		setIcon(syncBtn, "refresh-cw");
		syncBtn.addEventListener("click", (evt) => {
			evt.stopPropagation();
			if (this.syncingProjects.has(projectKey)) return;
			this.syncingProjects.add(projectKey);
			this.render();
			void this.host
				.syncProjectMemory(projectKey)
				.finally(async () => {
					this.syncingProjects.delete(projectKey);
					const fresh = await this.host.loadProjectMemory(projectKey).catch(() => null);
					if (fresh) this.memoryCache.set(projectKey, fresh);
					if (this.isOpen) this.render();
				});
		});

		if (!expanded) return;

		const card = wrap.createDiv({ cls: "pi-nav-memory-card" });
		if (!mem || (!mem.tasks.length && !mem.knowledge.length && !mem.deadEnds.length)) {
			card.createDiv({
				cls: "pi-nav-memory-empty",
				text: "No tasks or learned facts recorded yet. Memory updates automatically when chats go idle, close, or archive.",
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
					void this.host.toggleProjectTask(projectKey, idx, next).then(async () => {
						const fresh = await this.host.loadProjectMemory(projectKey).catch(() => null);
						if (fresh) this.memoryCache.set(projectKey, fresh);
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
		openFileBtn.addEventListener("click", () => this.host.openProjectMemoryFile(projectKey));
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
		if (showProjectBadge) {
			if (tab.project) {
				line.createSpan({ cls: "pi-project-badge", text: projectDisplayName(tab.project, catalog) });
			} else {
				line.createSpan({ cls: "pi-project-badge is-none", text: "No project" });
			}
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

	private renderRecentSessionRow(
		container: HTMLElement,
		session: SessionSummary,
		showProjectBadge: boolean,
		catalog: ProjectCatalogConfig,
	): void {
		const row = container.createDiv({ cls: "pi-nav-chat is-recent" });
		const icon = row.createDiv({ cls: "pi-nav-chat-status" });
		setIcon(icon, "clock");

		const main = row.createDiv({ cls: "pi-nav-chat-main" });
		const line = main.createDiv({ cls: "pi-nav-chat-line" });
		const isAcp = session.path.startsWith("acp:");
		const badge = line.createSpan({ cls: "pi-backend-badge", text: isAcp ? "Agy" : "Pi" });
		badge.dataset.backend = isAcp ? "acp" : "pi";
		if (showProjectBadge) {
			const proj = this.host.projectOfSession(session.path);
			if (proj) {
				line.createSpan({ cls: "pi-project-badge", text: projectDisplayName(proj, catalog) });
			} else {
				line.createSpan({ cls: "pi-project-badge is-none", text: "No project" });
			}
		}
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
			menu.addItem((i) =>
				i.setTitle("Move to project…").setIcon("folder-input").onClick(() => this.host.setSessionProject(session)),
			);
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

	private renderFooter(activeProj: string | null): void {
		this.footerEl.empty();
		const target = this.host.defaultTarget();
		const addBtn = (backend: AgentBackend, icon: string, text: string) => {
			const b = this.footerEl.createEl("button", { cls: "pi-nav-footer-btn", attr: { type: "button" } });
			setIcon(b.createSpan({ cls: "pi-icon" }), icon);
			b.createSpan({ text });
			b.addEventListener("click", () => {
				this.close();
				this.host.newTab(backend, activeProj, target);
			});
		};
		addBtn("acp", "sparkles", "New Agy");
		addBtn("pi", "terminal", "New Pi");
	}
}
