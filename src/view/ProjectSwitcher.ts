import { prepareFuzzySearch, setIcon } from "obsidian";
import { canonicalProjectKey, projectMatchKey, sameProject, type ProjectCatalogConfig, type ProjectOption } from "../projectScope";
import type { ChatSession } from "./ChatSession";
import { renderStatus, summarize } from "./TabSwitcher";

export interface ProjectSwitcherHost {
	projects(): ProjectOption[];
	catalog(): ProjectCatalogConfig;
	activeProject(): string | null;
	tabs(): ChatSession[];
	selectProject(project: string | null): void | Promise<void>;
	unloadProject(project: string): void | Promise<void>;
	openProjectNote(project: ProjectOption): void;
	createProject(initialName?: string): void;
	organizeProjects(): void;
}

type ItemAction =
	| { kind: "all" }
	| { kind: "project"; option: ProjectOption }
	| { kind: "create"; name: string };

interface Row {
	el: HTMLElement;
	action: ItemAction;
}

// Straightforward left-side project dropdown: Loaded projects pronounced at top, Unloaded below,
// with quick filter, + New project, and prompt-driven Organize projects.
export class ProjectSwitcher {
	private el: HTMLElement;
	private searchEl: HTMLInputElement;
	private listEl: HTMLElement;
	private rows: Row[] = [];
	private selected = 0;
	private showHidden = false;
	private lastBuildKey = "";
	private onOutsidePointer = (evt: PointerEvent) => {
		const target = evt.target as Node;
		if (!this.el.contains(target) && !this.anchor.contains(target)) this.close();
	};

	constructor(
		parent: HTMLElement,
		private anchor: HTMLElement,
		private host: ProjectSwitcherHost,
	) {
		this.el = parent.createDiv({ cls: "pi-project-switcher suggestion-container", attr: { tabindex: "-1" } });
		this.el.hide();

		const searchWrap = this.el.createDiv({ cls: "pi-project-switcher-search-wrap" });
		setIcon(searchWrap.createSpan({ cls: "pi-icon" }), "search");
		this.searchEl = searchWrap.createEl("input", {
			type: "search",
			cls: "pi-project-switcher-search",
			attr: { placeholder: "Filter projects…" },
		});
		this.searchEl.addEventListener("input", () => {
			this.selected = 0;
			this.buildList();
		});
		this.searchEl.addEventListener("keydown", (evt) => this.onKey(evt));

		this.listEl = this.el.createDiv({ cls: "pi-project-switcher-list suggestion" });

		const footer = this.el.createDiv({ cls: "pi-project-switcher-footer suggestion" });
		const addFooter = (icon: string, title: string, run: () => void) => {
			const row = footer.createDiv({ cls: "pi-switcher-row pi-project-footer-item suggestion-item mod-complex" });
			setIcon(row.createDiv({ cls: "suggestion-icon" }), icon);
			row.createDiv({ cls: "suggestion-content" }).createDiv({ cls: "suggestion-title", text: title });
			row.addEventListener("click", () => {
				this.close();
				run();
			});
		};
		addFooter("folder-plus", "New project…", () => this.host.createProject(this.searchEl.value.trim() || undefined));
		addFooter("sparkles", "Organize projects…", () => this.host.organizeProjects());

		this.el.addEventListener("keydown", (evt) => this.onKey(evt));
	}

	get isOpen(): boolean {
		return this.el.isShown();
	}

	toggle(): void {
		if (this.isOpen) this.close();
		else this.open();
	}

	open(): void {
		this.el.show();
		this.anchor.addClass("is-active");
		this.searchEl.value = "";
		this.showHidden = false;
		this.lastBuildKey = "";
		this.buildList();
		const active = this.host.activeProject();
		const activeIdx = active
			? this.rows.findIndex((r) => r.action.kind === "project" && sameProject(r.action.option.key, active, this.host.catalog()))
			: this.rows.findIndex((r) => r.action.kind === "all");
		this.selected = Math.max(0, activeIdx);
		this.syncSelection();
		this.searchEl.focus();
		this.el.ownerDocument.addEventListener("pointerdown", this.onOutsidePointer, true);
	}

	close(): void {
		if (!this.isOpen) return;
		this.el.ownerDocument.removeEventListener("pointerdown", this.onOutsidePointer, true);
		this.anchor.removeClass("is-active");
		this.el.hide();
	}

	update(): void {
		if (!this.isOpen) return;
		const key = this.computeBuildKey();
		if (key === this.lastBuildKey) return;
		this.buildList();
	}

	private computeBuildKey(): string {
		const active = this.host.activeProject() ?? "";
		const query = this.searchEl.value.trim();
		const options = this.host.projects();
		const tabsSig = this.host
			.tabs()
			.map((t) => `${t.project ?? ""}:${t.status}`)
			.join("|");
		return `${active}#${query}#${this.showHidden ? 1 : 0}#${options.length}#${tabsSig}`;
	}

	private buildList(): void {
		this.lastBuildKey = this.computeBuildKey();
		this.listEl.empty();
		const rows: Row[] = [];
		const catalog = this.host.catalog();
		const active = this.host.activeProject();
		const allOptions = this.host.projects();
		const allTabs = this.host.tabs();
		const query = this.searchEl.value.trim();

		// Pre-index tabs by canonical project basename once per build: O(T) instead of O(P*T).
		const tabsByBase = new Map<string, ChatSession[]>();
		for (const tab of allTabs) {
			const proj = canonicalProjectKey(tab.project, catalog);
			if (!proj) continue;
			const mk = projectMatchKey(proj);
			if (!mk) continue;
			const slash = mk.lastIndexOf("/");
			const base = slash === -1 ? mk : mk.slice(slash + 1);
			let bucket = tabsByBase.get(base);
			if (!bucket) tabsByBase.set(base, (bucket = []));
			bucket.push(tab);
		}
		const tabsForOption = (key: string): ChatSession[] => {
			const mk = projectMatchKey(canonicalProjectKey(key, catalog) ?? key);
			if (!mk) return [];
			const slash = mk.lastIndexOf("/");
			const base = slash === -1 ? mk : mk.slice(slash + 1);
			return tabsByBase.get(base) ?? [];
		};

		const registerRow = (el: HTMLElement, action: ItemAction) => {
			const idx = rows.length;
			el.addEventListener("click", () => this.activateAction(action));
			el.addEventListener("mousemove", () => {
				if (this.selected === idx) return;
				this.selected = idx;
				this.syncSelection();
			});
			rows.push({ el, action });
		};

		const appendProjectRow = (option: ProjectOption) => {
			const isCurrent = Boolean(active) && sameProject(option.key, active, catalog);
			const tabs = tabsForOption(option.key);
			const attention = summarize(tabs);
			const cls = [
				"pi-switcher-row",
				"pi-project-row",
				"suggestion-item",
				"mod-complex",
				option.loaded ? "is-loaded" : "is-unloaded",
				option.hidden ? "is-hidden-project" : "",
				isCurrent ? "is-current" : "",
			]
				.filter(Boolean)
				.join(" ");
			const el = this.listEl.createDiv({ cls });

			// Icon: loaded projects get a crisp folder (or live tab status if working/asking/unread/error);
			// unloaded projects get the moon icon matching unloaded conversations.
			if (option.loaded && attention) {
				const statusEl = el.createDiv({ cls: "pi-tab-status suggestion-icon" });
				renderStatus(statusEl, attention.status);
			} else {
				const iconEl = el.createDiv({ cls: "suggestion-icon pi-project-icon" });
				setIcon(iconEl, option.loaded ? (isCurrent ? "folder-open" : "folder") : "moon");
			}

			const content = el.createDiv({ cls: "suggestion-content" });
			const titleRow = content.createDiv({ cls: "pi-switcher-title-row" });
			titleRow.createDiv({ cls: "suggestion-title", text: option.label });
			if (option.loaded && tabs.length > 0) {
				titleRow.createSpan({
					cls: "pi-project-count-pill",
					text: String(tabs.length),
					attr: { "aria-label": `${tabs.length} open ${tabs.length === 1 ? "conversation" : "conversations"}` },
				});
			}

			const meta: string[] = [];
			if (!option.loaded) meta.push("Unloaded");
			if (option.hidden) meta.push("hidden");
			if (option.group && !query && option.loaded) meta.push(option.group);
			else if (option.group && query) meta.push(option.group);
			if (option.folder) meta.push(option.folder);
			if (option.mergedCount > 0) meta.push(`+${option.mergedCount} notes`);
			if (!option.loaded && tabs.length > 0) meta.push(`${tabs.length} ${tabs.length === 1 ? "tab" : "tabs"}`);
			else if (option.count > 0 && tabs.length === 0) meta.push(`${option.count} ${option.count === 1 ? "saved" : "saved"}`);
			if (meta.length) {
				content.createDiv({ cls: "suggestion-note", text: meta.join(" · ") });
			}

			if (option.notePath) {
				const openBtn = el.createDiv({
					cls: "pi-switcher-action clickable-icon",
					attr: { "aria-label": `Open "${option.label}" note` },
				});
				setIcon(openBtn, "file-text");
				openBtn.addEventListener("click", (evt) => {
					evt.stopPropagation();
					this.close();
					this.host.openProjectNote(option);
				});
			}
			if (option.loaded) {
				const unloadBtn = el.createDiv({
					cls: "pi-switcher-action clickable-icon",
					attr: { "aria-label": `Unload "${option.label}"` },
				});
				setIcon(unloadBtn, "moon");
				unloadBtn.addEventListener("click", (evt) => {
					evt.stopPropagation();
					void Promise.resolve(this.host.unloadProject(option.key)).then(() => this.update());
				});
			}

			registerRow(el, { kind: "project", option });
		};

		if (query) {
			const match = prepareFuzzySearch(query);
			const ranked = allOptions
				.map((option) => {
					const haystack = [option.label, option.group ?? "", option.folder ?? "", option.notePath ?? "", option.status ?? ""].join(" ");
					const score = match(haystack)?.score;
					return score === undefined ? null : { option, score };
				})
				.filter((r): r is { option: ProjectOption; score: number } => r !== null)
				.sort((a, b) => {
					if (a.option.loaded !== b.option.loaded) return a.option.loaded ? -1 : 1;
					return b.score - a.score;
				});

			if (ranked.length) {
				for (const item of ranked) appendProjectRow(item.option);
			} else {
				this.listEl.createDiv({ cls: "pi-switcher-empty", text: `No projects match "${query}".` });
			}

			const hasExact = allOptions.some((o) => o.label.toLowerCase() === query.toLowerCase());
			if (!hasExact) {
				const createEl = this.listEl.createDiv({ cls: "pi-switcher-row pi-project-create-inline suggestion-item mod-complex" });
				setIcon(createEl.createDiv({ cls: "suggestion-icon" }), "folder-plus");
				createEl.createDiv({ cls: "suggestion-content" }).createDiv({ cls: "suggestion-title", text: `Create project "${query}"` });
				registerRow(createEl, { kind: "create", name: query });
			}
		} else {
			// "All projects" unscoped row
			const allTabsCount = allTabs.length;
			const allEl = this.listEl.createDiv({
				cls: `pi-switcher-row pi-project-row pi-project-all suggestion-item mod-complex${!active ? " is-current" : ""}`,
			});
			setIcon(allEl.createDiv({ cls: "suggestion-icon pi-project-icon" }), "layers");
			const allContent = allEl.createDiv({ cls: "suggestion-content" });
			const allTitleRow = allContent.createDiv({ cls: "pi-switcher-title-row" });
			allTitleRow.createDiv({ cls: "suggestion-title", text: "All projects" });
			if (allTabsCount > 0) {
				allTitleRow.createSpan({ cls: "pi-project-count-pill", text: String(allTabsCount) });
			}
			allContent.createDiv({ cls: "suggestion-note", text: "Show conversations across all projects" });
			registerRow(allEl, { kind: "all" });

			const loaded = allOptions.filter((o) => o.loaded);
			const unloadedVisible = allOptions.filter((o) => !o.loaded && !o.hidden);
			const hidden = allOptions.filter((o) => !o.loaded && o.hidden);

			if (loaded.length) {
				this.listEl.createDiv({ cls: "pi-switcher-section pi-project-section-loaded", text: `Loaded (${loaded.length})` });
				for (const option of loaded) appendProjectRow(option);
			}

			if (unloadedVisible.length) {
				if (catalog.groups.length) {
					const grouped = new Map<string, ProjectOption[]>();
					const ungrouped: ProjectOption[] = [];
					for (const option of unloadedVisible) {
						if (option.group) {
							let arr = grouped.get(option.group);
							if (!arr) {
								arr = [];
								grouped.set(option.group, arr);
							}
							arr.push(option);
						} else {
							ungrouped.push(option);
						}
					}
					for (const group of catalog.groups) {
						const items = grouped.get(group.name);
						if (!items?.length) continue;
						this.listEl.createDiv({ cls: "pi-switcher-section", text: `${group.name} (${items.length})` });
						for (const option of items) appendProjectRow(option);
					}
					if (ungrouped.length) {
						this.listEl.createDiv({ cls: "pi-switcher-section", text: `Unloaded (${ungrouped.length})` });
						for (const option of ungrouped) appendProjectRow(option);
					}
				} else {
					this.listEl.createDiv({ cls: "pi-switcher-section", text: `Unloaded (${unloadedVisible.length})` });
					for (const option of unloadedVisible) appendProjectRow(option);
				}
			}

			if (hidden.length) {
				const toggleEl = this.listEl.createEl("button", {
					cls: "pi-project-hidden-toggle",
					attr: { type: "button" },
					text: this.showHidden ? `Hide ${hidden.length} hidden projects` : `Show ${hidden.length} hidden projects`,
				});
				toggleEl.addEventListener("click", (evt) => {
					evt.stopPropagation();
					this.showHidden = !this.showHidden;
					this.buildList();
				});
				if (this.showHidden) {
					for (const option of hidden) appendProjectRow(option);
				}
			}
		}

		this.rows = rows;
		this.selected = Math.min(this.selected, Math.max(0, this.rows.length - 1));
		this.syncSelection();
	}

	private syncSelection(): void {
		this.rows.forEach((row, i) => {
			row.el.toggleClass("is-selected", i === this.selected);
		});
		this.rows[this.selected]?.el.scrollIntoView({ block: "nearest" });
	}

	private activateAction(action: ItemAction): void {
		this.close();
		if (action.kind === "all") {
			void this.host.selectProject(null);
		} else if (action.kind === "project") {
			void this.host.selectProject(action.option.key);
		} else if (action.kind === "create") {
			this.host.createProject(action.name);
		}
	}

	private onKey(evt: KeyboardEvent): void {
		if (evt.key === "Escape") {
			evt.preventDefault();
			evt.stopPropagation();
			this.close();
			this.anchor.focus();
		} else if (evt.key === "ArrowDown" || evt.key === "ArrowUp") {
			evt.preventDefault();
			if (!this.rows.length) return;
			this.selected = (this.selected + (evt.key === "ArrowDown" ? 1 : -1) + this.rows.length) % this.rows.length;
			this.syncSelection();
		} else if (evt.key === "Enter" && !evt.isComposing) {
			evt.preventDefault();
			const row = this.rows[this.selected];
			if (row) this.activateAction(row.action);
		}
	}
}
