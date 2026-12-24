import { prepareFuzzySearch, setIcon } from "obsidian";
import {
	NO_PROJECT_SCOPE,
	allKnownProjectLabels,
	canonicalProjectKey,
	sameProject,
	type ProjectCatalogConfig,
	type ProjectOption,
	type ProjectScopeSelection,
} from "../projectScope";
import type { ChatSession } from "./ChatSession";
import { renderStatus, summarize } from "./TabSwitcher";

export interface ProjectsNavigatorHost {
	projects(): ProjectOption[];
	catalog(): ProjectCatalogConfig;
	projectScope(): ProjectScopeSelection;
	tabs(): ChatSession[];
	selectScope(scope: ProjectScopeSelection): void | Promise<void>;
	unloadProject(project: string): void | Promise<void>;
	openProjectNote(project: ProjectOption): void;
	editProjectLabels(project: ProjectOption): void;
	manageLabelSkills(): void;
	createProject(initialName?: string): void;
	organizeProjects(): void;
}

/**
 * Dedicated Projects Navigator drawer:
 * - Search across loaded/unloaded projects, composable labels, "All projects", and "No project".
 * - Composable label filter chips (AND intersection) + Label -> Skill manager button.
 * - Pinned "All projects" and "No project" scope rows at the top.
 * - Flat single-row Loaded project cards (no nested chats) + collapsed Unloaded disclosure.
 */
export class ProjectsNavigator {
	readonly el: HTMLElement;
	private searchEl: HTMLInputElement;
	private labelsBarEl: HTMLElement;
	private listEl: HTMLElement;
	private footerEl: HTMLElement;

	private selectedLabels = new Set<string>();
	private showUnloaded = false;

	onClose: () => void = () => {};

	constructor(
		parent: HTMLElement,
		private host: ProjectsNavigatorHost,
	) {
		this.el = parent.createDiv({ cls: "pi-nav pi-projects-nav" });
		this.el.hide();

		const searchRow = this.el.createDiv({ cls: "pi-nav-search-row" });
		const searchWrap = searchRow.createDiv({ cls: "pi-nav-search-wrap" });
		setIcon(searchWrap.createSpan({ cls: "pi-icon" }), "search");
		this.searchEl = searchWrap.createEl("input", {
			type: "search",
			cls: "pi-nav-search",
			attr: { placeholder: "Search projects or labels…" },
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
			attr: { type: "button", "aria-label": "Close projects navigator" },
		});
		setIcon(closeBtn, "x");
		closeBtn.addEventListener("click", () => this.close());

		this.labelsBarEl = this.el.createDiv({ cls: "pi-nav-labels" });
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
		this.render();
		this.searchEl.focus();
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
		this.render();
	}

	private render(): void {
		const catalog = this.host.catalog();
		const allProjects = this.host.projects();
		const allTabs = this.host.tabs();
		const currentScope = this.host.projectScope();
		const query = this.searchEl.value.trim();

		this.renderLabelChips(catalog, allProjects);

		const tabsByProject = new Map<string, ChatSession[]>();
		const unassignedTabs: ChatSession[] = [];
		for (const tab of allTabs) {
			const proj = canonicalProjectKey(tab.project, catalog);
			if (!proj) {
				unassignedTabs.push(tab);
				continue;
			}
			let list = tabsByProject.get(proj);
			if (!list) tabsByProject.set(proj, (list = []));
			list.push(tab);
		}

		const matchesLabels = (option: ProjectOption): boolean => {
			if (this.selectedLabels.size === 0) return true;
			for (const wanted of this.selectedLabels) {
				if (!option.tags.includes(wanted)) return false;
			}
			return true;
		};

		this.listEl.empty();

		if (query) {
			this.renderSearchView(
				query,
				allProjects.filter(matchesLabels),
				allTabs,
				unassignedTabs,
				tabsByProject,
				currentScope,
				catalog,
			);
		} else {
			if (this.selectedLabels.size === 0) {
				const scopesWrap = this.listEl.createDiv({ cls: "pi-proj-scopes" });
				this.renderScopeRow(scopesWrap, {
					label: "All projects",
					icon: "layers",
					scope: null,
					active: currentScope === null,
					tabs: allTabs,
				});
				this.renderScopeRow(scopesWrap, {
					label: "No project",
					icon: "inbox",
					scope: NO_PROJECT_SCOPE,
					active: currentScope === NO_PROJECT_SCOPE,
					tabs: unassignedTabs,
				});
			}

			const loaded = allProjects.filter((p) => p.loaded && matchesLabels(p));
			const unloaded = allProjects.filter((p) => !p.loaded && !p.hidden && matchesLabels(p));
			const hidden = allProjects.filter((p) => !p.loaded && p.hidden && matchesLabels(p));

			if (loaded.length) {
				if (this.selectedLabels.size === 0) {
					this.listEl.createDiv({ cls: "pi-nav-section-label", text: "Projects" });
				}
				for (const proj of loaded) {
					const key = canonicalProjectKey(proj.key, catalog) ?? proj.key;
					const isCurrent =
						currentScope !== null &&
						currentScope !== NO_PROJECT_SCOPE &&
						sameProject(proj.key, currentScope, catalog);
					this.renderLoadedRow(this.listEl, proj, tabsByProject.get(key) ?? [], isCurrent);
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

	private renderScopeRow(
		container: HTMLElement,
		opts: { label: string; icon: string; scope: ProjectScopeSelection; active: boolean; tabs: ChatSession[] },
	): void {
		const attention = summarize(opts.tabs);
		const row = container.createDiv({ cls: `pi-proj-row is-scope${opts.active ? " is-current" : ""}` });
		if (attention && !opts.active) {
			const statusEl = row.createDiv({ cls: "pi-tab-status pi-nav-proj-icon" });
			renderStatus(statusEl, attention.status);
		} else {
			setIcon(row.createDiv({ cls: "pi-nav-proj-icon" }), opts.icon);
		}
		const main = row.createDiv({ cls: "pi-nav-proj-main" });
		const titleLine = main.createDiv({ cls: "pi-nav-proj-title-line" });
		titleLine.createSpan({ cls: "pi-nav-proj-name", text: opts.label });
		if (opts.tabs.length > 0) {
			titleLine.createSpan({ cls: "pi-project-count-pill", text: String(opts.tabs.length) });
		}
		row.addEventListener("click", () => {
			void Promise.resolve(this.host.selectScope(opts.scope)).then(() => {
				this.close();
			});
		});
	}

	private renderLoadedRow(
		container: HTMLElement,
		proj: ProjectOption,
		openTabs: ChatSession[],
		isCurrent: boolean,
	): void {
		const attention = summarize(openTabs);
		const row = container.createDiv({ cls: `pi-proj-row is-loaded${isCurrent ? " is-current" : ""}` });

		if (attention) {
			const statusEl = row.createDiv({ cls: "pi-tab-status pi-nav-proj-icon" });
			renderStatus(statusEl, attention.status);
		} else {
			setIcon(row.createDiv({ cls: "pi-nav-proj-icon" }), isCurrent ? "folder-open" : "folder");
		}

		const main = row.createDiv({ cls: "pi-nav-proj-main" });
		const titleLine = main.createDiv({ cls: "pi-nav-proj-title-line" });
		titleLine.createSpan({ cls: "pi-nav-proj-name", text: proj.label });
		if (openTabs.length > 0) {
			titleLine.createSpan({ cls: "pi-project-count-pill", text: String(openTabs.length) });
		}
		if (proj.tags.length) {
			const tagsRow = main.createDiv({ cls: "pi-nav-proj-tags" });
			for (const t of proj.tags) {
				tagsRow.createSpan({ cls: "pi-label-chip is-compact", text: t });
			}
		}

		const actions = row.createDiv({ cls: "pi-nav-proj-actions" });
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

		row.addEventListener("click", () => {
			void Promise.resolve(this.host.selectScope(proj.key)).then(() => {
				this.close();
			});
		});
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
			void Promise.resolve(this.host.selectScope(proj.key)).then(() => {
				this.close();
			});
		});
	}

	private renderSearchView(
		query: string,
		projects: ProjectOption[],
		allTabs: ChatSession[],
		unassignedTabs: ChatSession[],
		tabsByProject: Map<string, ChatSession[]>,
		currentScope: ProjectScopeSelection,
		catalog: ProjectCatalogConfig,
	): void {
		const match = prepareFuzzySearch(query);

		const matchAll = this.selectedLabels.size === 0 && match("All projects") !== null;
		const matchNone = this.selectedLabels.size === 0 && match("No project unassigned") !== null;
		if (matchAll || matchNone) {
			const scopesWrap = this.listEl.createDiv({ cls: "pi-proj-scopes" });
			if (matchAll) {
				this.renderScopeRow(scopesWrap, {
					label: "All projects",
					icon: "layers",
					scope: null,
					active: currentScope === null,
					tabs: allTabs,
				});
			}
			if (matchNone) {
				this.renderScopeRow(scopesWrap, {
					label: "No project",
					icon: "inbox",
					scope: NO_PROJECT_SCOPE,
					active: currentScope === NO_PROJECT_SCOPE,
					tabs: unassignedTabs,
				});
			}
		}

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
			for (const { p } of projHits.slice(0, 20)) {
				if (p.loaded) {
					const key = canonicalProjectKey(p.key, catalog) ?? p.key;
					const isCurrent =
						currentScope !== null &&
						currentScope !== NO_PROJECT_SCOPE &&
						sameProject(p.key, currentScope, catalog);
					this.renderLoadedRow(this.listEl, p, tabsByProject.get(key) ?? [], isCurrent);
				} else {
					this.renderUnloadedRow(this.listEl, p);
				}
			}
		}

		if (!matchAll && !matchNone && !projHits.length) {
			this.listEl.createDiv({ cls: "pi-nav-empty", text: `No projects match "${query}".` });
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
