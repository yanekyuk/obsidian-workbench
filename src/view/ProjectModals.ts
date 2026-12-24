import { Modal, Setting, setIcon, type App } from "obsidian";
import { effectiveLabelSkillMap, packHasLayer, type PackCatalog } from "../modes";
import {
	DEFAULT_PROJECT_FOLDERS,
	allKnownProjectLabels,
	normalizeLabelList,
	normalizeLabelSlug,
	type LabelSkillMapping,
	type ProjectCatalogConfig,
	type ProjectOption,
} from "../projectScope";
import type { AgentBackend } from "../rpc/AgentClient";

export interface CreateProjectResult {
	name: string;
	folder: string | null;
	labels: string[];
}

function summarizeInheritedSkills(
	labels: string[],
	packCatalog: PackCatalog,
	projectCatalog: ProjectCatalogConfig,
): string {
	const map = effectiveLabelSkillMap(packCatalog, projectCatalog);
	const func = new Set<string>();
	const opin = new Set<string>();
	for (const l of labels) {
		const rule = map[l];
		if (!rule) continue;
		for (const f of rule.functional) func.add(f);
		for (const o of rule.opinionated) opin.add(o);
	}
	const parts: string[] = [];
	if (func.size) parts.push(`Functional: ${[...func].join(", ")}`);
	if (opin.size) parts.push(`Opinionated: ${[...opin].join(", ")}`);
	return parts.length ? parts.join(" · ") : "Baseline skills only";
}

export function promptCreateProject(
	app: App,
	opts: {
		initialName?: string;
		existingLabels: string[];
		packCatalog: PackCatalog;
		projectCatalog: ProjectCatalogConfig;
		folders?: string[];
	},
): Promise<CreateProjectResult | null> {
	return new Promise((resolve) => {
		let result: CreateProjectResult | null = null;
		const modal = new Modal(app);
		modal.modalEl.addClass("pi-project-modal");
		modal.setTitle("New project");

		const folders = opts.folders ?? DEFAULT_PROJECT_FOLDERS;
		let name = (opts.initialName ?? "").trim();
		let folder: string | null = folders[0] ?? "Projects";
		const selected = new Set<string>();
		let customInput = "";

		let nameInputEl: HTMLInputElement | null = null;
		const chipsWrap = modal.contentEl.createDiv();
		const previewEl = modal.contentEl.createDiv({ cls: "pi-project-skill-preview" });

		// Rearrange so Name and Location appear before Labels
		chipsWrap.remove();
		previewEl.remove();

		const currentLabels = (): string[] =>
			normalizeLabelList([...selected, ...customInput.split(/[,\s]+/).map(normalizeLabelSlug).filter(Boolean)]);

		const refreshPreview = () => {
			const labels = currentLabels();
			previewEl.setText(`Auto skills: ${summarizeInheritedSkills(labels, opts.packCatalog, opts.projectCatalog)}`);
		};

		const submit = () => {
			const trimmed = name.trim();
			if (!trimmed) {
				nameInputEl?.focus();
				return;
			}
			result = {
				name: trimmed,
				folder,
				labels: currentLabels(),
			};
			modal.close();
		};

		new Setting(modal.contentEl)
			.setName("Project name")
			.setDesc("Short name shown in the Navigator and project scope.")
			.addText((t) => {
				nameInputEl = t.inputEl;
				t.setPlaceholder("e.g. Engram, MA Thesis, Guitar Album")
					.setValue(name)
					.onChange((v) => {
						name = v;
					});
				t.inputEl.addEventListener("keydown", (evt) => {
					if (evt.key === "Enter" && !evt.isComposing) {
						evt.preventDefault();
						submit();
					}
				});
			});

		new Setting(modal.contentEl)
			.setName("Location")
			.setDesc("Create a markdown project note in your vault, or keep it as a lightweight workbench-only project.")
			.addDropdown((d) => {
				for (const f of folders) d.addOption(f, `${f}/ note`);
				d.addOption("__virtual__", "Workbench only (no note)");
				d.setValue(folder ?? "__virtual__");
				d.onChange((v) => {
					folder = v === "__virtual__" ? null : v;
				});
			});

		const labelSetting = new Setting(modal.contentEl)
			.setName("Composable labels")
			.setDesc("Pick or type labels (e.g. gaming, graphics, linux). Projects automatically inherit skills from their labels.")
			.addText((t) => {
				t.setPlaceholder("Add custom labels (comma-separated)…")
					.setValue(customInput)
					.onChange((v) => {
						customInput = v;
						refreshPreview();
					});
				t.inputEl.addEventListener("keydown", (evt) => {
					if (evt.key === "Enter" && !evt.isComposing) {
						evt.preventDefault();
						submit();
					}
				});
			});

		const suggested = normalizeLabelList([
			...opts.existingLabels,
			...Object.keys(effectiveLabelSkillMap(opts.packCatalog, opts.projectCatalog)),
		]);
		if (suggested.length) {
			const chipBar = modal.contentEl.createDiv({ cls: "pi-label-picker-chips" });
			for (const slug of suggested) {
				const btn = chipBar.createEl("button", {
					cls: "pi-label-chip is-selectable",
					text: slug,
					attr: { type: "button" },
				});
				btn.addEventListener("click", () => {
					if (selected.has(slug)) selected.delete(slug);
					else selected.add(slug);
					btn.toggleClass("is-active", selected.has(slug));
					refreshPreview();
				});
			}
			labelSetting.settingEl.after(chipBar);
		}

		modal.contentEl.appendChild(previewEl);
		refreshPreview();

		const buttons = modal.contentEl.createDiv({ cls: "modal-button-container" });
		buttons.createEl("button", { text: "Create & load", cls: "mod-cta" }).addEventListener("click", submit);
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => modal.close());

		modal.onClose = () => resolve(result);
		modal.open();
		window.setTimeout(() => {
			nameInputEl?.focus();
			nameInputEl?.select();
		});
	});
}

/** Edit composable labels for an existing project, showing live auto-inherited skill preview. */
export function promptEditProjectLabels(
	app: App,
	opts: {
		projectLabel: string;
		currentLabels: string[];
		packCatalog: PackCatalog;
		projectCatalog: ProjectCatalogConfig;
	},
): Promise<string[] | null> {
	return new Promise((resolve) => {
		let result: string[] | null = null;
		const modal = new Modal(app);
		modal.modalEl.addClass("pi-project-modal");
		modal.setTitle(`Labels for ${opts.projectLabel}`);

		const selected = new Set<string>(normalizeLabelList(opts.currentLabels));
		let customText = "";

		const currentLabels = (): string[] =>
			normalizeLabelList([...selected, ...customText.split(/[,\s]+/).map(normalizeLabelSlug).filter(Boolean)]);

		const allSuggestions = normalizeLabelList([
			...opts.currentLabels,
			...allKnownProjectLabels(opts.projectCatalog),
			...Object.keys(effectiveLabelSkillMap(opts.packCatalog, opts.projectCatalog)),
		]);

		const desc = modal.contentEl.createDiv({
			cls: "pi-project-organize-desc",
			text: "Toggle composable labels. Skills from all selected labels automatically compose in the background.",
		});
		void desc;

		const chipBar = modal.contentEl.createDiv({ cls: "pi-label-picker-chips" });
		const previewEl = modal.contentEl.createDiv({ cls: "pi-project-skill-preview" });

		const refreshPreview = () => {
			const labels = currentLabels();
			previewEl.setText(`Auto skills: ${summarizeInheritedSkills(labels, opts.packCatalog, opts.projectCatalog)}`);
		};

		for (const slug of allSuggestions) {
			const btn = chipBar.createEl("button", {
				cls: `pi-label-chip is-selectable${selected.has(slug) ? " is-active" : ""}`,
				text: slug,
				attr: { type: "button" },
			});
			btn.addEventListener("click", () => {
				if (selected.has(slug)) selected.delete(slug);
				else selected.add(slug);
				btn.toggleClass("is-active", selected.has(slug));
				refreshPreview();
			});
		}

		new Setting(modal.contentEl)
			.setName("Add new label(s)")
			.setDesc("Comma-separated lowercase slugs, e.g. audio, shader")
			.addText((t) => {
				t.setPlaceholder("new-label, …").onChange((v) => {
					customText = v;
					refreshPreview();
				});
				t.inputEl.addEventListener("keydown", (evt) => {
					if (evt.key === "Enter" && !evt.isComposing) {
						evt.preventDefault();
						result = currentLabels();
						modal.close();
					}
				});
			});

		modal.contentEl.appendChild(previewEl);
		refreshPreview();

		const buttons = modal.contentEl.createDiv({ cls: "modal-button-container" });
		buttons.createEl("button", { text: "Save labels", cls: "mod-cta" }).addEventListener("click", () => {
			result = currentLabels();
			modal.close();
		});
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => modal.close());

		modal.onClose = () => resolve(result);
		modal.open();
	});
}

/** Modal to configure composable Label -> Skill mappings (functional & opinionated packs/skills + default mode). */
export function promptManageLabelSkills(
	app: App,
	opts: {
		packCatalog: PackCatalog;
		projectCatalog: ProjectCatalogConfig;
		initialLabel?: string;
	},
): Promise<Record<string, LabelSkillMapping> | null> {
	return new Promise((resolve) => {
		let result: Record<string, LabelSkillMapping> | null = null;
		const modal = new Modal(app);
		modal.modalEl.addClass("pi-project-modal pi-label-skills-modal");
		modal.setTitle("Label → Skill mappings");

		const merged = effectiveLabelSkillMap(opts.packCatalog, opts.projectCatalog);
		const working: Record<string, LabelSkillMapping> = {};
		for (const [k, v] of Object.entries(merged)) {
			working[k] = {
				functional: [...v.functional],
				opinionated: [...v.opinionated],
				...(v.defaultMode ? { defaultMode: v.defaultMode } : {}),
			};
		}

		const knownLabels = normalizeLabelList([
			...Object.keys(working),
			...allKnownProjectLabels(opts.projectCatalog),
		]);
		let activeLabel = opts.initialLabel && normalizeLabelSlug(opts.initialLabel)
			? normalizeLabelSlug(opts.initialLabel)
			: knownLabels[0] ?? "coding";

		const body = modal.contentEl.createDiv({ cls: "pi-label-skills-body" });

		const ensureRule = (label: string): LabelSkillMapping => {
			if (!working[label]) working[label] = { functional: [], opinionated: [] };
			return working[label];
		};

		const render = () => {
			body.empty();
			const labels = normalizeLabelList([...Object.keys(working), ...allKnownProjectLabels(opts.projectCatalog), activeLabel]);

			const topBar = body.createDiv({ cls: "pi-label-skills-top" });
			const chips = topBar.createDiv({ cls: "pi-label-picker-chips" });
			for (const slug of labels) {
				const btn = chips.createEl("button", {
					cls: `pi-label-chip is-selectable${slug === activeLabel ? " is-active" : ""}`,
					text: slug,
					attr: { type: "button" },
				});
				btn.addEventListener("click", () => {
					activeLabel = slug;
					render();
				});
			}

			const addRow = body.createDiv({ cls: "pi-label-skills-add" });
			const addInput = addRow.createEl("input", {
				type: "text",
				cls: "pi-label-skills-input",
				attr: { placeholder: "Add label (e.g. robotics)…" },
			});
			const addBtn = addRow.createEl("button", { text: "Add", attr: { type: "button" } });
			const doAdd = () => {
				const slug = normalizeLabelSlug(addInput.value);
				if (!slug) return;
				ensureRule(slug);
				activeLabel = slug;
				render();
			};
			addBtn.addEventListener("click", doAdd);
			addInput.addEventListener("keydown", (evt) => {
				if (evt.key === "Enter") {
					evt.preventDefault();
					doAdd();
				}
			});

			const rule = ensureRule(activeLabel);
			const editor = body.createDiv({ cls: "pi-label-skills-editor" });
			const headRow = editor.createDiv({ cls: "pi-label-skills-head" });
			headRow.createEl("strong", { text: `#${activeLabel}` });

			const modeSelect = headRow.createEl("select", { cls: "dropdown" });
			modeSelect.createEl("option", { value: "", text: "Default mode: Inherit (Functional)" });
			modeSelect.createEl("option", { value: "functional", text: "Default mode: Functional" });
			modeSelect.createEl("option", { value: "opinionated", text: "Default mode: Opinionated" });
			modeSelect.value = rule.defaultMode ?? "";
			modeSelect.addEventListener("change", () => {
				const v = modeSelect.value;
				if (v === "functional" || v === "opinionated") rule.defaultMode = v;
				else delete rule.defaultMode;
			});

			const packs = opts.packCatalog.packs.filter((p) => !p.baseline && !p.archived);
			if (!packs.length) {
				editor.createDiv({ cls: "pi-mode-empty", text: "No domain packs found in .agents/packs/." });
				return;
			}

			const grid = editor.createDiv({ cls: "pi-label-skills-grid" });
			const renderCol = (title: string, layer: "functional" | "opinionated") => {
				const col = grid.createDiv({ cls: "pi-label-skills-col" });
				col.createDiv({ cls: "pi-mode-section-label", text: title });
				const list = layer === "functional" ? rule.functional : rule.opinionated;
				for (const pack of packs) {
					if (!packHasLayer(pack, layer)) continue;
					const checked = list.includes(pack.id);
					const row = col.createEl("label", { cls: "pi-label-skills-checkrow" });
					const cb = row.createEl("input", { attr: { type: "checkbox" } });
					cb.checked = checked;
					cb.addEventListener("change", () => {
						const arr = layer === "functional" ? rule.functional : rule.opinionated;
						if (cb.checked) {
							if (!arr.includes(pack.id)) arr.push(pack.id);
						} else {
							const idx = arr.indexOf(pack.id);
							if (idx !== -1) arr.splice(idx, 1);
						}
					});
					row.createSpan({ text: pack.label });
				}
			};
			renderCol("Functional packs", "functional");
			renderCol("Opinionated packs & rules", "opinionated");

			// Optional fine-grained refs input
			const fineRow = editor.createDiv({ cls: "pi-label-skills-fine" });
			const fExtra = rule.functional.filter((r) => r.includes("/"));
			const oExtra = rule.opinionated.filter((r) => r.includes("/"));
			const addExtraField = (labelText: string, current: string[], layer: "functional" | "opinionated") => {
				const wrap = fineRow.createDiv({ cls: "pi-label-skills-extra" });
				wrap.createSpan({ cls: "pi-mode-hint", text: labelText });
				const inp = wrap.createEl("input", {
					type: "text",
					value: current.join(", "),
					attr: { placeholder: "e.g. research/sep-literature" },
				});
				inp.addEventListener("change", () => {
					const extraRefs = inp.value
						.split(",")
						.map((s) => s.trim())
						.filter(Boolean);
					const packOnly = (layer === "functional" ? rule.functional : rule.opinionated).filter((r) => !r.includes("/"));
					const next = [...new Set([...packOnly, ...extraRefs])];
					if (layer === "functional") rule.functional = next;
					else rule.opinionated = next;
				});
			};
			addExtraField("Specific functional skills:", fExtra, "functional");
			addExtraField("Specific opinionated skills:", oExtra, "opinionated");
		};

		render();

		const buttons = modal.contentEl.createDiv({ cls: "modal-button-container" });
		const clearIcon = buttons.createEl("button", { text: "Save mappings", cls: "mod-cta" });
		clearIcon.addEventListener("click", () => {
			// Prune completely empty label rules
			const cleaned: Record<string, LabelSkillMapping> = {};
			for (const [k, v] of Object.entries(working)) {
				if (v.functional.length || v.opinionated.length || v.defaultMode) cleaned[k] = v;
			}
			result = cleaned;
			modal.close();
		});
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => modal.close());

		modal.onClose = () => resolve(result);
		modal.open();
	});
}

export type OrganizeProjectsAction =
	| { kind: "prompt"; instruction: string; backend: AgentBackend }
	| { kind: "unload-inactive" }
	| { kind: "reset" };

const ORGANIZE_PRESETS: Array<{ label: string; prompt: string }> = [
	{
		label: "Assign composable labels & skills",
		prompt:
			"Assign short, composable lowercase labels (like gaming, graphics, linux, coding, obsidian, research, epistemic, music, art, writing, life) to my projects via projectLabels—never use compound groups like 'Gaming, Graphics & Linux'. Map each label to matching domain packs in labelSkills, merge related sub-notes into parent projects, keep only actively worked-on projects loaded, and hide archives.",
	},
	{
		label: "Keep only active projects loaded",
		prompt:
			"Inspect my projects and keep only currently active projects loaded (hide done/archived/reference notes). Preserve existing composable labels and merges.",
	},
	{
		label: "Merge sub-notes & clean names",
		prompt:
			"Find projects that are sub-notes, logs, or drafts of a larger project and merge them into their parent project via merges. Give verbose project names clean short display names via labels, and refine their composable projectLabels.",
	},
];

export function promptOrganizeProjects(
	app: App,
	opts: {
		projects: ProjectOption[];
		catalog: ProjectCatalogConfig;
		defaultBackend: AgentBackend;
	},
): Promise<OrganizeProjectsAction | null> {
	return new Promise((resolve) => {
		let result: OrganizeProjectsAction | null = null;
		const modal = new Modal(app);
		modal.modalEl.addClass("pi-project-modal pi-project-organize-modal");
		modal.setTitle("Organize projects");

		const loadedCount = opts.projects.filter((p) => p.loaded).length;
		const hiddenCount = opts.projects.filter((p) => p.hidden).length;
		const labelCount = allKnownProjectLabels(opts.catalog, opts.projects).length;
		const mergeCount = Object.keys(opts.catalog.merges).length;

		modal.contentEl.createDiv({
			cls: "pi-project-organize-summary",
			text: `${opts.projects.length} projects · ${loadedCount} loaded · ${labelCount} labels · ${mergeCount} merged · ${hiddenCount} hidden`,
		});

		modal.contentEl.createDiv({
			cls: "pi-project-organize-desc",
			text: "Describe how you want your projects organized. An agent will assign composable labels, label → skill mappings, merges, and loaded state via obsidian_projects.",
		});

		let instruction = ORGANIZE_PRESETS[0].prompt;
		let backend: AgentBackend = opts.defaultBackend;
		let textareaEl: HTMLTextAreaElement | null = null;

		const presetsRow = modal.contentEl.createDiv({ cls: "pi-project-presets" });
		for (const preset of ORGANIZE_PRESETS) {
			const chip = presetsRow.createEl("button", {
				cls: "pi-sessions-pill",
				text: preset.label,
				attr: { type: "button" },
			});
			chip.addEventListener("click", () => {
				instruction = preset.prompt;
				if (textareaEl) {
					textareaEl.value = instruction;
					textareaEl.focus();
				}
			});
		}

		textareaEl = modal.contentEl.createEl("textarea", {
			cls: "pi-project-organize-input",
			attr: {
				rows: "4",
				placeholder: "e.g. Tag my GPU/game projects with composable labels (gaming, graphics, linux) and keep only active ones loaded…",
			},
		});
		textareaEl.value = instruction;
		textareaEl.addEventListener("input", () => {
			instruction = textareaEl?.value ?? "";
		});
		textareaEl.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" && (evt.metaKey || evt.ctrlKey)) {
				evt.preventDefault();
				runPrompt();
			}
		});

		new Setting(modal.contentEl)
			.setName("Run with")
			.setDesc("Opens a fresh tab with your project catalog and runs the organization prompt.")
			.addDropdown((d) =>
				d
					.addOption("acp", "Agy")
					.addOption("pi", "Pi")
					.setValue(backend)
					.onChange((v) => {
						backend = v === "pi" ? "pi" : "acp";
					}),
			);

		const quickActions = modal.contentEl.createDiv({ cls: "pi-project-quick-actions" });
		const unloadOtherBtn = quickActions.createEl("button", {
			cls: "pi-project-quick-btn",
			attr: { type: "button" },
		});
		setIcon(unloadOtherBtn.createSpan({ cls: "pi-icon" }), "moon");
		unloadOtherBtn.createSpan({ text: "Unload all except active" });
		unloadOtherBtn.addEventListener("click", () => {
			result = { kind: "unload-inactive" };
			modal.close();
		});

		const resetBtn = quickActions.createEl("button", {
			cls: "pi-project-quick-btn",
			attr: { type: "button" },
		});
		setIcon(resetBtn.createSpan({ cls: "pi-icon" }), "rotate-ccw");
		resetBtn.createSpan({ text: "Reset organization" });
		resetBtn.addEventListener("click", () => {
			result = { kind: "reset" };
			modal.close();
		});

		const runPrompt = () => {
			const trimmed = instruction.trim();
			if (!trimmed) {
				textareaEl?.focus();
				return;
			}
			result = { kind: "prompt", instruction: trimmed, backend };
			modal.close();
		};

		const buttons = modal.contentEl.createDiv({ cls: "modal-button-container" });
		buttons.createEl("button", { text: "Organize with agent", cls: "mod-cta" }).addEventListener("click", runPrompt);
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => modal.close());

		modal.onClose = () => resolve(result);
		modal.open();
		window.setTimeout(() => textareaEl?.focus());
	});
}
