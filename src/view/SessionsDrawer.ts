import { Menu, moment, prepareFuzzySearch, setIcon } from "obsidian";
import { normalizeSessionRef, type BriefStatus, type ConversationBrief } from "../conversationBriefs";
import { projectDisplayName, sameProject, type ProjectCatalogConfig } from "../projectScope";
import type { AgentBackend } from "../rpc/AgentClient";
import { listSessions, type SessionSummary } from "../sessions";
import type { ExecutionTarget } from "../syncedState";

export type DrawerMode = "briefs" | "history";

export interface SessionsHost {
	sessionDirs(): string[];
	loadSessions?(): Promise<{
		sessions: SessionSummary[];
		openElsewhere?: Iterable<string>;
		remoteOffline?: boolean;
		remoteHostName?: string;
	}>;
	loadBriefs(): ConversationBrief[];
	conversationsFolder(): string;
	activeProject(): string | null;
	projectCatalog(): ProjectCatalogConfig;
	activeNoteProject(): string | null;
	projectOfSession(path: string): string | null;
	setActiveProject(project: string | null): void;
	pickWorkspaceProject(): void;
	setSessionProject(session: SessionSummary): void;
	currentSessionFile(): string | null;
	// Session files held by other chat panels; two pi processes must never share one.
	sessionsOpenElsewhere(): Set<string>;
	canChooseTarget(): boolean;
	hostNameForTarget(target: ExecutionTarget): string;
	openSession(session: SessionSummary, target?: ExecutionTarget): void;
	renameSession(session: SessionSummary): void;
	duplicateSession(session: SessionSummary): void;
	deleteSession(session: SessionSummary): void;
	saveBriefForSession(session: SessionSummary): void;
	saveBriefCurrent(): void;
	openBriefNote(brief: ConversationBrief): void;
	continueBrief(brief: ConversationBrief, backend: AgentBackend): void;
	resumeBriefSession(brief: ConversationBrief): void;
	setBriefStatus(brief: ConversationBrief, status: BriefStatus): void;
	newSession(): void;
}

function groupOf(mtime: number): string {
	const days = moment().startOf("day").diff(moment(mtime).startOf("day"), "days");
	if (days <= 0) return "Today";
	if (days === 1) return "Yesterday";
	if (days < 7) return "Previous 7 days";
	if (days < 30) return "Previous 30 days";
	return "Older";
}

function statusHeading(status: BriefStatus): string {
	if (status === "active") return "Active";
	if (status === "parked") return "Parked";
	return "Done";
}

// The session & conversation-brief browser that takes over the transcript area while it is open.
export class SessionsDrawer {
	readonly el: HTMLElement;
	private modeTabsEl: HTMLElement;
	private briefsTabBtn: HTMLButtonElement;
	private historyTabBtn: HTMLButtonElement;
	private scopeBarEl: HTMLElement;
	private searchEl: HTMLInputElement;
	private filtersEl: HTMLElement;
	private listEl: HTMLElement;

	private mode: DrawerMode = "history";
	private modeChosen = false;
	private statusFilter: BriefStatus | "all" = "all";
	private tagFilter: string | null = null;
	private hostFilter: "all" | ExecutionTarget = "all";

	private sessions: SessionSummary[] = [];
	private visibleSessions: SessionSummary[] = [];
	private briefs: ConversationBrief[] = [];
	private visibleBriefs: ConversationBrief[] = [];
	private remoteOpenElsewhere = new Set<string>();
	private remoteOffline = false;
	private remoteHostName = "";
	private selected = 0;
	private loadId = 0;
	onClose: () => void = () => {};

	constructor(
		parent: HTMLElement,
		private host: SessionsHost,
	) {
		this.el = parent.createDiv({ cls: "pi-sessions" });
		this.el.hide();

		this.modeTabsEl = this.el.createDiv({ cls: "pi-sessions-modes" });
		this.briefsTabBtn = this.modeTabsEl.createEl("button", { cls: "pi-sessions-mode", attr: { type: "button" }, text: "Briefs" });
		this.historyTabBtn = this.modeTabsEl.createEl("button", { cls: "pi-sessions-mode", attr: { type: "button" }, text: "History" });
		this.briefsTabBtn.addEventListener("click", () => this.setMode("briefs"));
		this.historyTabBtn.addEventListener("click", () => this.setMode("history"));

		this.scopeBarEl = this.el.createDiv({ cls: "pi-sessions-scope" });

		const top = this.el.createDiv({ cls: "pi-sessions-top" });
		this.searchEl = top.createEl("input", { type: "search", cls: "pi-sessions-search", attr: { placeholder: "Search sessions…" } });
		this.searchEl.addEventListener("input", () => {
			this.selected = 0;
			this.render();
		});
		this.searchEl.addEventListener("keydown", (evt) => this.onKey(evt));
		const saveBriefBtn = top.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Save current tab as brief" } });
		setIcon(saveBriefBtn, "bookmark-plus");
		saveBriefBtn.addEventListener("click", () => this.host.saveBriefCurrent());
		const newBtn = top.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "New session" } });
		setIcon(newBtn, "plus");
		newBtn.addEventListener("click", () => this.host.newSession());

		this.filtersEl = this.el.createDiv({ cls: "pi-sessions-filters" });
		this.listEl = this.el.createDiv({ cls: "pi-sessions-list" });
	}

	get isOpen(): boolean {
		return this.el.isShown();
	}

	open(initialMode?: DrawerMode): void {
		this.el.show();
		this.briefs = this.host.loadBriefs();
		if (initialMode) {
			this.mode = initialMode;
			this.modeChosen = true;
		} else if (!this.modeChosen) {
			this.mode = this.briefs.length > 0 ? "briefs" : "history";
		}
		this.searchEl.value = "";
		this.selected = 0;
		this.updateModeChrome();
		this.searchEl.focus();
		void this.refresh();
	}

	close(): void {
		if (!this.isOpen) return;
		this.el.hide();
		this.onClose();
	}

	setMode(mode: DrawerMode): void {
		this.mode = mode;
		this.modeChosen = true;
		this.selected = 0;
		this.updateModeChrome();
		this.render();
		this.searchEl.focus();
	}

	private scopedBriefs(): ConversationBrief[] {
		const scope = this.host.activeProject();
		if (!scope) return this.briefs;
		const catalog = this.host.projectCatalog();
		return this.briefs.filter((b) => sameProject(b.project, scope, catalog));
	}

	private scopedSessions(): SessionSummary[] {
		const scope = this.host.activeProject();
		if (!scope) return this.sessions;
		const catalog = this.host.projectCatalog();
		return this.sessions.filter((s) => sameProject(this.host.projectOfSession(s.path), scope, catalog));
	}

	private renderScopeBar(): void {
		this.scopeBarEl.empty();
		const scope = this.host.activeProject();
		const catalog = this.host.projectCatalog();
		const chip = this.scopeBarEl.createEl("button", {
			cls: `pi-scope-chip${scope ? " is-scoped" : ""}`,
			attr: { type: "button", "aria-label": "Switch active project scope" },
		});
		setIcon(chip.createSpan({ cls: "pi-icon" }), "folder");
		chip.createSpan({ cls: "pi-scope-chip-label", text: scope ? projectDisplayName(scope, catalog) : "All projects" });
		setIcon(chip.createSpan({ cls: "pi-icon" }), "chevron-down");
		chip.addEventListener("click", () => this.host.pickWorkspaceProject());

		if (scope) {
			const clearBtn = this.scopeBarEl.createEl("button", {
				cls: "clickable-icon pi-scope-clear",
				attr: { type: "button", "aria-label": "Show all projects" },
			});
			setIcon(clearBtn, "x");
			clearBtn.addEventListener("click", () => this.host.setActiveProject(null));
		} else {
			const noteProj = this.host.activeNoteProject();
			if (noteProj) {
				const quick = this.scopeBarEl.createEl("button", {
					cls: "pi-sessions-pill",
					attr: { type: "button", title: `Scope to active note's project: ${projectDisplayName(noteProj, catalog)}` },
					text: `Scope: ${projectDisplayName(noteProj, catalog)}`,
				});
				quick.addEventListener("click", () => this.host.setActiveProject(noteProj));
			}
		}
	}

	private updateModeChrome(): void {
		const briefCount = this.scopedBriefs().length;
		const histCount = this.scopedSessions().length;
		this.briefsTabBtn.setText(briefCount ? `Briefs (${briefCount})` : "Briefs");
		this.historyTabBtn.setText(histCount ? `History (${histCount})` : "History");
		this.briefsTabBtn.toggleClass("is-active", this.mode === "briefs");
		this.historyTabBtn.toggleClass("is-active", this.mode === "history");
		this.searchEl.placeholder = this.mode === "briefs" ? "Search briefs by title, goal, #tag, project…" : "Search sessions…";
		this.filtersEl.toggle(this.mode === "briefs" || this.host.canChooseTarget() || this.remoteOffline);
		this.renderScopeBar();
	}

	async refresh(): Promise<void> {
		if (!this.isOpen) return;
		this.briefs = this.host.loadBriefs();
		this.updateModeChrome();
		if (this.mode === "briefs") this.render();

		const id = ++this.loadId;
		if (this.mode === "history" && !this.sessions.length) this.render("Loading…");
		try {
			const loaded = this.host.loadSessions
				? await this.host.loadSessions()
				: { sessions: await listSessions(this.host.sessionDirs()) };
			if (id !== this.loadId) return; // a newer refresh superseded this one
			this.sessions = loaded.sessions;
			this.remoteOpenElsewhere = new Set(loaded.openElsewhere ?? []);
			this.remoteOffline = Boolean(loaded.remoteOffline);
			this.remoteHostName = loaded.remoteHostName ?? "";
			this.updateModeChrome();
			if (this.mode === "history") this.render();
		} catch (err) {
			if (id !== this.loadId) return;
			this.sessions = [];
			this.remoteOffline = false;
			if (this.mode === "history") this.render(`Couldn't read sessions: ${(err as Error).message}`);
		}
	}

	private onKey(evt: KeyboardEvent): void {
		if (evt.key === "Escape") {
			evt.preventDefault();
			this.close();
		} else if (evt.key === "ArrowDown" || evt.key === "ArrowUp") {
			evt.preventDefault();
			const count = this.mode === "briefs" ? this.visibleBriefs.length : this.visibleSessions.length;
			if (!count) return;
			this.selected = (this.selected + (evt.key === "ArrowDown" ? 1 : -1) + count) % count;
			this.render();
			this.listEl.querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
		} else if (evt.key === "Enter" && !evt.isComposing) {
			evt.preventDefault();
			if (this.mode === "briefs") {
				const brief = this.visibleBriefs[this.selected];
				if (brief) this.host.openBriefNote(brief);
			} else {
				const session = this.visibleSessions[this.selected];
				if (session) this.host.openSession(session);
			}
		}
	}

	private filteredSessions(): SessionSummary[] {
		let base = this.scopedSessions();
		if (this.host.canChooseTarget() && this.hostFilter !== "all") {
			base = base.filter((s) => !s.availableOn || s.availableOn.includes(this.hostFilter as ExecutionTarget));
		}
		const query = this.searchEl.value.trim();
		if (!query) return base;
		const match = prepareFuzzySearch(query);
		return base
			.map((session) => {
				const proj = projectDisplayName(this.host.projectOfSession(session.path));
				const haystack = [session.title, proj, session.host ?? ""].filter(Boolean).join(" ");
				return { session, score: match(haystack)?.score };
			})
			.filter((r): r is { session: SessionSummary; score: number } => r.score !== undefined)
			.sort((a, b) => b.score - a.score)
			.map((r) => r.session);
	}

	private filteredBriefs(): ConversationBrief[] {
		let items = this.scopedBriefs();
		if (this.statusFilter !== "all") {
			items = items.filter((b) => b.status === this.statusFilter);
		}
		if (this.tagFilter) {
			const wanted = this.tagFilter.toLowerCase();
			items = items.filter((b) => b.tags.some((t) => t.toLowerCase() === wanted));
		}
		const query = this.searchEl.value.trim();
		if (!query) return items;
		const match = prepareFuzzySearch(query);
		return items
			.map((brief) => {
				const haystack = [brief.title, brief.goal, brief.project ?? "", brief.tags.map((t) => `#${t}`).join(" "), brief.status].join(" ");
				return { brief, score: match(haystack)?.score };
			})
			.filter((r): r is { brief: ConversationBrief; score: number } => r.score !== undefined)
			.sort((a, b) => b.score - a.score)
			.map((r) => r.brief);
	}

	private render(placeholder?: string): void {
		this.updateModeChrome();
		if (this.mode === "briefs") this.renderBriefs();
		else this.renderHistory(placeholder);
	}

	private renderBriefFilters(): void {
		this.filtersEl.empty();
		const statuses: Array<[BriefStatus | "all", string]> = [
			["all", "All"],
			["active", "Active"],
			["parked", "Parked"],
			["done", "Done"],
		];
		for (const [value, label] of statuses) {
			const pill = this.filtersEl.createEl("button", {
				cls: "pi-sessions-pill",
				attr: { type: "button" },
				text: label,
			});
			pill.toggleClass("is-active", this.statusFilter === value);
			pill.addEventListener("click", () => {
				this.statusFilter = value;
				this.selected = 0;
				this.renderBriefs();
			});
		}

		// Surface top tags across scoped briefs as quick one-click topic filters.
		const tagCounts = new Map<string, number>();
		for (const brief of this.scopedBriefs()) {
			for (const tag of brief.tags) {
				tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
			}
		}
		const topTags = [...tagCounts.entries()]
			.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
			.slice(0, 8)
			.map(([tag]) => tag);

		if (this.tagFilter && !topTags.some((t) => t.toLowerCase() === this.tagFilter!.toLowerCase())) {
			topTags.unshift(this.tagFilter);
		}
		for (const tag of topTags) {
			const active = this.tagFilter?.toLowerCase() === tag.toLowerCase();
			const pill = this.filtersEl.createEl("button", {
				cls: "pi-sessions-pill is-tag",
				attr: { type: "button" },
				text: `#${tag}`,
			});
			pill.toggleClass("is-active", active);
			pill.addEventListener("click", () => {
				this.tagFilter = active ? null : tag;
				this.selected = 0;
				this.renderBriefs();
			});
		}
	}

	private renderBriefs(): void {
		this.renderBriefFilters();
		this.listEl.empty();
		this.visibleBriefs = this.filteredBriefs();
		if (this.selected >= this.visibleBriefs.length) this.selected = Math.max(0, this.visibleBriefs.length - 1);

		const scope = this.host.activeProject();
		if (!this.visibleBriefs.length) {
			const empty = this.listEl.createDiv({ cls: "pi-sessions-empty" });
			if (scope && this.briefs.length) {
				empty.createDiv({ text: `No briefs in "${projectDisplayName(scope)}" yet.` });
				const actions = empty.createDiv({ cls: "pi-brief-empty-actions" });
				const cta = actions.createEl("button", { cls: "mod-cta pi-brief-empty-cta", text: "Save current tab as brief" });
				cta.addEventListener("click", () => this.host.saveBriefCurrent());
				const allBtn = actions.createEl("button", { cls: "pi-brief-empty-cta", text: `Show all (${this.briefs.length})` });
				allBtn.addEventListener("click", () => this.host.setActiveProject(null));
			} else if (this.briefs.length) {
				empty.setText("No briefs match this filter.");
			} else {
				empty.createDiv({
					text: `No conversation briefs yet in ${this.host.conversationsFolder()}/. Save a brief from any Agy or Pi chat to build a portable goal index.`,
				});
				const cta = empty.createEl("button", { cls: "mod-cta pi-brief-empty-cta", text: "Save current tab as brief" });
				cta.addEventListener("click", () => this.host.saveBriefCurrent());
			}
			return;
		}

		const grouped = !this.searchEl.value.trim() && this.statusFilter === "all";
		let lastGroup = "";

		this.visibleBriefs.forEach((brief, i) => {
			if (grouped && brief.status !== lastGroup) {
				this.listEl.createDiv({ cls: "pi-sessions-group", text: statusHeading(brief.status) });
				lastGroup = brief.status;
			}
			const row = this.listEl.createDiv({ cls: "pi-session pi-brief-row" });
			row.toggleClass("is-selected", i === this.selected);

			const main = row.createDiv({ cls: "pi-session-main" });
			const titleLine = main.createDiv({ cls: "pi-brief-title-line" });
			titleLine.createDiv({ cls: "pi-session-title", text: brief.title });
			if (!grouped) {
				titleLine.createSpan({ cls: `pi-brief-status is-${brief.status}`, text: brief.status });
			}
			if (brief.goal) {
				main.createDiv({ cls: "pi-brief-goal", text: brief.goal });
			}
			const meta: string[] = [moment(brief.mtime).fromNow()];
			if (brief.project && !scope) meta.push(projectDisplayName(brief.project));
			if (brief.sessions.length) meta.push(`${brief.sessions.length} ${brief.sessions.length === 1 ? "session" : "sessions"}`);
			if (brief.tags.length) meta.push(brief.tags.slice(0, 3).map((t) => `#${t}`).join(" "));
			main.createDiv({ cls: "pi-session-meta", text: meta.join(" · ") });

			const actions = row.createDiv({ cls: "pi-brief-actions" });
			const addBtn = (icon: string, label: string, run: () => void) => {
				const btn = actions.createEl("button", { cls: "clickable-icon pi-brief-action", attr: { "aria-label": label, type: "button" } });
				setIcon(btn, icon);
				btn.addEventListener("click", (evt) => {
					evt.stopPropagation();
					run();
				});
			};
			addBtn("sparkles", "Continue in new Agy tab", () => this.host.continueBrief(brief, "acp"));
			addBtn("terminal", "Continue in new Pi tab", () => this.host.continueBrief(brief, "pi"));
			const more = actions.createEl("button", { cls: "clickable-icon pi-brief-action", attr: { "aria-label": "More", type: "button" } });
			setIcon(more, "more-horizontal");
			more.addEventListener("click", (evt) => {
				evt.stopPropagation();
				this.showBriefMenu(brief, evt);
			});

			row.addEventListener("click", () => this.host.openBriefNote(brief));
			row.addEventListener("contextmenu", (evt) => {
				evt.preventDefault();
				this.showBriefMenu(brief, evt);
			});
		});
	}

	private showBriefMenu(brief: ConversationBrief, evt: MouseEvent): void {
		const menu = new Menu();
		menu.addItem((i) => i.setTitle("Continue in new Agy tab").setIcon("sparkles").onClick(() => this.host.continueBrief(brief, "acp")));
		menu.addItem((i) => i.setTitle("Continue in new Pi tab").setIcon("terminal").onClick(() => this.host.continueBrief(brief, "pi")));
		menu.addItem((i) => i.setTitle("Open brief note").setIcon("file-text").onClick(() => this.host.openBriefNote(brief)));
		if (brief.project) {
			menu.addItem((i) =>
				i.setTitle(`Scope to "${projectDisplayName(brief.project)}"`).setIcon("folder").onClick(() => this.host.setActiveProject(brief.project)),
			);
		}
		if (brief.sessions.length) {
			menu.addItem((i) => i.setTitle("Resume latest raw session").setIcon("history").onClick(() => this.host.resumeBriefSession(brief)));
		}
		menu.addSeparator();
		const statuses: Array<[BriefStatus, string]> = [
			["active", "Mark active"],
			["parked", "Mark parked"],
			["done", "Mark done"],
		];
		for (const [status, label] of statuses) {
			menu.addItem((i) =>
				i
					.setTitle(label)
					.setChecked(brief.status === status)
					.onClick(() => this.host.setBriefStatus(brief, status)),
			);
		}
		menu.showAtMouseEvent(evt);
	}

	private renderHistoryFilters(): void {
		this.filtersEl.empty();
		if (this.host.canChooseTarget()) {
			const choices: Array<["all" | ExecutionTarget, string]> = [
				["all", "All hosts"],
				["remote", this.host.hostNameForTarget("remote")],
				["local", `${this.host.hostNameForTarget("local")} (local)`],
			];
			for (const [value, label] of choices) {
				const pill = this.filtersEl.createEl("button", {
					cls: "pi-sessions-pill",
					attr: { type: "button" },
					text: label,
				});
				pill.toggleClass("is-active", this.hostFilter === value);
				pill.addEventListener("click", () => {
					this.hostFilter = value;
					this.selected = 0;
					this.renderHistory();
				});
			}
		}
		if (this.remoteOffline) {
			this.filtersEl.createSpan({
				cls: "pi-sessions-offline-badge",
				text: `${this.remoteHostName || "Remote host"} offline · local only`,
			});
		}
	}

	private renderHistory(placeholder?: string): void {
		this.renderHistoryFilters();
		this.listEl.empty();
		this.visibleSessions = placeholder ? [] : this.filteredSessions();
		const scope = this.host.activeProject();
		if (!this.visibleSessions.length) {
			const empty = this.listEl.createDiv({ cls: "pi-sessions-empty" });
			if (placeholder) {
				empty.setText(placeholder);
			} else if (scope && this.sessions.length) {
				empty.createDiv({ text: `No sessions tagged with "${projectDisplayName(scope)}" yet.` });
				const btn = empty.createEl("button", { cls: "pi-brief-empty-cta", text: `Show all ${this.sessions.length} sessions` });
				btn.addEventListener("click", () => this.host.setActiveProject(null));
			} else {
				empty.setText(this.sessions.length ? "No sessions match." : "No saved sessions yet.");
			}
			return;
		}

		const current = this.host.currentSessionFile();
		const currentRef = current ? normalizeSessionRef(current) : "";
		const elsewhere = new Set<string>();
		for (const p of [...this.host.sessionsOpenElsewhere(), ...this.remoteOpenElsewhere]) {
			elsewhere.add(p);
			const ref = normalizeSessionRef(p);
			if (ref) elsewhere.add(ref);
		}
		if (current) elsewhere.delete(current);
		if (currentRef) elsewhere.delete(currentRef);
		// Search results are ranked by relevance, so date headings would be out of order there.
		const grouped = !this.searchEl.value.trim();
		let lastGroup = "";

		this.visibleSessions.forEach((session, i) => {
			const group = groupOf(session.mtime);
			if (grouped && group !== lastGroup) {
				this.listEl.createDiv({ cls: "pi-sessions-group", text: group });
				lastGroup = group;
			}
			const ref = normalizeSessionRef(session.path);
			const isCurrent = Boolean(currentRef && ref === currentRef);
			const isElsewhere = !isCurrent && (elsewhere.has(session.path) || (Boolean(ref) && elsewhere.has(ref)));
			const row = this.listEl.createDiv({ cls: "pi-session" });
			row.toggleClass("is-current", isCurrent);
			row.toggleClass("is-selected", i === this.selected);

			const main = row.createDiv({ cls: "pi-session-main" });
			main.createDiv({ cls: "pi-session-title", text: session.title });
			const meta = [moment(session.mtime).fromNow()];
			meta.push(session.path.startsWith("acp:") ? "Agy" : "Pi");
			if (session.host) meta.push(session.host);
			if (session.availableOn && session.availableOn.includes("local") && session.availableOn.includes("remote")) {
				meta.push("synced");
			}
			const proj = this.host.projectOfSession(session.path);
			if (proj && !scope) meta.push(projectDisplayName(proj));
			if (isCurrent) meta.push("current");
			else if (isElsewhere) meta.push("open elsewhere");
			main.createDiv({ cls: "pi-session-meta", text: meta.join(" · ") });

			const more = row.createEl("button", { cls: "pi-session-more clickable-icon", attr: { "aria-label": "More" } });
			setIcon(more, "more-horizontal");
			more.addEventListener("click", (evt) => {
				evt.stopPropagation();
				this.showSessionMenu(session, evt);
			});
			row.addEventListener("click", () => this.host.openSession(session));
			row.addEventListener("contextmenu", (evt) => {
				evt.preventDefault();
				this.showSessionMenu(session, evt);
			});
		});

		if (scope && this.sessions.length > this.visibleSessions.length) {
			const footer = this.listEl.createDiv({ cls: "pi-sessions-scope-footer" });
			const btn = footer.createEl("button", {
				cls: "pi-sessions-pill",
				attr: { type: "button" },
				text: `Show all ${this.sessions.length} sessions`,
			});
			btn.addEventListener("click", () => this.host.setActiveProject(null));
		}
	}

	private showSessionMenu(session: SessionSummary, evt: MouseEvent): void {
		const menu = new Menu();
		const hasLocal = Boolean(session.localPath || session.availableOn?.includes("local"));
		const hasRemote = Boolean(session.remotePath || session.availableOn?.includes("remote"));
		if (this.host.canChooseTarget() && hasLocal && hasRemote) {
			menu.addItem((i) =>
				i
					.setTitle(`Open on ${this.host.hostNameForTarget("remote")} (remote)`)
					.setIcon("cloud")
					.onClick(() => this.host.openSession(session, "remote")),
			);
			menu.addItem((i) =>
				i
					.setTitle(`Open on ${this.host.hostNameForTarget("local")} (local)`)
					.setIcon("laptop")
					.onClick(() => this.host.openSession(session, "local")),
			);
		} else {
			menu.addItem((i) => i.setTitle("Open").setIcon("message-square").onClick(() => this.host.openSession(session)));
		}
		menu.addItem((i) => i.setTitle("Save as brief…").setIcon("bookmark-plus").onClick(() => this.host.saveBriefForSession(session)));
		menu.addItem((i) => i.setTitle("Set project…").setIcon("folder").onClick(() => this.host.setSessionProject(session)));
		menu.addSeparator();
		menu.addItem((i) => i.setTitle("Rename…").setIcon("pencil").onClick(() => this.host.renameSession(session)));
		if (!session.path.startsWith("acp:")) {
			menu.addItem((i) => i.setTitle("Duplicate").setIcon("copy").onClick(() => this.host.duplicateSession(session)));
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("Move to trash").setIcon("trash-2").setWarning(true).onClick(() => this.host.deleteSession(session)));
		}
		menu.showAtMouseEvent(evt);
	}
}
