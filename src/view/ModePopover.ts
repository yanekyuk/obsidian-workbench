import { setIcon } from "obsidian";
import {
	cloneTabModeState,
	effectiveVaultDefaults,
	modeStatesEqual,
	packMatchesBackend,
	setTabMode,
	togglePackInState,
	toggleSkillInState,
	visibleSkillsForBackend,
	type ModeDefaults,
	type PackCatalog,
	type PackDefinition,
	type TabModeState,
} from "../modes";
import type { AgentBackend } from "../rpc/AgentClient";

export interface ModePopoverHost {
	catalog: () => PackCatalog;
	backend: () => AgentBackend;
	state: () => TabModeState;
	vaultDefaults: () => ModeDefaults | null;
	projectHasDefaults: () => boolean;
	refreshCatalog: () => Promise<PackCatalog>;
	onChange?: (next: TabModeState) => void;
	onCommit: (next: TabModeState) => void;
	onSaveDefault: (defaults: ModeDefaults) => Promise<void>;
}

/**
 * Calm, progressive-disclosure popover anchored above the composer bar.
 * Edits stage inside a local draft and commit in one batch when the popover closes,
 * avoiding repeated agent restarts while toggling multiple checkboxes.
 */
export class ModePopover {
	private el: HTMLElement;
	private openState = false;
	private draft: TabModeState | null = null;
	private initial: TabModeState | null = null;
	private expandedPacks = new Set<string>();
	private showArchived = false;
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
		this.expandedPacks.clear();
		this.showArchived = false;
		this.render();
		this.el.show();

		// Refresh catalog lazily in case packs were added/edited on disk.
		void this.host.refreshCatalog().then(() => {
			if (this.openState) this.render();
		});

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
				this.close();
			}
		};
		// Defer listener attach so the opening click doesn't immediately close it.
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

	private applyDraft(next: TabModeState): void {
		this.draft = next;
		this.host.onChange?.(cloneTabModeState(next));
		this.render();
	}

	destroy(): void {
		this.close(false);
		this.el.remove();
	}

	private render(): void {
		const draft = this.draft;
		if (!draft) return;
		const catalog = this.host.catalog();
		const backend = this.host.backend();
		this.el.empty();

		// 1. Minimal header: compact Functional | Opinionated segmented toggle.
		const header = this.el.createDiv({ cls: "pi-mode-header" });
		const seg = header.createDiv({ cls: "pi-mode-seg", attr: { role: "radiogroup", "aria-label": "Agent mode" } });
		const makeSegBtn = (mode: "functional" | "opinionated", text: string) => {
			const btn = seg.createEl("button", {
				cls: `pi-mode-seg-btn${draft.mode === mode ? " is-active" : ""}`,
				text,
				attr: { type: "button", role: "radio", "aria-checked": String(draft.mode === mode) },
			});
			btn.addEventListener("click", () => {
				this.applyDraft(setTabMode(draft, mode, catalog, this.host.vaultDefaults()));
			});
		};
		makeSegBtn("functional", "Functional");
		makeSegBtn("opinionated", "Opinionated");

		// 2. Packs list split cleanly into Tools vs. Opinionated.
		const matchingPacks = catalog.packs.filter((p) => !p.baseline && packMatchesBackend(p, backend));
		const toolPacks = matchingPacks.filter((p) => !p.archived && p.kind === "functional");
		const opinionatedPacks = matchingPacks.filter((p) => !p.archived && p.kind === "opinionated");
		const archivedPacks = matchingPacks.filter((p) => p.archived);

		if (!matchingPacks.length) {
			this.el.createDiv({
				cls: "pi-mode-empty",
				text: "No packs found in .agents/packs/. Add a pack folder with skills/ or rules/AGENTS.md to toggle categories here.",
			});
			return;
		}

		const body = this.el.createDiv({ cls: "pi-mode-body" });
		if (toolPacks.length) {
			body.createDiv({ cls: "pi-mode-section-label", text: "Tools" });
			for (const pack of toolPacks) this.renderPackRow(body, pack, draft, catalog, backend, false);
		}
		if (opinionatedPacks.length) {
			const dimmed = draft.mode !== "opinionated";
			body.createDiv({ cls: `pi-mode-section-label${dimmed ? " is-dimmed" : ""}`, text: "Opinionated" });
			for (const pack of opinionatedPacks) this.renderPackRow(body, pack, draft, catalog, backend, dimmed);
		}

		// 3. Tucked Archived disclosure link.
		if (archivedPacks.length) {
			const totalArchivedSkills = archivedPacks.reduce(
				(sum, p) => sum + visibleSkillsForBackend(p, backend).length,
				0,
			);
			const toggleBtn = body.createEl("button", {
				cls: "pi-mode-archive-toggle",
				attr: { type: "button", "aria-expanded": String(this.showArchived) },
			});
			setIcon(toggleBtn.createSpan({ cls: "pi-mode-chevron" }), this.showArchived ? "chevron-down" : "chevron-right");
			toggleBtn.createSpan({ text: `Archived (${totalArchivedSkills || archivedPacks.length})` });
			toggleBtn.addEventListener("click", () => {
				this.showArchived = !this.showArchived;
				this.render();
			});
			if (this.showArchived) {
				for (const pack of archivedPacks) {
					const dimmed = pack.kind === "opinionated" && draft.mode !== "opinionated";
					this.renderPackRow(body, pack, draft, catalog, backend, dimmed);
				}
			}
		}

		// 4. Contextual footer: only shown when tab differs from vault default or project sets defaults.
		const effectiveDefault = effectiveVaultDefaults(catalog, this.host.vaultDefaults());
		const differsFromDefault = !modeStatesEqual(draft, effectiveDefault);
		const hasProjectNote = this.host.projectHasDefaults();
		if (differsFromDefault || hasProjectNote) {
			const footer = this.el.createDiv({ cls: "pi-mode-footer" });
			if (hasProjectNote) {
				footer.createSpan({ cls: "pi-mode-hint", text: draft.manualOverride ? "Overriding project" : "Project default" });
			} else {
				footer.createSpan();
			}
			if (differsFromDefault) {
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
					};
					void this.host.onSaveDefault(nextDefaults).then(() => {
						if (this.openState) this.render();
					});
				});
			}
		}
	}

	private renderPackRow(
		container: HTMLElement,
		pack: PackDefinition,
		draft: TabModeState,
		catalog: PackCatalog,
		backend: AgentBackend,
		dimmed: boolean,
	): void {
		const skills = visibleSkillsForBackend(pack, backend);
		const selected = draft.enabledPacks.includes(pack.id);
		const active = pack.kind === "opinionated" ? draft.mode === "opinionated" && selected : selected;
		const disabledSet = new Set(draft.disabledSkills[pack.id] ?? []);
		const enabledSkillCount = skills.filter((s) => !disabledSet.has(s.name)).length;
		const partial = active && skills.length > 0 && enabledSkillCount > 0 && enabledSkillCount < skills.length;

		const row = container.createDiv({
			cls: `pi-mode-row${dimmed ? " is-dimmed" : ""}${active ? " is-active" : ""}`,
			attr: pack.description ? { "aria-label": pack.description } : undefined,
		});

		const cb = row.createEl("input", {
			cls: "pi-mode-check",
			attr: { type: "checkbox", "aria-label": pack.label },
		});
		cb.checked = active;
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
			this.applyDraft(togglePackInState(draft, pack.id, catalog));
		});

		const hasRules = Boolean(pack.rulesContent || pack.stance);
		const metaParts: string[] = [];
		if (skills.length) {
			metaParts.push(partial ? `${enabledSkillCount}/${skills.length}` : String(skills.length));
		}
		if (hasRules) metaParts.push("+rules");
		if (metaParts.length) {
			row.createSpan({ cls: "pi-mode-meta", text: metaParts.join(" · ") });
		}

		if (skills.length) {
			const expanded = this.expandedPacks.has(pack.id);
			const expandBtn = row.createEl("button", {
				cls: "pi-mode-expand clickable-icon",
				attr: { type: "button", "aria-label": expanded ? `Collapse ${pack.label}` : `Expand ${pack.label}`, "aria-expanded": String(expanded) },
			});
			setIcon(expandBtn, expanded ? "chevron-down" : "chevron-right");
			expandBtn.addEventListener("click", (evt) => {
				evt.stopPropagation();
				if (expanded) this.expandedPacks.delete(pack.id);
				else this.expandedPacks.add(pack.id);
				this.render();
			});

			if (expanded) {
				const list = container.createDiv({ cls: "pi-mode-skills" });
				for (const skill of skills) {
					const skillOn = active && !disabledSet.has(skill.name);
					const sRow = list.createDiv({
						cls: `pi-mode-skill-row${dimmed ? " is-dimmed" : ""}`,
						attr: skill.description ? { "aria-label": skill.description } : undefined,
					});
					const sCb = sRow.createEl("input", {
						cls: "pi-mode-check",
						attr: { type: "checkbox", "aria-label": skill.name },
					});
					sCb.checked = skillOn;
					sCb.addEventListener("change", () => {
						this.applyDraft(toggleSkillInState(draft, pack.id, skill.name, catalog, backend, sCb.checked));
					});
					const sLabel = sRow.createEl("button", {
						cls: "pi-mode-skill-name",
						text: skill.name,
						attr: { type: "button" },
					});
					sLabel.addEventListener("click", () => {
						this.applyDraft(toggleSkillInState(draft, pack.id, skill.name, catalog, backend));
					});
					if (skill.backends?.length === 1) {
						sRow.createSpan({
							cls: "pi-mode-backend-tag",
							text: skill.backends[0] === "acp" ? "Agy" : "Pi",
						});
					}
				}
			}
		}
	}
}
