import { ItemView, Menu, Notice, TFile, setIcon, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type PiAgentPlugin from "../main";
import { normalizeSessionRef, updateBriefStatus, type BriefStatus, type ConversationBrief } from "../conversationBriefs";
import { projectDisplayName, projectForNote, resolveProjectFile, sameProject, type ProjectOption } from "../projectScope";
import { backendLabel, type AgentBackend } from "../rpc/AgentClient";
import type { SessionSummary } from "../sessions";
import type { ExecutionTarget } from "../syncedState";
import { ChatSession, type SessionHost } from "./ChatSession";
import { confirmAction } from "./modals";
import { ProjectSwitcher } from "./ProjectSwitcher";
import type { TabModeState } from "../modes";
import { savedTabsFrom, type SavedTab } from "./savedTabs";
import { SessionsDrawer, type DrawerMode } from "./SessionsDrawer";
import { TabSwitcher, renderStatus, summarize } from "./TabSwitcher";

export const VIEW_TYPE_PI = "pi-workbench-chat";

// The chat panel: a toolbar, the session history, and one or more tabs, each a conversation
// with its own pi. One tab is on screen; the others keep working behind the title's dropdown.
export class ChatView extends ItemView {
	private tabs: ChatSession[] = [];
	private active: ChatSession | null = null;
	private saved: { tabs: SavedTab[]; active: number } | null = null;
	private ready = false;
	private adopted: SavedTab[] = [];
	private sessionHost: SessionHost;

	private tabsEl!: HTMLElement;
	private projectEl!: HTMLElement;
	private projectSepEl!: HTMLElement;
	private titleEl!: HTMLElement;
	private backendEl!: HTMLElement;
	private hostEl!: HTMLElement;
	private nameEl!: HTMLElement;
	private othersEl!: HTMLElement;
	private othersCountEl!: HTMLElement;
	private sessionsBtn!: HTMLElement;
	private reloadBtn!: HTMLElement;
	private drawer!: SessionsDrawer;
	private projectSwitcher!: ProjectSwitcher;
	private switcher!: TabSwitcher;
	private tabChangedRaf: number | null = null;
	private lastHeaderText = "";
	private lastProjectBtnSig = "";
	private lastBackend = "";
	private lastHostSig = "";
	private lastTitleText = "";
	private lastOthersSig = "";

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
			isShowing: (tab) => tab === this.active && this.contentEl.isShown() && !this.drawer.isOpen,
			changed: (tab) => this.onTabChanged(tab),
			reveal: (tab) => void this.revealTab(tab),
			sessionsChanged: () => {
				this.app.workspace.requestSaveLayout();
				void this.drawer.refresh();
			},
			closeDrawer: () => this.drawer.close(),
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

	// The open tabs live in the view state, so Obsidian's workspace layout brings them back.
	// A session that was never written to has no file yet and nothing to come back to.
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

	// Takes on tabs from somewhere else (a panel left over from before the plugin was renamed).
	// A session that is already open in some tab is not opened twice.
	// Before the panel has opened its own tabs they wait here, where the state Obsidian is about to apply can't overwrite them.
	adoptTabs(tabs: SavedTab[]): void {
		if (!this.ready) return void this.adopted.push(...tabs);
		for (const tab of tabs) if (this.plugin.canRestoreTab(tab.sessionFile, undefined, tab.target)) this.addTab(tab, false);
		this.app.workspace.requestSaveLayout();
	}

	async onOpen(): Promise<void> {
		this.buildDom();
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", () => {
				this.active?.renderNoteChip();
				if (this.drawer.isOpen) void this.drawer.refresh();
			}),
		);
		this.registerEvent(
			this.app.workspace.on("file-open", () => {
				this.active?.renderNoteChip();
				if (this.drawer.isOpen) void this.drawer.refresh();
			}),
		);
		this.watchStatusBar();
		// Obsidian applies the saved view state right after onOpen resolves; open the tabs once it has.
		window.setTimeout(() => this.init());
	}

	async onClose(): Promise<void> {
		if (this.tabChangedRaf !== null) {
			window.cancelAnimationFrame(this.tabChangedRaf);
			this.tabChangedRaf = null;
		}
		this.projectSwitcher.close();
		this.switcher.close();
		await Promise.all(this.tabs.map((tab) => tab.dispose()));
	}

	// Obsidian's status bar floats over the bottom-right corner of the window, which is where
	// this panel's composer buttons are when it sits in the right sidebar. How far the bar reaches
	// into the panel is measured and handed to the stylesheet, which keeps the bottom edge clear.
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
		// The bar grows and shrinks with what plugins put in it; the panel moves with the layout.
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
		menu.addSeparator();
		menu.addItem((i) => i.setTitle("New project…").setIcon("folder-plus").onClick(() => void this.plugin.createProjectInteractive()));
		menu.addItem((i) => i.setTitle("Organize projects…").setIcon("sparkles").onClick(() => void this.plugin.organizeProjectsInteractive(tab.backend)));
		menu.addItem((i) =>
			i
				.setTitle(tab.project ? `Move tab to project (${projectDisplayName(tab.project, this.plugin.projectCatalog)})…` : "Assign tab to project…")
				.setIcon("tag")
				.onClick(() => void tab.pickProject()),
		);
		menu.addSeparator();
		menu.addItem((i) => i.setTitle("Rename session…").setIcon("pencil").onClick(() => void tab.renameCurrent()));
		menu.addItem((i) => i.setTitle("Save conversation brief…").setIcon("bookmark-plus").onClick(() => void tab.saveBrief()));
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

		// Obsidian hides a view's own header (and its addAction buttons) while the view is
		// docked in a sidebar, so the controls live inside the panel, styled like the file explorer's.
		const toolbar = root.createDiv({ cls: "pi-toolbar" });
		this.projectEl = toolbar.createEl("button", {
			cls: "pi-toolbar-project clickable-icon",
			attr: { type: "button", "aria-label": "Select project" },
		});
		this.projectEl.addEventListener("click", () => {
			this.switcher.close();
			this.projectSwitcher.toggle();
		});
		this.projectEl.addEventListener("keydown", (evt) => {
			if (evt.key !== "Enter" && evt.key !== " " && evt.key !== "ArrowDown") return;
			evt.preventDefault();
			this.switcher.close();
			this.projectSwitcher.open();
		});
		this.projectSepEl = toolbar.createSpan({ cls: "pi-toolbar-sep", text: "→" });
		this.titleEl = toolbar.createDiv({ cls: "pi-toolbar-title", attr: { "aria-label": "Conversations", role: "button", tabindex: "0" } });
		this.backendEl = this.titleEl.createSpan({ cls: "pi-backend-badge" });
		this.hostEl = this.titleEl.createSpan({ cls: "pi-host-badge" });
		this.hostEl.hide();
		this.nameEl = this.titleEl.createSpan({ cls: "pi-toolbar-name" });
		setIcon(this.titleEl.createSpan({ cls: "pi-icon" }), "chevron-down");
		this.othersEl = this.titleEl.createSpan({ cls: "pi-toolbar-others" });
		renderStatus(this.othersEl.createSpan({ cls: "pi-tab-status" }), "idle");
		this.othersCountEl = this.othersEl.createSpan();
		this.titleEl.addEventListener("click", () => {
			this.projectSwitcher.close();
			this.switcher.toggle();
		});
		this.titleEl.addEventListener("keydown", (evt) => {
			if (evt.key !== "Enter" && evt.key !== " " && evt.key !== "ArrowDown") return;
			evt.preventDefault();
			this.projectSwitcher.close();
			this.switcher.open();
		});

		const buttons = toolbar.createDiv({ cls: "pi-toolbar-buttons" });
		const button = (icon: string, label: string, run: (evt: MouseEvent) => void) => {
			const el = buttons.createDiv({ cls: "clickable-icon pi-toolbar-button", attr: { "aria-label": label } });
			setIcon(el, icon);
			el.addEventListener("click", run);
			return el;
		};
		button("plus", "New session", () => void this.newSession());
		this.sessionsBtn = button("history", "Sessions & briefs", () => this.toggleSessions());
		this.reloadBtn = button("refresh-cw", "Reload agent (/reload)", () => void this.reload());
		button("more-vertical", "More", (evt) => {
			const menu = new Menu();
			this.addMenuItems(menu);
			menu.showAtMouseEvent(evt);
		});

		this.projectSwitcher = new ProjectSwitcher(toolbar, this.projectEl, {
			projects: () => this.plugin.listProjects(),
			catalog: () => this.plugin.projectCatalog,
			activeProject: () => this.plugin.activeProject,
			tabs: () => this.tabs,
			selectProject: (project) => this.plugin.setActiveProject(project),
			unloadProject: (project) => this.plugin.unloadProject(project),
			openProjectNote: (option: ProjectOption) => {
				const file = resolveProjectFile(this.app, option.key);
				if (file) void this.app.workspace.getLeaf("tab").openFile(file);
			},
			createProject: (initialName) => void this.plugin.createProjectInteractive(initialName),
			organizeProjects: () => void this.plugin.organizeProjectsInteractive(this.active?.backend),
		});

		this.switcher = new TabSwitcher(toolbar, this.titleEl, {
			tabs: () => this.tabs,
			active: () => this.active,
			activeProject: () => this.plugin.activeProject,
			projectCatalog: () => this.plugin.projectCatalog,
			canChooseTarget: () => this.plugin.canChooseTarget,
			defaultTarget: () => this.plugin.defaultTarget,
			hostNameForTarget: (target) => this.plugin.hostNameForTarget(target),
			setDefaultTarget: (target) => void this.plugin.setDefaultTarget(target),
			select: (tab) => this.activate(tab),
			close: (tab) => void this.closeTab(tab),
			reload: (tab) => void (tab === this.active ? this.reload() : tab.reload()),
			newTab: (backend, target) => this.newTab(backend, undefined, target),
		});

		this.drawer = new SessionsDrawer(root, {
			sessionDirs: () => this.plugin.sessionDirectories(),
			loadSessions: () => this.plugin.loadSessionList(),
			loadBriefs: () => this.plugin.listBriefs(),
			conversationsFolder: () => this.plugin.conversationsFolder,
			activeProject: () => this.plugin.activeProject,
			projectCatalog: () => this.plugin.projectCatalog,
			activeNoteProject: () => projectForNote(this.app, this.app.workspace.getActiveFile(), undefined, this.plugin.projectCatalog),
			projectOfSession: (path) => this.plugin.projectOfSession(path),
			setActiveProject: (project) => void this.plugin.setActiveProject(project),
			pickWorkspaceProject: () => void this.plugin.pickWorkspaceProject(),
			setSessionProject: (session) => void this.setSessionProject(session),
			currentSessionFile: () => this.active?.heldSessionFile ?? null,
			sessionsOpenElsewhere: () => new Set(this.plugin.heldSessionFiles(this.active)),
			canChooseTarget: () => this.plugin.canChooseTarget,
			hostNameForTarget: (target) => this.plugin.hostNameForTarget(target),
			openSession: (session, target) => void this.openSessionSummary(session, target),
			renameSession: (session) => void this.renameSession(session),
			duplicateSession: (session) => void this.duplicateSession(session),
			deleteSession: (session) => void this.deleteSession(session),
			saveBriefForSession: (session) => void this.saveBriefForSession(session),
			saveBriefCurrent: () => void this.saveBriefCurrentTab(),
			openBriefNote: (brief) => void this.openBriefNote(brief),
			continueBrief: (brief, backend) => void this.plugin.continueFromBrief(brief.file, backend),
			resumeBriefSession: (brief) => void this.resumeBriefSession(brief),
			setBriefStatus: (brief, status) => void this.setBriefStatus(brief, status),
			newSession: () => void this.newSession(),
		});
		this.drawer.onClose = () => {
			root.removeClass("is-showing-sessions");
			this.sessionsBtn.removeClass("is-active");
			this.active?.show();
			this.focusComposer();
		};

		this.tabsEl = root.createDiv({ cls: "pi-tabs" });
	}

	private renderTitle(): void {
		const workspaceProj = this.plugin.activeProject;
		const catalog = this.plugin.projectCatalog;

		const otherProjectTabs = workspaceProj
			? this.tabs.filter((tab) => !sameProject(tab.project, workspaceProj, catalog))
			: [];
		const otherProjAttention = summarize(otherProjectTabs);
		const projLabel = workspaceProj ? projectDisplayName(workspaceProj, catalog) : "";
		const projSig = `${workspaceProj ?? ""}|${projLabel}|${otherProjAttention?.status ?? ""}|${otherProjAttention?.label ?? ""}`;

		if (projSig !== this.lastProjectBtnSig) {
			this.lastProjectBtnSig = projSig;
			this.projectEl.empty();
			this.projectEl.toggleClass("is-scoped", Boolean(workspaceProj));
			this.projectEl.toggleClass("is-all", !workspaceProj);

			if (workspaceProj) {
				setIcon(this.projectEl.createSpan({ cls: "pi-icon" }), "folder-open");
				this.projectEl.createSpan({ cls: "pi-toolbar-project-name", text: projLabel });
				setIcon(this.projectEl.createSpan({ cls: "pi-icon pi-toolbar-chevron" }), "chevron-down");
				if (otherProjAttention) {
					const mark = this.projectEl.createSpan({ cls: "pi-tab-status pi-toolbar-project-status" });
					renderStatus(mark, otherProjAttention.status);
				}
				this.projectEl.setAttr(
					"aria-label",
					`Project: ${projLabel}${otherProjAttention ? ` (${otherProjAttention.label})` : ""}. Click to switch, load/unload, create, or organize projects.`,
				);
			} else {
				setIcon(this.projectEl.createSpan({ cls: "pi-icon" }), "layers");
				this.projectEl.createSpan({ cls: "pi-toolbar-project-name", text: "All projects" });
				setIcon(this.projectEl.createSpan({ cls: "pi-icon pi-toolbar-chevron" }), "chevron-down");
				this.projectEl.setAttr("aria-label", "All projects. Click to select, load, create, or organize projects.");
			}
			this.projectSepEl.show();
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

		const scopedOtherTabs = this.tabs.filter(
			(tab) => tab !== this.active && (!workspaceProj || sameProject(tab.project, workspaceProj, catalog)),
		);
		const others = summarize(scopedOtherTabs);
		const othersSig = others ? `${others.status}|${others.count}|${others.label}` : "";
		if (othersSig !== this.lastOthersSig) {
			this.lastOthersSig = othersSig;
			this.othersEl.toggle(others !== null);
			if (others) {
				renderStatus(this.othersEl.firstElementChild as HTMLElement, others.status);
				this.othersCountEl.setText(others.count > 1 ? String(others.count) : "");
				this.othersEl.setAttr("aria-label", others.label);
			}
		}
	}

	refreshProjectUi(): void {
		if (!this.titleEl) return;
		this.renderTitle();
		this.active?.renderNoteChip();
		this.switcher.update();
		this.projectSwitcher.update();
		if (this.drawer.isOpen) void this.drawer.refresh();
	}

	onProjectScopeChanged(): void {
		if (!this.titleEl) return;
		const scope = this.plugin.activeProject;
		const catalog = this.plugin.projectCatalog;
		if (this.ready && scope && (!this.active || !sameProject(this.active.project, scope, catalog))) {
			const matching = this.tabs.find((tab) => sameProject(tab.project, scope, catalog));
			if (matching) {
				this.activate(matching);
			} else {
				this.newTab(this.active?.backend, scope);
			}
		} else if (this.ready && !this.active) {
			const fallback = this.tabs[0] ?? this.addTab({ sessionFile: null, project: scope }, false);
			this.activate(fallback);
		}
		this.refreshProjectUi();
	}

	/** Unload every open tab belonging to `project` (disposing empty ones, sleeping saved ones). Returns false if user cancelled on a busy tab. */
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
		this.switcher.update();
		this.projectSwitcher.update();
		return true;
	}

	// ---------------------------------------------------------------- tabs

	// Opens the tabs the workspace layout remembers, or the last session, or a fresh one.
	// Only the tab on screen starts its pi; the rest start when they are first looked at.
	private init(): void {
		if (this.ready) return;
		this.ready = true;
		const { resumeLastSession, lastSessionFile } = this.plugin.settings;
		const own = !resumeLastSession ? [] : this.saved ? this.saved.tabs : lastSessionFile ? [{ sessionFile: lastSessionFile, title: "" }] : [];
		const wanted = [...own, ...this.adopted.splice(0), ...this.plugin.takePendingTabs()];
		// Each session file gets one pi, whichever panel asks first.
		for (const tab of wanted) {
			if (this.plugin.canRestoreTab(tab.sessionFile, undefined, tab.target)) this.addTab(tab, false);
		}
		const lastActive = this.saved?.tabs[this.saved.active]?.sessionFile;
		const scope = this.plugin.activeProject;
		const catalog = this.plugin.projectCatalog;
		const scoped = scope ? this.tabs.filter((tab) => sameProject(tab.project, scope, catalog)) : this.tabs;
		const initial =
			scoped.find((tab) => tab.heldSessionFile === lastActive) ??
			scoped[0] ??
			this.addTab({ sessionFile: null, project: scope }, false);
		this.activate(initial);
	}

	refreshSessions(): void {
		void this.drawer?.refresh();
	}

	// The tab on screen. Commands can arrive before the panel has opened its tabs.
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
		this.drawer.close();
		if (tab !== this.active) {
			this.active?.hide();
			this.active = tab;
			tab.show();
			this.app.workspace.requestSaveLayout();
			this.plugin.scheduleIdleReap();
		}
		this.onTabChanged(tab);
		tab.focusComposer();
	}

	private onTabChanged(_tab: ChatSession): void {
		if (!this.titleEl) return;
		if (this.tabChangedRaf !== null) return;
		this.tabChangedRaf = window.requestAnimationFrame(() => {
			this.tabChangedRaf = null;
			this.flushTabChanged();
		});
	}

	private flushTabChanged(): void {
		if (!this.titleEl) return;
		this.renderTitle();
		this.switcher.update();
		this.projectSwitcher.update();
		this.plugin.statusBar.refresh();
		// Refreshes the workspace tab's title only when the text actually changed.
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

	// A new tab beside the ones that are open. An empty one with the same backend, target, and compatible project is reused.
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

	// Closing stops that tab's pi. The conversation stays in the session history.
	async closeTab(tab: ChatSession): Promise<void> {
		if (!this.tabs.includes(tab)) return;
		if (tab.isBusy && !(await confirmAction(this.app, "Close this tab?", `${tab.backendLabel} is still working in "${tab.title}". Closing the tab stops it.`, "Stop and close"))) return;
		const index = this.tabs.indexOf(tab);
		if (index === -1) return;
		this.tabs.splice(index, 1);
		if (tab === this.active) {
			this.active = null;
			const scope = this.plugin.activeProject;
			const catalog = this.plugin.projectCatalog;
			const nextInScope = scope
				? this.tabs.find((t) => sameProject(t.project, scope, catalog)) ?? this.addTab({ sessionFile: null, project: scope }, false)
				: this.tabs[Math.min(index, this.tabs.length - 1)] ?? this.addTab({ sessionFile: null }, false);
			this.activate(nextInScope);
		}
		this.onTabChanged(tab);
		this.app.workspace.requestSaveLayout();
		await tab.dispose();
	}

	// ---------------------------------------------------------------- sessions

	// A fresh session, in a tab of its own. A conversation is never swapped out from under the
	// user: the only tab that gets reused is one with nothing in it.
	async newSession(): Promise<void> {
		this.init();
		this.drawer.close();
		this.newTab();
	}

	async openSessionSummary(session: SessionSummary, preferredTarget?: ExecutionTarget): Promise<void> {
		const resolved = this.plugin.resolveTargetForSession(session, preferredTarget);
		await this.openSession(resolved.path, resolved.target);
	}

	async openSession(path: string, target?: ExecutionTarget): Promise<void> {
		this.init();
		// Two pi processes appending to one session file would corrupt it; go to the tab that has it.
		const holder = this.plugin.holderOf(path);
		if (holder) return holder.view.revealTab(holder.tab);
		const resolved = target
			? { path, target: this.plugin.hasLocalFs ? target : ("remote" as ExecutionTarget) }
			: this.plugin.resolveTargetForSession(path);
		if (!(await this.plugin.sessionExists(resolved.path, resolved.target))) {
			new Notice("That session file no longer exists.");
			return void this.drawer.refresh();
		}
		const holderAfterCheck = this.plugin.holderOf(resolved.path);
		if (holderAfterCheck) return holderAfterCheck.view.revealTab(holderAfterCheck.tab);
		const targetBackend: AgentBackend = resolved.path.startsWith("acp:") ? "acp" : "pi";
		const sessionProj = this.plugin.projectOfSession(resolved.path);
		const scope = this.plugin.activeProject;
		const catalog = this.plugin.projectCatalog;
		if (scope && !sameProject(sessionProj, scope, catalog)) {
			// Ensure the opened conversation is visible in the active project's dropdown.
			await this.plugin.setActiveProject(sessionProj);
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

	toggleSessions(mode?: DrawerMode): void {
		this.init();
		if (this.drawer.isOpen && !mode) return this.drawer.close();
		this.projectSwitcher.close();
		this.switcher.close();
		this.active?.hide();
		this.contentEl.addClass("is-showing-sessions");
		this.sessionsBtn.addClass("is-active");
		this.drawer.open(mode);
	}

	openBriefsDrawer(): void {
		this.toggleSessions("briefs");
	}

	// pi can only name the session it has loaded, so renaming another one opens it first.
	// Writing the entry into the file by hand could collide with a pi that has it open.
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

	private async saveBriefForSession(session: SessionSummary): Promise<void> {
		const tab = await this.opened(session);
		if (tab) await tab.saveBrief();
	}

	private async openBriefNote(brief: ConversationBrief): Promise<void> {
		await this.app.workspace.getLeaf("tab").openFile(brief.file);
	}

	private async resumeBriefSession(brief: ConversationBrief): Promise<void> {
		const latest = brief.sessions[brief.sessions.length - 1];
		if (!latest) {
			new Notice("This brief doesn't have a linked raw session yet.");
			return;
		}
		const resolved = await this.plugin.resolveLinkedSession(latest).catch(() => null);
		if (!resolved) {
			new Notice("That raw session isn't on this machine—use Continue in Agy or Pi instead.");
			return;
		}
		const target = this.plugin.resolveTargetForSession(resolved);
		await this.openSession(target.path, target.target);
	}

	private async setBriefStatus(brief: ConversationBrief, status: BriefStatus): Promise<void> {
		await updateBriefStatus(this.app, brief.file, status);
		window.setTimeout(() => void this.drawer.refresh(), 100);
	}

	private async duplicateSession(session: SessionSummary): Promise<void> {
		await (await this.opened(session))?.duplicate();
	}

	// The tab that has this session, opened if need be, with its pi up.
	private async opened(session: SessionSummary): Promise<ChatSession | null> {
		const resolved = this.plugin.resolveTargetForSession(session);
		await this.openSession(resolved.path, resolved.target);
		const tab = this.plugin.holderOf(resolved.path)?.tab ?? null;
		await tab?.whenReady();
		return tab;
	}

	private async deleteSession(session: SessionSummary): Promise<void> {
		const ok = await confirmAction(this.app, "Move session to trash?", `"${session.title}" will be moved to the system trash.`, "Move to trash");
		if (!ok) return;
		try {
			// Let go of the file before removing it, or pi would recreate it on its next write.
			const holder = this.plugin.holderOf(session.path);
			if (holder) await holder.view.closeTab(holder.tab);
			if (this.plugin.holderOf(session.path)) return; // the user chose to keep a busy tab open
			const resolved = this.plugin.resolveTargetForSession(session);
			await this.plugin.trashSessionFile(resolved.path, resolved.target);
			if (this.plugin.settings.lastSessionFile === resolved.path) {
				this.plugin.settings.lastSessionFile = this.active?.heldSessionFile ?? "";
				await this.plugin.saveSettings();
			}
		} catch (err) {
			new Notice(`Couldn't move the session to the trash: ${(err as Error).message}`);
		}
		void this.drawer.refresh();
	}

	// ---------------------------------------------------------------- for the plugin's commands

	focusComposer(): void {
		this.active?.focusComposer();
	}

	insertText(text: string): void {
		this.drawer.close();
		this.current().insertText(text);
	}

	showTabs(): void {
		this.init();
		this.drawer.close();
		this.projectSwitcher.close();
		this.switcher.open();
	}

	showProjects(): void {
		this.init();
		this.drawer.close();
		this.switcher.close();
		this.projectSwitcher.open();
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
		this.drawer.close();
		const targetBackend = opts?.backend ?? this.active?.backend ?? this.plugin.settings.backend;
		this.newTab(targetBackend, opts?.project);
		const tab = this.current();
		if (opts?.briefFile) tab.attachToBrief(opts.briefFile);
		if (opts?.title) tab.setInitialSessionTitle(opts.title);
		tab.insertText(prompt);
		if (opts?.autoSend) await tab.sendDraft();
	}

	async saveBriefCurrentTab(): Promise<void> {
		this.init();
		this.drawer.close();
		await this.current().saveBrief();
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

	// After an update: tabs where pi is at rest pick up the new code, the others are left alone.
	async reloadIdleTabs(): Promise<void> {
		await Promise.all(this.tabs.filter((tab) => tab.isRunning && tab.replaceable).map((tab) => tab.reload()));
	}

	// Acts on the tab on screen; the button turns while that tab's pi comes back up.
	async reload(): Promise<void> {
		const tab = this.current();
		this.drawer.close();
		this.reloadBtn.addClass("is-reloading");
		try {
			await tab.reload();
		} finally {
			this.reloadBtn.removeClass("is-reloading");
		}
	}
}
