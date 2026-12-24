import { ItemView, Menu, Notice, TFile, setIcon, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type PiAgentPlugin from "../main";
import { normalizeSessionRef } from "../conversationBriefs";
import {
	NO_PROJECT_SCOPE,
	isNoProjectScope,
	matchesProjectScope,
	projectDisplayName,
	resolveProjectFile,
	sameProject,
	type ProjectOption,
} from "../projectScope";
import { backendLabel, type AgentBackend } from "../rpc/AgentClient";
import type { SessionSummary } from "../sessions";
import type { ExecutionTarget } from "../syncedState";
import { ChatSession, type SessionHost } from "./ChatSession";
import { ConversationsNavigator } from "./ConversationsNavigator";
import { confirmAction } from "./modals";
import type { TabModeState } from "../modes";
import { ProjectsNavigator } from "./ProjectsNavigator";
import { savedTabsFrom, type SavedTab } from "./savedTabs";
import { renderStatus, summarize } from "./TabSwitcher";

export const VIEW_TYPE_PI = "pi-workbench-chat";

// The chat panel: a two-line top bar with separate Projects and Conversations navigators,
// and one or more tabs, each a conversation with its own agent.
export class ChatView extends ItemView {
	private tabs: ChatSession[] = [];
	private active: ChatSession | null = null;
	private saved: { tabs: SavedTab[]; active: number } | null = null;
	private ready = false;
	private adopted: SavedTab[] = [];
	private sessionHost: SessionHost;

	private tabsEl!: HTMLElement;
	private projectTriggerEl!: HTMLElement;
	private projectIconEl!: HTMLElement;
	private projectLabelEl!: HTMLElement;
	private projectAttentionEl!: HTMLElement;
	private convTriggerEl!: HTMLElement;
	private convAttentionEl!: HTMLElement;
	private backendEl!: HTMLElement;
	private hostEl!: HTMLElement;
	private nameEl!: HTMLElement;
	private reloadBtn!: HTMLElement;
	private projectsNav!: ProjectsNavigator;
	private conversationsNav!: ConversationsNavigator;

	private tabChangedRaf: number | null = null;
	private lastHeaderText = "";
	private lastProjectSig = "";
	private lastProjectIcon = "";
	private lastBackend = "";
	private lastHostSig = "";
	private lastTitleText = "";
	private lastProjAttentionSig = "";
	private lastConvAttentionSig = "";

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: PiAgentPlugin,
	) {
		super(leaf);
		this.sessionHost = {
			app: this.app,
			plugin,
			view: this,
			viewType: VIEW_TYPE_PI,
			isShowing: (tab) =>
				tab === this.active &&
				this.contentEl.isShown() &&
				!this.projectsNav.isOpen &&
				!this.conversationsNav.isOpen,
			changed: (tab) => this.onTabChanged(tab),
			reveal: (tab) => void this.revealTab(tab),
			sessionsChanged: () => {
				this.app.workspace.requestSaveLayout();
				void this.conversationsNav.refresh();
				this.projectsNav.update();
			},
			closeDrawer: () => this.closeNavigators(),
			openFreshTab: (prompt, opts) => void this.openFreshTabWithPrompt(prompt, opts),
		};
	}

	getViewType(): string {
		return VIEW_TYPE_PI;
	}

	getDisplayText(): string {
		return this.active ? `${this.active.backendLabel} · ${this.active.title}` : "Agent Workbench";
	}

	getIcon(): string {
		return "pi";
	}

	getState(): Record<string, unknown> {
		const kept = this.tabs.filter((tab) => tab.heldSessionFile !== null);
		return {
			...super.getState(),
			tabs: kept.map((tab) => ({
				sessionFile: tab.heldSessionFile,
				title: tab.title,
				backend: tab.backend,
				target: tab.target,
				modeState: tab.tabModeState,
			})),
			active: this.active ? kept.indexOf(this.active) : 0,
		};
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const saved = savedTabsFrom(state);
		if (saved && !this.ready) this.saved = saved;
		else if (saved) for (const tab of saved.tabs) if (this.plugin.canRestoreTab(tab.sessionFile, undefined, tab.target)) this.addTab(tab, false);
		await super.setState(state, result);
	}

	adoptTabs(tabs: SavedTab[]): void {
		if (!this.ready) return void this.adopted.push(...tabs);
		for (const tab of tabs) if (this.plugin.canRestoreTab(tab.sessionFile, undefined, tab.target)) this.addTab(tab, false);
		this.app.workspace.requestSaveLayout();
	}

	async onOpen(): Promise<void> {
		this.buildDom();
		this.watchStatusBar();
		window.setTimeout(() => this.init());
	}

	async onClose(): Promise<void> {
		if (this.tabChangedRaf !== null) {
			window.cancelAnimationFrame(this.tabChangedRaf);
			this.tabChangedRaf = null;
		}
		this.projectsNav?.close(false);
		this.conversationsNav?.close(false);
		await Promise.all(this.tabs.map((tab) => tab.dispose()));
	}

	private watchStatusBar(): void {
		let raf: number | null = null;
		let lastClearance = "";
		const runMeasure = () => {
			raf = null;
			const bar = this.contentEl.ownerDocument.querySelector(".status-bar")?.getBoundingClientRect();
			const panel = this.contentEl.getBoundingClientRect();
			const covered = bar && bar.width > 0 && panel.width > 0 && bar.left < panel.right && bar.right > panel.left && bar.top < panel.bottom && bar.bottom > panel.top;
			const next = covered ? `${Math.ceil(panel.bottom - bar.top)}px` : "0px";
			if (next === lastClearance) return;
			lastClearance = next;
			this.contentEl.setCssProps({ "--pi-status-bar-clearance": next });
		};
		const measure = () => {
			if (raf !== null) return;
			raf = window.requestAnimationFrame(runMeasure);
		};
		const observer = new ResizeObserver(measure);
		observer.observe(this.contentEl);
		const bar = this.contentEl.ownerDocument.querySelector(".status-bar");
		if (bar) observer.observe(bar);
		this.register(() => {
			observer.disconnect();
			if (raf !== null) {
				window.cancelAnimationFrame(raf);
				raf = null;
			}
		});
		this.registerEvent(this.app.workspace.on("layout-change", measure));
		this.registerEvent(this.app.workspace.on("resize", measure));
		runMeasure();
	}

	onPaneMenu(menu: Menu, source: string): void {
		super.onPaneMenu(menu, source);
		this.addMenuItems(menu);
	}

	private addMenuItems(menu: Menu): void {
		const tab = this.current();
		menu.addItem((i) => i.setTitle("New tab").setIcon("lucide-file-plus").onClick(() => this.newTab()));
		menu.addItem((i) => i.setTitle("New Pi tab").setIcon("terminal").onClick(() => this.newTab("pi")));
		menu.addItem((i) => i.setTitle("New Agy tab").setIcon("sparkles").onClick(() => this.newTab("acp")));
		if (this.plugin.canChooseTarget) {
			const otherTarget: ExecutionTarget = this.plugin.defaultTarget === "remote" ? "local" : "remote";
			const otherName = this.plugin.hostNameForTarget(otherTarget);
			menu.addItem((i) =>
				i
					.setTitle(`New Pi tab on ${otherName} (${otherTarget})`)
					.setIcon(otherTarget === "remote" ? "cloud" : "laptop")
					.onClick(() => this.newTab("pi", undefined, otherTarget)),
			);
			menu.addItem((i) =>
				i
					.setTitle(`New Agy tab on ${otherName} (${otherTarget})`)
					.setIcon(otherTarget === "remote" ? "cloud" : "laptop")
					.onClick(() => this.newTab("acp", undefined, otherTarget)),
			);
		}
		if (this.tabs.length > 1) menu.addItem((i) => i.setTitle("Close tab").setIcon("x").onClick(() => void this.closeTab(tab)));
		if (tab.heldSessionFile || !tab.isEmpty) {
			menu.addItem((i) => i.setTitle("Archive conversation").setIcon("archive").onClick(() => void this.archiveTab(tab)));
		}
		menu.addSeparator();
		menu.addItem((i) => i.setTitle("New project…").setIcon("folder-plus").onClick(() => void this.plugin.createProjectInteractive()));
		if (tab.project) {
			menu.addItem((i) =>
				i
					.setTitle(`Edit labels for "${projectDisplayName(tab.project, this.plugin.projectCatalog)}"…`)
					.setIcon("tag")
					.onClick(() => void this.plugin.editProjectLabelsInteractive(tab.project!)),
			);
		}
		menu.addItem((i) =>
			i
				.setTitle("Label → Skill mappings…")
				.setIcon("sliders-horizontal")
				.onClick(() => void this.plugin.manageLabelSkillsInteractive()),
		);
		menu.addItem((i) => i.setTitle("Organize projects…").setIcon("sparkles").onClick(() => void this.plugin.organizeProjectsInteractive(tab.backend)));
		menu.addItem((i) =>
			i
				.setTitle(tab.project ? `Move tab to project (${projectDisplayName(tab.project, this.plugin.projectCatalog)})…` : "Assign tab to project…")
				.setIcon("folder-input")
				.onClick(() => void tab.pickProject()),
		);
		menu.addSeparator();
		menu.addItem((i) => i.setTitle("Rename session…").setIcon("pencil").onClick(() => void tab.renameCurrent()));
		menu.addItem((i) => i.setTitle("Sync project memory now").setIcon("brain").onClick(() => void tab.syncMemoryNow(true)));
		menu.addItem((i) => i.setTitle("Fork to new tab").setIcon("git-fork").onClick(() => void this.forkCurrentTab()));
		menu.addItem((i) => i.setTitle("Handoff to fresh tab").setIcon("arrow-right-circle").onClick(() => void tab.handoffToFreshTab()));
		const otherBackend: AgentBackend = tab.backend === "pi" ? "acp" : "pi";
		menu.addItem((i) =>
			i
				.setTitle(`Blind review in fresh ${backendLabel(otherBackend)} tab`)
				.setIcon("shield-check")
				.onClick(() => void tab.blindEvaluateInFreshTab(otherBackend)),
		);
		menu.addItem((i) => i.setTitle("Session retro (promote fixes)").setIcon("wrench").onClick(() => void tab.runRetro()));
		const note = this.app.workspace.getActiveFile();
		if (note && note.extension === "md") {
			const linked = tab.isLinkedTo(note);
			menu.addItem((i) =>
				i
					.setTitle(linked ? `Unlink from "${note.basename}"` : `Link session to "${note.basename}"`)
					.setIcon(linked ? "unlink" : "link")
					.onClick(() => (linked ? void tab.unlinkFrom(note) : tab.linkToNote(note))),
			);
		}
		const advisor = this.plugin.cachedAdvisorModel;
		menu.addItem((i) => i.setTitle(advisor ? `Advisor: ${advisor}…` : "Set advisor model…").setIcon("graduation-cap").onClick(() => void tab.configureAdvisor()));
		menu.addItem((i) => i.setTitle("Compact context").setIcon("fold-vertical").onClick(() => void tab.compact()));
		menu.addItem((i) => i.setTitle("Export conversation to a note").setIcon("file-output").onClick(() => void tab.exportToNote()));
		menu.addSeparator();
		menu.addItem((i) => i.setTitle("Settings…").setIcon("settings").onClick(() => this.plugin.openSettings()));
	}

	// ---------------------------------------------------------------- DOM

	private buildDom(): void {
		const root = this.contentEl;
		root.empty();
		root.addClass("pi-view");

		const toolbar = root.createDiv({ cls: "pi-toolbar" });

		// Row 1: Project selector + More menu
		const projRow = toolbar.createDiv({ cls: "pi-toolbar-row is-project" });
		this.projectTriggerEl = projRow.createEl("button", {
			cls: "pi-toolbar-trigger pi-toolbar-project-trigger is-all",
			attr: { type: "button", "aria-label": "Switch project" },
		});
		this.projectIconEl = this.projectTriggerEl.createSpan({ cls: "pi-icon" });
		setIcon(this.projectIconEl, "layers");
		this.projectLabelEl = this.projectTriggerEl.createSpan({ cls: "pi-toolbar-project-name", text: "All projects" });
		this.projectAttentionEl = this.projectTriggerEl.createSpan({ cls: "pi-tab-status pi-toolbar-attention" });
		this.projectAttentionEl.hide();
		setIcon(this.projectTriggerEl.createSpan({ cls: "pi-toolbar-chevron" }), "chevron-down");
		this.projectTriggerEl.addEventListener("click", () => this.toggleProjects());

		const projButtons = projRow.createDiv({ cls: "pi-toolbar-buttons" });
		const makeBtn = (parent: HTMLElement, icon: string, label: string, run: (evt: MouseEvent) => void) => {
			const el = parent.createDiv({ cls: "clickable-icon pi-toolbar-button", attr: { "aria-label": label } });
			setIcon(el, icon);
			el.addEventListener("click", run);
			return el;
		};
		makeBtn(projButtons, "more-vertical", "More", (evt) => {
			const menu = new Menu();
			this.addMenuItems(menu);
			menu.showAtMouseEvent(evt);
		});

		// Row 2: Conversation selector + New / Reload
		const convRow = toolbar.createDiv({ cls: "pi-toolbar-row is-conversation" });
		this.convTriggerEl = convRow.createEl("button", {
			cls: "pi-toolbar-trigger pi-toolbar-conv-trigger",
			attr: { type: "button", "aria-label": "Switch conversation" },
		});
		this.convAttentionEl = this.convTriggerEl.createSpan({ cls: "pi-tab-status pi-toolbar-attention" });
		this.convAttentionEl.hide();
		this.backendEl = this.convTriggerEl.createSpan({ cls: "pi-backend-badge" });
		this.hostEl = this.convTriggerEl.createSpan({ cls: "pi-host-badge" });
		this.hostEl.hide();
		this.nameEl = this.convTriggerEl.createSpan({ cls: "pi-toolbar-name" });
		setIcon(this.convTriggerEl.createSpan({ cls: "pi-toolbar-chevron" }), "chevron-down");
		this.convTriggerEl.addEventListener("click", () => this.toggleConversations());

		const convButtons = convRow.createDiv({ cls: "pi-toolbar-buttons" });
		makeBtn(convButtons, "plus", "New conversation", () => void this.newSession());
		this.reloadBtn = makeBtn(convButtons, "refresh-cw", "Reload agent (/reload)", () => void this.reload());

		const onNavClosed = () => {
			if (this.projectsNav.isOpen || this.conversationsNav.isOpen) return;
			root.removeClass("is-showing-sessions");
			this.projectTriggerEl.removeClass("is-active");
			this.convTriggerEl.removeClass("is-active");
			this.active?.show();
			this.focusComposer();
		};

		this.projectsNav = new ProjectsNavigator(root, {
			projects: () => this.plugin.listProjects(),
			catalog: () => this.plugin.projectCatalog,
			projectScope: () => this.plugin.projectScope,
			tabs: () => this.tabs,
			selectScope: (scope) => this.plugin.setProjectScope(scope),
			unloadProject: (project) => this.plugin.unloadProject(project),
			openProjectNote: (option: ProjectOption) => {
				const file = resolveProjectFile(this.app, option.key);
				if (file) void this.app.workspace.getLeaf("tab").openFile(file);
			},
			editProjectLabels: (option: ProjectOption) => void this.plugin.editProjectLabelsInteractive(option.key),
			manageLabelSkills: () => void this.plugin.manageLabelSkillsInteractive(),
			createProject: (initialName) => void this.plugin.createProjectInteractive(initialName),
			organizeProjects: () => void this.plugin.organizeProjectsInteractive(this.active?.backend),
		});
		this.projectsNav.onClose = onNavClosed;

		this.conversationsNav = new ConversationsNavigator(root, {
			projects: () => this.plugin.listProjects(),
			catalog: () => this.plugin.projectCatalog,
			projectScope: () => this.plugin.projectScope,
			activeProject: () => this.plugin.activeProject,
			tabs: () => this.tabs,
			activeTab: () => this.active,
			sessionDirs: () => this.plugin.sessionDirectories(),
			loadSessions: () => this.plugin.loadSessionList(),
			projectOfSession: (path) => this.plugin.projectOfSession(path),
			loadProjectMemory: (projectKey) => this.plugin.getProjectMemory(projectKey),
			syncProjectMemory: (projectKey) => this.plugin.syncProjectMemoryNow(projectKey),
			toggleProjectTask: async (projectKey, idx, next) => {
				await this.plugin.toggleProjectTask(projectKey, idx, next);
			},
			openProjectMemoryFile: (projectKey) => this.plugin.openProjectMemoryFile(projectKey),
			canChooseTarget: () => this.plugin.canChooseTarget,
			defaultTarget: () => this.plugin.defaultTarget,
			hostNameForTarget: (target) => this.plugin.hostNameForTarget(target),
			setDefaultTarget: (target) => void this.plugin.setDefaultTarget(target),
			selectScope: (scope) => this.plugin.setProjectScope(scope),
			openProjectsNavigator: () => this.toggleProjects(),
			selectTab: (tab) => this.activate(tab),
			closeTab: (tab) => void this.closeTab(tab),
			archiveTab: (tab) => void this.archiveTab(tab),
			reloadTab: (tab) => void (tab === this.active ? this.reload() : tab.reload()),
			moveTabProject: (tab) => void tab.pickProject(),
			newTab: (backend, project, target) => this.newTab(backend, project, target),
			openSession: (session, target) => void this.openSessionSummary(session, target),
			renameSession: (session) => void this.renameSession(session),
			setSessionProject: (session) => void this.setSessionProject(session),
			duplicateSession: (session) => void this.duplicateSession(session),
			archiveSession: (session) => void this.archiveSession(session),
		});
		this.conversationsNav.onClose = onNavClosed;

		this.tabsEl = root.createDiv({ cls: "pi-tabs" });
	}

	private renderTitle(): void {
		const catalog = this.plugin.projectCatalog;
		const scope = this.plugin.projectScope;
		const isAll = scope === null;
		const isNone = isNoProjectScope(scope);
		const projLabel = isAll ? "All projects" : isNone ? "No project" : projectDisplayName(scope, catalog);
		const projIcon = isAll ? "layers" : isNone ? "inbox" : "folder-open";
		const projSig = `${isAll ? "all" : isNone ? "none" : "scoped"}|${projLabel}`;
		if (projSig !== this.lastProjectSig) {
			this.lastProjectSig = projSig;
			this.projectLabelEl.setText(projLabel);
			this.projectTriggerEl.toggleClass("is-all", isAll);
			this.projectTriggerEl.toggleClass("is-none", isNone);
			this.projectTriggerEl.toggleClass("is-scoped", !isAll && !isNone);
		}
		if (projIcon !== this.lastProjectIcon) {
			this.lastProjectIcon = projIcon;
			this.projectIconEl.empty();
			setIcon(this.projectIconEl, projIcon);
		}

		const backend = this.active?.backend ?? this.plugin.settings.backend;
		if (backend !== this.lastBackend) {
			this.lastBackend = backend;
			const label = backendLabel(backend);
			this.backendEl.setText(label);
			this.backendEl.dataset.backend = backend;
			this.reloadBtn.setAttr("aria-label", `Reload ${label} (/reload)`);
		}

		const tabTarget: ExecutionTarget = this.active?.target ?? this.plugin.defaultTarget;
		const showHost = this.plugin.canChooseTarget || (this.plugin.hasLocalFs && tabTarget === "remote");
		const hostLabel = this.plugin.hostNameForTarget(tabTarget);
		const hostSig = showHost ? `${tabTarget}|${hostLabel}` : "";
		if (hostSig !== this.lastHostSig) {
			this.lastHostSig = hostSig;
			this.hostEl.toggle(showHost);
			if (showHost) {
				this.hostEl.setText(hostLabel);
				this.hostEl.dataset.target = tabTarget;
				this.hostEl.setAttr("aria-label", `Running on ${hostLabel} (${tabTarget})`);
			}
		}

		const titleText = this.active?.title ?? "New session";
		if (titleText !== this.lastTitleText) {
			this.lastTitleText = titleText;
			this.nameEl.setText(titleText);
		}

		const outOfScopeTabs = this.tabs.filter((t) => t !== this.active && !matchesProjectScope(t.project, scope, catalog));
		const projAttention = summarize(outOfScopeTabs);
		const projAttentionSig = projAttention ? `${projAttention.status}|${projAttention.count}|${projAttention.label}` : "";
		if (projAttentionSig !== this.lastProjAttentionSig) {
			this.lastProjAttentionSig = projAttentionSig;
			this.projectAttentionEl.toggle(projAttention !== null);
			if (projAttention) {
				renderStatus(this.projectAttentionEl, projAttention.status);
				this.projectTriggerEl.setAttr("aria-label", `Switch project (${projAttention.label} in other projects)`);
			} else {
				this.projectTriggerEl.setAttr("aria-label", "Switch project");
			}
		}

		const inScopeOtherTabs = this.tabs.filter((t) => t !== this.active && matchesProjectScope(t.project, scope, catalog));
		const convAttention = summarize(inScopeOtherTabs);
		const convAttentionSig = convAttention ? `${convAttention.status}|${convAttention.count}|${convAttention.label}` : "";
		if (convAttentionSig !== this.lastConvAttentionSig) {
			this.lastConvAttentionSig = convAttentionSig;
			this.convAttentionEl.toggle(convAttention !== null);
			if (convAttention) {
				renderStatus(this.convAttentionEl, convAttention.status);
				this.convTriggerEl.setAttr("aria-label", `Switch conversation (${convAttention.label})`);
			} else {
				this.convTriggerEl.setAttr("aria-label", "Switch conversation");
			}
		}
	}

	refreshProjectUi(): void {
		if (!this.projectTriggerEl) return;
		this.renderTitle();
		this.projectsNav.update();
		this.conversationsNav.update();
	}

	invalidateProjectMemory(projectKey?: string): void {
		this.conversationsNav?.invalidateMemory(projectKey);
	}

	onProjectScopeChanged(): void {
		if (!this.projectTriggerEl) return;
		const scope = this.plugin.projectScope;
		const realProj = this.plugin.activeProject;
		const catalog = this.plugin.projectCatalog;
		if (this.ready && scope !== null && (!this.active || !matchesProjectScope(this.active.project, scope, catalog))) {
			const matching = this.tabs.find((tab) => matchesProjectScope(tab.project, scope, catalog));
			if (matching) {
				this.activate(matching);
			} else {
				this.newTab(this.active?.backend, realProj);
			}
		} else if (this.ready && !this.active) {
			const fallback = this.tabs[0] ?? this.addTab({ sessionFile: null, project: realProj }, false);
			this.activate(fallback);
		}
		this.refreshProjectUi();
		if (this.conversationsNav.isOpen) void this.conversationsNav.refresh();
	}

	async unloadTabsForProject(project: string): Promise<boolean> {
		const catalog = this.plugin.projectCatalog;
		const matching = this.tabs.filter((tab) => sameProject(tab.project, project, catalog));
		if (!matching.length) return true;
		const busy = matching.filter((tab) => tab.isBusy);
		if (busy.length) {
			const ok = await confirmAction(
				this.app,
				`Unload "${projectDisplayName(project, catalog)}"?`,
				`${busy.length === 1 ? `An agent is still working in "${busy[0].title}".` : `${busy.length} conversations are still working in this project.`} Unloading will stop ${busy.length === 1 ? "it" : "them"}.`,
				"Stop and unload",
			);
			if (!ok) return false;
		}
		let hidActive = false;
		for (const tab of matching) {
			if (tab.heldSessionFile === null && tab.isEmpty) {
				const idx = this.tabs.indexOf(tab);
				if (idx !== -1) this.tabs.splice(idx, 1);
				if (tab === this.active) {
					this.active = null;
					hidActive = true;
				}
				await tab.dispose();
			} else {
				if (tab === this.active) {
					tab.hide();
					this.active = null;
					hidActive = true;
				}
				await tab.unload();
			}
		}
		if (hidActive) {
			const next =
				this.tabs.find((t) => !sameProject(t.project, project, catalog)) ??
				this.tabs[0] ??
				this.addTab({ sessionFile: null, project: null }, false);
			if (next) this.activate(next);
		}
		this.app.workspace.requestSaveLayout();
		this.renderTitle();
		this.projectsNav.update();
		this.conversationsNav.update();
		return true;
	}

	// ---------------------------------------------------------------- tabs

	private init(): void {
		if (this.ready) return;
		this.ready = true;
		const { resumeLastSession, lastSessionFile } = this.plugin.settings;
		const own = !resumeLastSession ? [] : this.saved ? this.saved.tabs : lastSessionFile ? [{ sessionFile: lastSessionFile, title: "" }] : [];
		const wanted = [...own, ...this.adopted.splice(0), ...this.plugin.takePendingTabs()];
		for (const tab of wanted) {
			if (this.plugin.canRestoreTab(tab.sessionFile, undefined, tab.target)) this.addTab(tab, false);
		}
		const lastActive = this.saved?.tabs[this.saved.active]?.sessionFile;
		const scope = this.plugin.projectScope;
		const catalog = this.plugin.projectCatalog;
		const scoped = scope !== null ? this.tabs.filter((tab) => matchesProjectScope(tab.project, scope, catalog)) : this.tabs;
		const initial =
			scoped.find((tab) => tab.heldSessionFile === lastActive) ??
			scoped[0] ??
			this.addTab({ sessionFile: null, project: this.plugin.activeProject }, false);
		this.activate(initial);
	}

	refreshSessions(): void {
		void this.conversationsNav?.refresh();
		this.projectsNav?.update();
	}

	current(): ChatSession {
		this.init();
		return this.active as ChatSession;
	}

	private addTab(
		initial: {
			sessionFile: string | null;
			title?: string;
			backend?: AgentBackend;
			project?: string | null;
			target?: ExecutionTarget;
			modeState?: TabModeState;
		},
		activate = true,
	): ChatSession {
		const tab = new ChatSession(this.tabsEl, this.sessionHost, initial);
		this.tabs.push(tab);
		if (activate) this.activate(tab);
		else this.onTabChanged(tab);
		return tab;
	}

	private activate(tab: ChatSession): void {
		this.closeNavigators(false);
		this.contentEl.removeClass("is-showing-sessions");
		this.projectTriggerEl?.removeClass("is-active");
		this.convTriggerEl?.removeClass("is-active");
		if (tab !== this.active) {
			this.active?.hide();
			this.active = tab;
			tab.show();
			this.app.workspace.requestSaveLayout();
			this.plugin.scheduleIdleReap();
		} else {
			tab.show();
		}
		this.onTabChanged(tab);
		tab.focusComposer();
	}

	private onTabChanged(_tab: ChatSession): void {
		if (!this.projectTriggerEl) return;
		if (this.tabChangedRaf !== null) return;
		this.tabChangedRaf = window.requestAnimationFrame(() => {
			this.tabChangedRaf = null;
			this.flushTabChanged();
		});
	}

	private flushTabChanged(): void {
		if (!this.projectTriggerEl) return;
		this.renderTitle();
		this.projectsNav.update();
		this.conversationsNav.update();
		this.plugin.statusBar.refresh();
		const headerText = this.getDisplayText();
		if (headerText !== this.lastHeaderText) {
			this.lastHeaderText = headerText;
			(this.leaf as WorkspaceLeaf & { updateHeader?: () => void }).updateHeader?.();
		}
	}

	activeTab(): ChatSession | null {
		return this.active;
	}

	allTabs(): ChatSession[] {
		return [...this.tabs];
	}

	tabFor(sessionFile: string, except?: ChatSession): ChatSession | null {
		const targetRef = normalizeSessionRef(sessionFile);
		return (
			this.tabs.find((tab) => {
				if (tab === except || !tab.heldSessionFile) return false;
				return tab.heldSessionFile === sessionFile || (Boolean(targetRef) && normalizeSessionRef(tab.heldSessionFile) === targetRef);
			}) ?? null
		);
	}

	heldSessionFiles(except?: ChatSession | null): string[] {
		return this.tabs.filter((tab) => tab !== except).flatMap((tab) => tab.heldSessionFile ?? []);
	}

	async revealTab(tab: ChatSession): Promise<void> {
		await this.app.workspace.revealLeaf(this.leaf);
		this.activate(tab);
	}

	newTab(backend?: AgentBackend, project?: string | null, target?: ExecutionTarget): void {
		this.init();
		const targetBackend = backend ?? this.plugin.settings.backend;
		const targetHost = this.plugin.hasLocalFs ? (target ?? this.plugin.defaultTarget) : "remote";
		const targetProject = project !== undefined ? project : this.plugin.activeProject;
		const catalog = this.plugin.projectCatalog;
		const reusable = (tab: ChatSession | null): tab is ChatSession =>
			Boolean(
				tab &&
					tab.isEmpty &&
					tab.backend === targetBackend &&
					tab.target === targetHost &&
					(targetProject ? !tab.project || sameProject(tab.project, targetProject, catalog) : !tab.project),
			);
		const empty = (reusable(this.active) ? this.active : null) ?? this.tabs.find((tab) => reusable(tab));
		if (empty) {
			if (targetProject !== undefined) void empty.setProject(targetProject);
			this.activate(empty);
			return;
		}
		this.activate(this.addTab({ sessionFile: null, backend: targetBackend, project: targetProject, target: targetHost }, false));
	}

	async closeTab(tab: ChatSession, opts?: { skipMemoryFlush?: boolean }): Promise<void> {
		if (!this.tabs.includes(tab)) return;
		if (!opts?.skipMemoryFlush && tab.isBusy && !(await confirmAction(this.app, "Close this tab?", `${tab.backendLabel} is still working in "${tab.title}". Closing the tab stops it.`, "Stop and close"))) return;
		const index = this.tabs.indexOf(tab);
		if (index === -1) return;
		// Kick off background memory & auto-title sync before tearing down the tab (non-blocking).
		if (!opts?.skipMemoryFlush) tab.flushMemoryOnClose();
		this.tabs.splice(index, 1);
		if (tab === this.active) {
			this.active = null;
			const scope = this.plugin.projectScope;
			const realProj = this.plugin.activeProject;
			const catalog = this.plugin.projectCatalog;
			const nextInScope =
				scope !== null
					? this.tabs.find((t) => matchesProjectScope(t.project, scope, catalog)) ??
						this.addTab({ sessionFile: null, project: realProj }, false)
					: this.tabs[Math.min(index, this.tabs.length - 1)] ?? this.addTab({ sessionFile: null }, false);
			this.activate(nextInScope);
		}
		this.onTabChanged(tab);
		this.app.workspace.requestSaveLayout();
		await tab.dispose();
	}

	// ---------------------------------------------------------------- sessions

	async newSession(): Promise<void> {
		this.init();
		this.closeNavigators();
		this.newTab();
	}

	async openSessionSummary(session: SessionSummary, preferredTarget?: ExecutionTarget): Promise<void> {
		const resolved = this.plugin.resolveTargetForSession(session, preferredTarget);
		await this.openSession(resolved.path, resolved.target);
	}

	async openSession(path: string, target?: ExecutionTarget): Promise<void> {
		this.init();
		const holder = this.plugin.holderOf(path);
		if (holder) return holder.view.revealTab(holder.tab);
		const resolved = target
			? { path, target: this.plugin.hasLocalFs ? target : ("remote" as ExecutionTarget) }
			: this.plugin.resolveTargetForSession(path);
		if (!(await this.plugin.sessionExists(resolved.path, resolved.target))) {
			new Notice("That session file no longer exists.");
			return void this.conversationsNav.refresh();
		}
		const holderAfterCheck = this.plugin.holderOf(resolved.path);
		if (holderAfterCheck) return holderAfterCheck.view.revealTab(holderAfterCheck.tab);
		const targetBackend: AgentBackend = resolved.path.startsWith("acp:") ? "acp" : "pi";
		const sessionProj = this.plugin.projectOfSession(resolved.path);
		const scope = this.plugin.projectScope;
		const catalog = this.plugin.projectCatalog;
		if (scope !== null && !matchesProjectScope(sessionProj, scope, catalog)) {
			await this.plugin.setActiveProject(sessionProj ?? NO_PROJECT_SCOPE);
		}
		const empty =
			(this.active?.isEmpty && this.active.backend === targetBackend && this.active.target === resolved.target ? this.active : null) ??
			this.tabs.find((tab) => tab.isEmpty && tab.backend === targetBackend && tab.target === resolved.target);
		if (!empty) {
			return void this.addTab({
				sessionFile: resolved.path,
				backend: targetBackend,
				project: sessionProj,
				target: resolved.target,
			});
		}
		this.activate(empty);
		await empty.load(resolved.path);
	}

	private closeNavigators(restoreActive = true): void {
		this.projectsNav?.close(false);
		this.conversationsNav?.close(false);
		if (!restoreActive) return;
		this.contentEl.removeClass("is-showing-sessions");
		this.projectTriggerEl?.removeClass("is-active");
		this.convTriggerEl?.removeClass("is-active");
		this.active?.show();
		this.focusComposer();
	}

	toggleProjects(): void {
		this.init();
		if (this.projectsNav.isOpen) {
			this.projectsNav.close();
			return;
		}
		this.conversationsNav.close(false);
		this.convTriggerEl.removeClass("is-active");
		this.active?.hide();
		this.contentEl.addClass("is-showing-sessions");
		this.projectTriggerEl.addClass("is-active");
		this.projectsNav.open();
	}

	toggleConversations(): void {
		this.init();
		if (this.conversationsNav.isOpen) {
			this.conversationsNav.close();
			return;
		}
		this.projectsNav.close(false);
		this.projectTriggerEl.removeClass("is-active");
		this.active?.hide();
		this.contentEl.addClass("is-showing-sessions");
		this.convTriggerEl.addClass("is-active");
		this.conversationsNav.open();
	}

	toggleNavigator(): void {
		this.toggleConversations();
	}

	toggleSessions(): void {
		this.toggleConversations();
	}

	showTabs(): void {
		this.toggleConversations();
	}

	showProjects(): void {
		this.toggleProjects();
	}

	private async renameSession(session: SessionSummary): Promise<void> {
		await (await this.opened(session))?.renameCurrent();
	}

	private async setSessionProject(session: SessionSummary): Promise<void> {
		const current = this.plugin.projectOfSession(session.path);
		const picked = await this.plugin.pickProjectForSession(current, `Assign project for "${session.title}"…`);
		if (picked.cancelled) return;
		await this.plugin.setSessionProject(session.path, picked.project);
		new Notice(picked.project ? `Assigned to ${projectDisplayName(picked.project)}.` : "Cleared project assignment.");
	}

	async setCurrentTabProject(): Promise<void> {
		this.init();
		await this.current().pickProject();
	}

	private async duplicateSession(session: SessionSummary): Promise<void> {
		await (await this.opened(session))?.duplicate();
	}

	private async opened(session: SessionSummary): Promise<ChatSession | null> {
		const resolved = this.plugin.resolveTargetForSession(session);
		await this.openSession(resolved.path, resolved.target);
		const tab = this.plugin.holderOf(resolved.path)?.tab ?? null;
		await tab?.whenReady();
		return tab;
	}

	async archiveTab(tab: ChatSession): Promise<void> {
		if (!this.tabs.includes(tab)) return;
		if (tab.isBusy) {
			const ok = await confirmAction(
				this.app,
				"Archive active conversation?",
				`${tab.backendLabel} is still working in "${tab.title}". Archiving will stop it and feed it into the project.`,
				"Stop and archive",
			);
			if (!ok) return;
		}
		const sessionFile = tab.heldSessionFile;
		const project = tab.project;
		const backend = tab.backend;
		const title = tab.title;
		const target = tab.target;
		const titleLocked = tab.isTitleLocked;
		const turns = sessionFile ? await tab.captureTurnExcerpts() : [];

		await this.closeTab(tab, { skipMemoryFlush: true });
		if (sessionFile) {
			await this.plugin.archiveSession({
				sessionFile,
				projectKey: project,
				backend,
				title,
				turns,
				titleLocked,
				target,
			});
			const projLabel = project ? projectDisplayName(project, this.plugin.projectCatalog) : "";
			new Notice(projLabel ? `Archived "${title}" — feeding into ${projLabel}.` : `Archived "${title}".`);
		}
		void this.conversationsNav.refresh();
		this.projectsNav.update();
	}

	private async archiveSession(session: SessionSummary): Promise<void> {
		const holder = this.plugin.holderOf(session.path);
		if (holder) {
			await holder.view.archiveTab(holder.tab);
			return;
		}
		const resolved = this.plugin.resolveTargetForSession(session);
		const projectKey = this.plugin.projectOfSession(session.path);
		const backend: AgentBackend = resolved.path.startsWith("acp:") ? "acp" : "pi";
		await this.plugin.archiveSession({
			sessionFile: resolved.path,
			projectKey,
			backend,
			title: session.title,
			target: resolved.target,
		});
		const projLabel = projectKey ? projectDisplayName(projectKey, this.plugin.projectCatalog) : "";
		new Notice(projLabel ? `Archived "${session.title}" — feeding into ${projLabel}.` : `Archived "${session.title}".`);
		void this.conversationsNav.refresh();
		this.projectsNav.update();
	}

	archiveCurrentTab(): Promise<void> {
		return this.archiveTab(this.current());
	}

	// ---------------------------------------------------------------- commands

	focusComposer(): void {
		this.active?.focusComposer();
	}

	insertText(text: string): void {
		this.closeNavigators();
		this.current().insertText(text);
	}

	closeCurrentTab(): Promise<void> {
		return this.closeTab(this.current());
	}

	renameCurrent(): Promise<void> {
		return this.current().renameCurrent();
	}

	async forkCurrentTab(): Promise<void> {
		const tab = this.current();
		const forked = await tab.createForkFile();
		if (forked) await this.openSession(forked, tab.target);
	}

	async openFreshTabWithPrompt(
		prompt: string,
		opts?: { backend?: AgentBackend; autoSend?: boolean; briefFile?: TFile; project?: string | null; title?: string },
	): Promise<void> {
		this.init();
		this.closeNavigators();
		const targetBackend = opts?.backend ?? this.active?.backend ?? this.plugin.settings.backend;
		this.newTab(targetBackend, opts?.project);
		const tab = this.current();
		if (opts?.title) tab.setInitialSessionTitle(opts.title);
		tab.insertText(prompt);
		if (opts?.autoSend) await tab.sendDraft();
	}

	handoffCurrentTab(): Promise<void> {
		return this.current().handoffToFreshTab();
	}

	blindEvaluateCurrentTab(): Promise<void> {
		const tab = this.current();
		return tab.blindEvaluateInFreshTab(tab.backend === "pi" ? "acp" : "pi");
	}

	retroCurrentTab(): Promise<void> {
		return this.current().runRetro();
	}

	configureAdvisor(): Promise<void> {
		return this.current().configureAdvisor();
	}

	get isBusy(): boolean {
		return this.tabs.some((tab) => !tab.replaceable);
	}

	async reloadIdleTabs(): Promise<void> {
		await Promise.all(this.tabs.filter((tab) => tab.isRunning && tab.replaceable).map((tab) => tab.reload()));
	}

	async reload(): Promise<void> {
		const tab = this.current();
		this.closeNavigators();
		this.reloadBtn.addClass("is-reloading");
		try {
			await tab.reload();
		} finally {
			this.reloadBtn.removeClass("is-reloading");
		}
	}
}
