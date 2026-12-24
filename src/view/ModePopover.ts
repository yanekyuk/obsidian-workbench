import { prepareFuzzySearch, setIcon } from "obsidian";
import {
	cloneTabModeState,
	effectiveVaultDefaults,
	isSkillActiveInState,
	isSkillSelectedInState,
	modeStatesEqual,
	packHasLayer,
	packMatchesBackend,
	setTabMode,
	togglePackInState,
	toggleSkillInState,
	visibleSkillsForBackend,
	type ModeDefaults,
	type PackCatalog,
	type PackDefinition,
	type PackSkillMeta,
	type SkillProvenance,
	type TabModeState,
} from "../modes";
import type { AgentBackend } from "../rpc/AgentClient";
import type { SkillProposal } from "../skillEvolution";

export interface ModePopoverProjectContext {
	projectKey: string;
	projectLabel: string;
	labels: string[];
	baseState: TabModeState;
	provenance: Map<string, SkillProvenance>;
}

export interface ModePopoverHost {
	catalog: () => PackCatalog;
	backend: () => AgentBackend;
	state: () => TabModeState;
	vaultDefaults: () => ModeDefaults | null;
	projectContext: () => ModePopoverProjectContext | null;
	refreshCatalog: () => Promise<PackCatalog>;
	pendingProposals?: () => Promise<SkillProposal[]>;
	onApplyProposal?: (proposalId: string) => Promise<void>;
	onDismissProposal?: (proposalId: string) => Promise<void>;
	onOpenSkillStudio?: () => void;
	onChange?: (next: TabModeState) => void;
	onCommit: (next: TabModeState) => void;
	onSaveDefault: (defaults: ModeDefaults) => Promise<void>;
	onSaveToProject?: (next: TabModeState) => Promise<void>;
	onResetToProject?: () => TabModeState;
	onEditProjectLabels?: () => void;
}

/**
 * Searchable, toggleable Skill & Mode Picker anchored above the composer bar.
 * - Top: Functional | Opinionated segmented switch + project label context + instant fuzzy search.
 * - Body: Domain packs with per-skill F/O layer badges and label/project/tab provenance, or flat search results.
 * - Footer: Contextual "Save to project" / "Reset" (or "Set as default" when unscoped).
 */
export class ModePopover {
	private el: HTMLElement;
	private openState = false;
	private draft: TabModeState | null = null;
	private initial: TabModeState | null = null;
	private query = "";
	private searchEl: HTMLInputElement | null = null;
	private bodyEl: HTMLElement | null = null;
	private footerEl: HTMLElement | null = null;
	private headerEl: HTMLElement | null = null;
	private expandedPacks = new Set<string>();
	private showBaseline = false;
	private showArchived = false;
	private proposals: SkillProposal[] = [];
	private onOutside: ((evt: MouseEvent) => void) | null = null;
	private onKey: ((evt: KeyboardEvent) => void) | null = null;

	constructor(
		parent: HTMLElement,
		private anchor: HTMLElement,
		private host: ModePopoverHost,
	) {
		this.el = parent.createDiv({ cls: "pi-mode-popover suggestion-container" });
		this.el.hide();
	}

	get isOpen(): boolean {
		return this.openState;
	}

	toggle(): void {
		if (this.openState) this.close();
		else void this.open();
	}

	async open(): Promise<void> {
		if (this.openState) return;
		this.openState = true;
		this.initial = cloneTabModeState(this.host.state());
		this.draft = cloneTabModeState(this.initial);
		this.query = "";
		this.expandedPacks.clear();
		this.showBaseline = false;
		this.showArchived = false;

		// Auto-expand packs that have partial or explicitly enabled individual skills so active state is immediately clear.
		const catalog = this.host.catalog();
		const backend = this.host.backend();
		for (const pack of catalog.packs) {
			if (pack.baseline || pack.archived || !packMatchesBackend(pack, backend)) continue;
			const skills = visibleSkillsForBackend(pack, backend);
			const selectedCount = skills.filter((s) => isSkillSelectedInState(pack, s, this.draft!)).length;
			if (selectedCount > 0 && selectedCount < skills.length) {
				this.expandedPacks.add(pack.id);
			}
		}

		this.buildShell();
		this.renderDynamic();
		this.el.show();
		window.setTimeout(() => this.searchEl?.focus(), 0);

		// Refresh catalog & pending skill proposals lazily in case packs/proposals updated on disk.
		void this.host.refreshCatalog().then(() => {
			if (this.openState) this.renderDynamic();
		});
		if (this.host.pendingProposals) {
			void this.host.pendingProposals().then((list) => {
				this.proposals = list;
				if (this.openState) this.renderDynamic();
			});
		}

		this.onOutside = (evt: MouseEvent) => {
			const target = evt.target as Node | null;
			if (!target) return;
			if (this.el.contains(target) || this.anchor.contains(target)) return;
			this.close();
		};
		this.onKey = (evt: KeyboardEvent) => {
			if (evt.key === "Escape") {
				evt.preventDefault();
				evt.stopPropagation();
				if (this.query && this.searchEl) {
					this.query = "";
					this.searchEl.value = "";
					this.renderDynamic();
				} else {
					this.close();
				}
			}
		};
		window.setTimeout(() => {
			if (!this.openState) return;
			if (this.onOutside) document.addEventListener("mousedown", this.onOutside, true);
			if (this.onKey) document.addEventListener("keydown", this.onKey, true);
		}, 0);
	}

	close(commit = true, opts?: { skipCommit?: boolean }): void {
		if (!this.openState) return;
		this.openState = false;
		this.el.hide();
		if (this.onOutside) {
			document.removeEventListener("mousedown", this.onOutside, true);
			this.onOutside = null;
		}
		if (this.onKey) {
			document.removeEventListener("keydown", this.onKey, true);
			this.onKey = null;
		}
		const draft = this.draft;
		const initial = this.initial;
		this.draft = null;
		this.initial = null;
		if (commit && !opts?.skipCommit && draft && initial && !modeStatesEqual(draft, initial)) {
			this.host.onCommit(draft);
		}
	}

	destroy(): void {
		this.close(false);
		this.el.remove();
	}

	private applyDraft(next: TabModeState): void {
		this.draft = next;
		this.host.onChange?.(cloneTabModeState(next));
		this.renderDynamic();
	}

	private buildShell(): void {
		this.el.empty();
		this.headerEl = this.el.createDiv({ cls: "pi-mode-header-wrap" });

		const searchWrap = this.el.createDiv({ cls: "pi-mode-search-wrap" });
		setIcon(searchWrap.createSpan({ cls: "pi-icon" }), "search");
		this.searchEl = searchWrap.createEl("input", {
			type: "search",
			cls: "pi-mode-search",
			attr: { placeholder: "Search skills or domain packs…" },
		});
		this.searchEl.value = this.query;
		this.searchEl.addEventListener("input", () => {
			this.query = this.searchEl?.value.trim() ?? "";
			this.renderDynamic();
		});

		this.bodyEl = this.el.createDiv({ cls: "pi-mode-body" });
		this.footerEl = this.el.createDiv({ cls: "pi-mode-footer-wrap" });
	}

	private renderDynamic(): void {
		const draft = this.draft;
		if (!draft || !this.headerEl || !this.bodyEl || !this.footerEl) return;
		const catalog = this.host.catalog();
		const backend = this.host.backend();
		const projCtx = this.host.projectContext();

		// 1. Header: Functional | Opinionated switch + project badge/labels
		this.headerEl.empty();
		const header = this.headerEl.createDiv({ cls: "pi-mode-header" });
		const seg = header.createDiv({ cls: "pi-mode-seg", attr: { role: "radiogroup", "aria-label": "Agent mode" } });
		const makeSegBtn = (mode: "functional" | "opinionated", text: string, title: string) => {
			const btn = seg.createEl("button", {
				cls: `pi-mode-seg-btn${draft.mode === mode ? " is-active" : ""}`,
				text,
				attr: { type: "button", role: "radio", "aria-checked": String(draft.mode === mode), "aria-label": title },
			});
			btn.addEventListener("click", () => {
				const skipFallback = Boolean(projCtx);
				this.applyDraft(setTabMode(draft, mode, catalog, this.host.vaultDefaults(), { skipFallback }));
			});
		};
		makeSegBtn("functional", "Agnostic", "Agnostic mode — purely functional tools & workflows");
		makeSegBtn("opinionated", "Opinionated", "Opinionated mode — adds contentful ideas, taste, choices & rules");

		if (projCtx) {
			const ctxRow = this.headerEl.createDiv({ cls: "pi-mode-proj-ctx" });
			const left = ctxRow.createDiv({ cls: "pi-mode-proj-ctx-left" });
			setIcon(left.createSpan({ cls: "pi-icon" }), "folder");
			left.createSpan({ cls: "pi-mode-proj-name", text: projCtx.projectLabel });
			if (projCtx.labels.length) {
				const chips = left.createSpan({ cls: "pi-mode-proj-labels" });
				for (const l of projCtx.labels.slice(0, 4)) {
					chips.createSpan({ cls: "pi-label-chip is-compact", text: l });
				}
				if (projCtx.labels.length > 4) {
					chips.createSpan({ cls: "pi-mode-meta", text: `+${projCtx.labels.length - 4}` });
				}
			}
			if (this.host.onEditProjectLabels) {
				const editBtn = ctxRow.createEl("button", {
					cls: "pi-mode-inline-btn",
					text: "Labels",
					attr: { type: "button", "aria-label": `Edit labels for ${projCtx.projectLabel}` },
				});
				editBtn.addEventListener("click", () => {
					this.close();
					this.host.onEditProjectLabels?.();
				});
			}
		}

		// 2. Body: flat fuzzy search results OR grouped domain packs
		this.bodyEl.empty();
		const matchingPacks = catalog.packs.filter((p) => !p.baseline && packMatchesBackend(p, backend));

		if (!matchingPacks.length && !catalog.baselineSkills.length) {
			this.bodyEl.createDiv({
				cls: "pi-mode-empty",
				text: "No skill packs found in .agents/packs/. Add domain pack folders to toggle skills here.",
			});
			this.footerEl.empty();
			return;
		}

		if (this.query) {
			this.renderSearchResults(this.bodyEl, this.query, catalog, matchingPacks, draft, backend, projCtx);
		} else {
			this.renderPendingProposals(this.bodyEl);
			this.renderDomainGroups(this.bodyEl, catalog, matchingPacks, draft, backend, projCtx);
		}

		// 3. Contextual footer
		this.footerEl.empty();
		const footer = this.footerEl.createDiv({ cls: "pi-mode-footer" });
		let hasFooterContent = false;
		if (this.host.onOpenSkillStudio) {
			hasFooterContent = true;
			const addBtn = footer.createEl("button", {
				cls: "pi-mode-default-btn",
				text: "+ New / Find skill",
				attr: { type: "button", "aria-label": "Create a new skill or search the internet for skills" },
			});
			addBtn.addEventListener("click", () => {
				this.close();
				this.host.onOpenSkillStudio?.();
			});
		}
		if (projCtx) {
			const differsFromProject = !modeStatesEqual(draft, projCtx.baseState);
			if (differsFromProject) {
				hasFooterContent = true;
				const actions = footer.createDiv({ cls: "pi-mode-footer-actions" });
				if (this.host.onResetToProject) {
					const resetBtn = actions.createEl("button", {
						cls: "pi-mode-default-btn",
						text: "Reset",
						attr: { type: "button" },
					});
					resetBtn.addEventListener("click", () => {
						const reset = this.host.onResetToProject?.();
						if (reset) this.applyDraft(cloneTabModeState(reset));
					});
				}
				if (this.host.onSaveToProject) {
					const saveProjBtn = actions.createEl("button", {
						cls: "pi-mode-default-btn is-primary",
						text: "Save to project",
						attr: { type: "button" },
					});
					saveProjBtn.addEventListener("click", () => {
						const snapshot = cloneTabModeState(draft);
						void this.host.onSaveToProject?.(snapshot).then(() => {
							if (this.openState) this.renderDynamic();
						});
					});
				}
			}
		} else {
			const effectiveDefault = effectiveVaultDefaults(catalog, this.host.vaultDefaults());
			const differsFromDefault = !modeStatesEqual(draft, effectiveDefault);
			if (differsFromDefault) {
				hasFooterContent = true;
				const saveBtn = footer.createEl("button", {
					cls: "pi-mode-default-btn",
					text: "Set as default",
					attr: { type: "button" },
				});
				saveBtn.addEventListener("click", () => {
					const nextDefaults: ModeDefaults = {
						mode: draft.mode,
						enabledPacks: [...draft.enabledPacks],
						disabledSkills: { ...draft.disabledSkills },
						...(draft.enabledSkills?.length ? { enabledSkills: [...draft.enabledSkills] } : {}),
						...(draft.excludedSkills?.length ? { excludedSkills: [...draft.excludedSkills] } : {}),
					};
					void this.host.onSaveDefault(nextDefaults).then(() => {
						if (this.openState) this.renderDynamic();
					});
				});
			}
		}
		if (!hasFooterContent) this.footerEl.empty();
	}

	private renderPendingProposals(container: HTMLElement): void {
		if (!this.proposals.length) return;
		container.createDiv({ cls: "pi-mode-section-label", text: `Suggested skill updates (${this.proposals.length})` });
		const wrap = container.createDiv({ cls: "pi-mode-proposals" });
		for (const prop of this.proposals.slice(0, 4)) {
			const row = wrap.createDiv({
				cls: "pi-mode-proposal-row",
				attr: { "aria-label": prop.rationale },
			});
			const info = row.createDiv({ cls: "pi-mode-proposal-info" });
			const titleLine = info.createDiv({ cls: "pi-mode-proposal-title" });
			titleLine.createSpan({ text: prop.skillName });
			titleLine.createSpan({
				cls: `pi-mode-layer-tag is-${prop.layer}`,
				text: prop.layer === "opinionated" ? "O" : "A",
			});
			info.createDiv({ cls: "pi-mode-proposal-meta", text: `${prop.action} · ${prop.packId}` });
			const acts = row.createDiv({ cls: "pi-mode-proposal-actions" });
			if (this.host.onApplyProposal) {
				const applyLabel = prop.action === "search-web" ? "Search" : prop.action === "create" ? "Create" : "Assign";
				const applyBtn = acts.createEl("button", {
					cls: "pi-mode-inline-btn",
					text: applyLabel,
					attr: { type: "button" },
				});
				applyBtn.addEventListener("click", () => {
					applyBtn.disabled = true;
					void this.host.onApplyProposal?.(prop.id).then(async () => {
						this.proposals = this.host.pendingProposals ? await this.host.pendingProposals() : [];
						await this.host.refreshCatalog();
						if (this.openState) this.renderDynamic();
					});
				});
			}
			if (this.host.onDismissProposal) {
				const dismissBtn = acts.createEl("button", {
					cls: "clickable-icon pi-mode-proposal-dismiss",
					attr: { type: "button", "aria-label": "Dismiss suggestion" },
				});
				setIcon(dismissBtn, "x");
				dismissBtn.addEventListener("click", () => {
					void this.host.onDismissProposal?.(prop.id).then(async () => {
						this.proposals = this.host.pendingProposals ? await this.host.pendingProposals() : [];
						if (this.openState) this.renderDynamic();
					});
				});
			}
		}
	}

	private renderSearchResults(
		container: HTMLElement,
		query: string,
		catalog: PackCatalog,
		matchingPacks: PackDefinition[],
		draft: TabModeState,
		backend: AgentBackend,
		projCtx: ModePopoverProjectContext | null,
	): void {
		const match = prepareFuzzySearch(query);
		type Hit = { pack: PackDefinition | null; skill: PackSkillMeta; score: number };
		const hits: Hit[] = [];

		for (const pack of matchingPacks) {
			for (const skill of visibleSkillsForBackend(pack, backend)) {
				const haystack = [skill.name, pack.label, pack.id, skill.layer, skill.description].join(" ");
				const score = match(haystack)?.score;
				if (score !== undefined) hits.push({ pack, skill, score });
			}
		}
		for (const baseSkill of catalog.baselineSkills) {
			const haystack = [baseSkill.name, "baseline", "always", baseSkill.description].join(" ");
			const score = match(haystack)?.score;
			if (score !== undefined) hits.push({ pack: null, skill: baseSkill, score });
		}

		hits.sort((a, b) => b.score - a.score);
		if (!hits.length) {
			container.createDiv({ cls: "pi-mode-empty", text: `No skills match "${query}".` });
			return;
		}

		for (const hit of hits.slice(0, 40)) {
			if (!hit.pack) {
				this.renderBaselineSkillRow(container, hit.skill);
			} else {
				this.renderSkillRow(container, hit.pack, hit.skill, draft, catalog, backend, projCtx, true);
			}
		}
	}

	private renderDomainGroups(
		container: HTMLElement,
		catalog: PackCatalog,
		matchingPacks: PackDefinition[],
		draft: TabModeState,
		backend: AgentBackend,
		projCtx: ModePopoverProjectContext | null,
	): void {
		const activePacks: PackDefinition[] = [];
		const inactivePacks: PackDefinition[] = [];
		const archivedPacks: PackDefinition[] = [];

		for (const pack of matchingPacks) {
			if (pack.archived) {
				archivedPacks.push(pack);
				continue;
			}
			const skills = visibleSkillsForBackend(pack, backend);
			const anySelected =
				draft.enabledPacks.includes(pack.id) ||
				skills.some((s) => isSkillSelectedInState(pack, s, draft));
			if (anySelected) activePacks.push(pack);
			else inactivePacks.push(pack);
		}

		if (activePacks.length) {
			container.createDiv({
				cls: "pi-mode-section-label",
				text: projCtx ? "Active for this project" : "Active",
			});
			for (const pack of activePacks) {
				this.renderPackRow(container, pack, draft, catalog, backend, projCtx);
			}
		}

		if (inactivePacks.length) {
			container.createDiv({ cls: "pi-mode-section-label", text: activePacks.length ? "More domains" : "Domains" });
			for (const pack of inactivePacks) {
				this.renderPackRow(container, pack, draft, catalog, backend, projCtx);
			}
		}

		if (catalog.baselineSkills.length) {
			const baseToggle = container.createEl("button", {
				cls: "pi-mode-archive-toggle",
				attr: { type: "button", "aria-expanded": String(this.showBaseline) },
			});
			setIcon(baseToggle.createSpan({ cls: "pi-mode-chevron" }), this.showBaseline ? "chevron-down" : "chevron-right");
			baseToggle.createSpan({ text: `Baseline always-on (${catalog.baselineSkills.length})` });
			baseToggle.addEventListener("click", () => {
				this.showBaseline = !this.showBaseline;
				this.renderDynamic();
			});
			if (this.showBaseline) {
				const list = container.createDiv({ cls: "pi-mode-skills" });
				for (const s of catalog.baselineSkills) this.renderBaselineSkillRow(list, s);
			}
		}

		if (archivedPacks.length) {
			const totalArchived = archivedPacks.reduce((sum, p) => sum + visibleSkillsForBackend(p, backend).length, 0);
			const toggleBtn = container.createEl("button", {
				cls: "pi-mode-archive-toggle",
				attr: { type: "button", "aria-expanded": String(this.showArchived) },
			});
			setIcon(toggleBtn.createSpan({ cls: "pi-mode-chevron" }), this.showArchived ? "chevron-down" : "chevron-right");
			toggleBtn.createSpan({ text: `Archived (${totalArchived || archivedPacks.length})` });
			toggleBtn.addEventListener("click", () => {
				this.showArchived = !this.showArchived;
				this.renderDynamic();
			});
			if (this.showArchived) {
				for (const pack of archivedPacks) {
					this.renderPackRow(container, pack, draft, catalog, backend, projCtx);
				}
			}
		}
	}

	private renderPackRow(
		container: HTMLElement,
		pack: PackDefinition,
		draft: TabModeState,
		catalog: PackCatalog,
		backend: AgentBackend,
		projCtx: ModePopoverProjectContext | null,
	): void {
		const skills = visibleSkillsForBackend(pack, backend);
		const selectedSkills = skills.filter((s) => isSkillSelectedInState(pack, s, draft));
		const activeSkills = skills.filter((s) => isSkillActiveInState(pack, s, draft));
		const hasRules = Boolean(pack.rulesContent || pack.stance);
		const pureOpinionated = packHasLayer(pack, "opinionated") && !packHasLayer(pack, "functional");
		const rulesActive = draft.mode === "opinionated" && hasRules && (draft.enabledPacks.includes(pack.id) || activeSkills.some((s) => s.layer === "opinionated"));
		const anyActive = activeSkills.length > 0 || rulesActive;
		const allSelected = skills.length > 0 ? selectedSkills.length === skills.length : draft.enabledPacks.includes(pack.id);
		const partial = !allSelected && (selectedSkills.length > 0 || rulesActive);
		const dimmed = pureOpinionated && draft.mode !== "opinionated";

		const row = container.createDiv({
			cls: `pi-mode-row${dimmed ? " is-dimmed" : ""}${anyActive ? " is-active" : ""}`,
			attr: pack.description ? { "aria-label": pack.description } : undefined,
		});

		const cb = row.createEl("input", {
			cls: "pi-mode-check",
			attr: { type: "checkbox", "aria-label": pack.label },
		});
		cb.checked = pureOpinionated ? anyActive : allSelected || anyActive;
		cb.indeterminate = partial;
		cb.addEventListener("change", () => {
			this.applyDraft(togglePackInState(draft, pack.id, catalog, cb.checked));
		});

		const labelBtn = row.createEl("button", {
			cls: "pi-mode-row-label",
			text: pack.label,
			attr: { type: "button" },
		});
		labelBtn.addEventListener("click", () => {
			if (this.expandedPacks.has(pack.id)) this.expandedPacks.delete(pack.id);
			else this.expandedPacks.add(pack.id);
			this.renderDynamic();
		});

		const metaParts: string[] = [];
		if (skills.length) {
			metaParts.push(activeSkills.length > 0 && activeSkills.length < skills.length ? `${activeSkills.length}/${skills.length}` : String(skills.length));
		}
		if (hasRules) metaParts.push("+rules");
		if (metaParts.length) {
			row.createSpan({ cls: "pi-mode-meta", text: metaParts.join(" · ") });
		}

		if (skills.length) {
			const expanded = this.expandedPacks.has(pack.id);
			const expandBtn = row.createEl("button", {
				cls: "pi-mode-expand clickable-icon",
				attr: {
					type: "button",
					"aria-label": expanded ? `Collapse ${pack.label}` : `Expand ${pack.label}`,
					"aria-expanded": String(expanded),
				},
			});
			setIcon(expandBtn, expanded ? "chevron-down" : "chevron-right");
			expandBtn.addEventListener("click", (evt) => {
				evt.stopPropagation();
				if (expanded) this.expandedPacks.delete(pack.id);
				else this.expandedPacks.add(pack.id);
				this.renderDynamic();
			});

			if (expanded) {
				const list = container.createDiv({ cls: "pi-mode-skills" });
				for (const skill of skills) {
					this.renderSkillRow(list, pack, skill, draft, catalog, backend, projCtx, false);
				}
			}
		}
	}

	private renderSkillRow(
		container: HTMLElement,
		pack: PackDefinition,
		skill: PackSkillMeta,
		draft: TabModeState,
		catalog: PackCatalog,
		backend: AgentBackend,
		projCtx: ModePopoverProjectContext | null,
		showPackName: boolean,
	): void {
		const selected = isSkillSelectedInState(pack, skill, draft);
		const active = isSkillActiveInState(pack, skill, draft);
		const gatedByMode = selected && !active && skill.layer === "opinionated";

		const sRow = container.createDiv({
			cls: `pi-mode-skill-row${gatedByMode ? " is-dimmed" : ""}${active ? " is-active" : ""}`,
			attr: skill.description ? { "aria-label": skill.description } : undefined,
		});
		const sCb = sRow.createEl("input", {
			cls: "pi-mode-check",
			attr: { type: "checkbox", "aria-label": skill.name },
		});
		sCb.checked = active;
		sCb.indeterminate = gatedByMode;
		sCb.addEventListener("change", () => {
			this.applyDraft(toggleSkillInState(draft, pack.id, skill.name, catalog, backend, sCb.checked));
		});

		const nameWrap = sRow.createDiv({ cls: "pi-mode-skill-main" });
		const sLabel = nameWrap.createEl("button", {
			cls: "pi-mode-skill-label",
			text: skill.name,
			attr: { type: "button" },
		});
		sLabel.addEventListener("click", () => {
			this.applyDraft(toggleSkillInState(draft, pack.id, skill.name, catalog, backend));
		});
		if (showPackName) {
			nameWrap.createSpan({ cls: "pi-mode-skill-domain", text: pack.label });
		}

		// Layer pill: A (agnostic / purely functional) or O (opinionated / ideas & choices)
		sRow.createSpan({
			cls: `pi-mode-layer-tag is-${skill.layer}`,
			text: skill.layer === "opinionated" ? "O" : "A",
			attr: {
				"aria-label":
					skill.layer === "opinionated"
						? gatedByMode
							? "Opinionated skill (active when Opinionated mode is on)"
							: "Opinionated skill (ideas, taste, choices)"
						: "Agnostic skill (purely functional)",
			},
		});

		// Provenance badge
		if (projCtx) {
			const baseOn = isSkillSelectedInState(pack, skill, projCtx.baseState);
			const prov = projCtx.provenance.get(skill.name);
			if (selected !== baseOn) {
				sRow.createSpan({ cls: "pi-mode-prov is-tab", text: "tab" });
			} else if (selected && prov?.source === "label" && prov.labels.length) {
				sRow.createSpan({
					cls: "pi-mode-prov is-label",
					text: prov.labels[0],
					attr: { "aria-label": `Inherited from label: ${prov.labels.join(", ")}` },
				});
			} else if (selected && prov?.source === "project") {
				sRow.createSpan({ cls: "pi-mode-prov is-project", text: "project" });
			}
		}

		if (skill.backends?.length === 1) {
			sRow.createSpan({
				cls: "pi-mode-backend-tag",
				text: skill.backends[0] === "pi" ? "Pi" : "Agy",
			});
		}
	}

	private renderBaselineSkillRow(container: HTMLElement, skill: PackSkillMeta): void {
		const sRow = container.createDiv({
			cls: "pi-mode-skill-row is-baseline",
			attr: skill.description ? { "aria-label": skill.description } : undefined,
		});
		const sCb = sRow.createEl("input", {
			cls: "pi-mode-check",
			attr: { type: "checkbox", disabled: "true", "aria-label": `${skill.name} (always-on baseline)` },
		});
		sCb.checked = true;
		const nameWrap = sRow.createDiv({ cls: "pi-mode-skill-main" });
		nameWrap.createSpan({ cls: "pi-mode-skill-label", text: skill.name });
		sRow.createSpan({ cls: "pi-mode-prov is-baseline", text: "baseline" });
	}
}
