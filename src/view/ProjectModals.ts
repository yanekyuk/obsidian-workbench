import { Modal, Setting, setIcon, type App } from "obsidian";
import { effectiveLabelSkillMap, packHasLayer, type PackCatalog, type SkillLayer } from "../modes";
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
import type { InternetSkillCandidate } from "../skillEvolution";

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
	if (func.size) parts.push(`Agnostic: ${[...func].join(", ")}`);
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
			modeSelect.createEl("option", { value: "", text: "Default mode: Inherit (Agnostic)" });
			modeSelect.createEl("option", { value: "functional", text: "Default mode: Agnostic (Functional)" });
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
			renderCol("Agnostic (functional) packs", "functional");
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
			addExtraField("Specific agnostic skills:", fExtra, "functional");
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

export interface SkillStudioModalOpts {
	packCatalog: PackCatalog;
	projectKey: string | null;
	projectLabel: string | null;
	projectLabels: string[];
	allowWebSearch: boolean;
	onCreate: (input: {
		packId: string;
		skillName: string;
		layer: SkillLayer;
		description: string;
		content: string;
		assignToProject?: string;
		assignToLabel?: string;
	}) => Promise<void>;
	onSearchWeb: (query: string) => Promise<InternetSkillCandidate[]>;
	onInstallWeb: (input: {
		candidate: InternetSkillCandidate;
		packId: string;
		layer: SkillLayer;
		assignToProject?: string;
		assignToLabel?: string;
	}) => Promise<void>;
}

/** Modal to create a strictly Agnostic or Opinionated skill locally, or search the internet (skills.sh / GitHub) and install & assign. */
export function openSkillStudioModal(app: App, opts: SkillStudioModalOpts): void {
	const modal = new Modal(app);
	modal.modalEl.addClass("pi-project-modal pi-skill-studio-modal");
	modal.setTitle(opts.projectLabel ? `Skills · ${opts.projectLabel}` : "Create or find a skill");

	const availablePacks = opts.packCatalog.packs.filter((p) => !p.baseline && !p.archived).map((p) => p.id);
	const defaultPack = availablePacks[0] ?? "software";
	let activeTab: "create" | "web" = "create";

	const tabsRow = modal.contentEl.createDiv({ cls: "pi-mode-seg pi-skill-studio-tabs" });
	const body = modal.contentEl.createDiv({ cls: "pi-skill-studio-body" });

	const renderTabs = () => {
		tabsRow.empty();
		const mk = (id: "create" | "web", label: string) => {
			const btn = tabsRow.createEl("button", {
				cls: `pi-mode-seg-btn${activeTab === id ? " is-active" : ""}`,
				text: label,
				attr: { type: "button" },
			});
			btn.addEventListener("click", () => {
				activeTab = id;
				renderTabs();
				renderBody();
			});
		};
		mk("create", "Create local skill");
		if (opts.allowWebSearch) mk("web", "Search internet");
	};

	const renderBody = () => {
		body.empty();
		if (activeTab === "create") {
			let skillName = "";
			let packId = defaultPack;
			let layer: SkillLayer = "functional";
			let description = "";
			let content = "";
			let assignScope = opts.projectLabels[0] ? `label:${opts.projectLabels[0]}` : opts.projectKey ? "project" : "none";

			new Setting(body)
				.setName("Skill name")
				.setDesc("Lowercase kebab-case identifier (e.g. api-contract-check or brutalist-ui-taste).")
				.addText((t) => t.setPlaceholder("my-skill").onChange((v) => (skillName = v)));

			new Setting(body)
				.setName("Mode layer")
				.setDesc("Every skill is strictly either Agnostic (purely functional) or Opinionated (ideas, taste, choices).")
				.addDropdown((d) =>
					d
						.addOption("functional", "Agnostic (purely functional)")
						.addOption("opinionated", "Opinionated (ideas, taste, choices)")
						.setValue(layer)
						.onChange((v) => {
							layer = v === "opinionated" ? "opinionated" : "functional";
						}),
				);

			new Setting(body)
				.setName("Domain pack")
				.setDesc("Existing pack ID or a new lowercase domain pack name.")
				.addText((t) =>
					t
						.setPlaceholder(defaultPack)
						.setValue(packId)
						.onChange((v) => (packId = v.trim() || defaultPack)),
				);

			new Setting(body)
				.setName("Assign to")
				.addDropdown((d) => {
					if (opts.projectKey && opts.projectLabel) d.addOption("project", `Project: ${opts.projectLabel}`);
					for (const lbl of opts.projectLabels) d.addOption(`label:${lbl}`, `Label: #${lbl} (all matching projects)`);
					d.addOption("none", "Pack only (manual toggle)");
					d.setValue(assignScope);
					d.onChange((v) => (assignScope = v));
				});

			new Setting(body)
				.setName("Description")
				.addText((t) => t.setPlaceholder("One-line trigger description…").onChange((v) => (description = v)));

			const area = body.createEl("textarea", {
				cls: "pi-project-organize-input",
				attr: { rows: "6", placeholder: "# Instructions\n\nWrite concise, concrete rules or steps…" },
			});
			area.addEventListener("input", () => (content = area.value));

			const buttons = body.createDiv({ cls: "modal-button-container" });
			const saveBtn = buttons.createEl("button", { text: "Create & assign", cls: "mod-cta" });
			saveBtn.addEventListener("click", () => {
				if (!skillName.trim()) return;
				saveBtn.disabled = true;
				const assignToLabel = assignScope.startsWith("label:") ? assignScope.slice("label:".length) : undefined;
				const assignToProject = assignScope === "project" ? (opts.projectKey ?? undefined) : undefined;
				void opts
					.onCreate({
						packId,
						skillName: skillName.trim(),
						layer,
						description: description.trim(),
						content: content.trim(),
						assignToProject,
						assignToLabel,
					})
					.then(() => modal.close())
					.finally(() => {
						saveBtn.disabled = false;
					});
			});
			buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => modal.close());
			return;
		}

		// Search internet tab
		let query = opts.projectLabels[0] ?? "";
		let targetPack = defaultPack;
		let targetLayer: SkillLayer = "functional";
		let assignScope = opts.projectLabels[0] ? `label:${opts.projectLabels[0]}` : opts.projectKey ? "project" : "none";

		const controls = body.createDiv({ cls: "pi-skill-studio-searchbar" });
		const input = controls.createEl("input", {
			type: "search",
			cls: "pi-label-skills-input",
			value: query,
			attr: { placeholder: "Search skills.sh & GitHub (e.g. godot, playwright, rust, blender)…" },
		});
		const searchBtn = controls.createEl("button", { text: "Search", cls: "mod-cta", attr: { type: "button" } });

		const optsRow = body.createDiv({ cls: "pi-skill-studio-opts" });
		const packInp = optsRow.createEl("input", {
			type: "text",
			value: targetPack,
			attr: { placeholder: "Pack id (e.g. software)" },
		});
		packInp.addEventListener("input", () => (targetPack = packInp.value.trim() || defaultPack));

		const layerSel = optsRow.createEl("select", { cls: "dropdown" });
		layerSel.createEl("option", { value: "functional", text: "Install as: Agnostic" });
		layerSel.createEl("option", { value: "opinionated", text: "Install as: Opinionated" });
		layerSel.value = targetLayer;
		layerSel.addEventListener("change", () => (targetLayer = layerSel.value === "opinionated" ? "opinionated" : "functional"));

		const assignSel = optsRow.createEl("select", { cls: "dropdown" });
		if (opts.projectKey && opts.projectLabel) assignSel.createEl("option", { value: "project", text: `→ ${opts.projectLabel}` });
		for (const lbl of opts.projectLabels) assignSel.createEl("option", { value: `label:${lbl}`, text: `→ #${lbl}` });
		assignSel.createEl("option", { value: "none", text: "Pack only" });
		assignSel.value = assignScope;
		assignSel.addEventListener("change", () => (assignScope = assignSel.value));

		const resultsEl = body.createDiv({ cls: "pi-skill-studio-results" });
		const runSearch = async () => {
			query = input.value.trim();
			if (!query) return;
			resultsEl.empty();
			resultsEl.createDiv({ cls: "pi-mode-empty", text: `Searching internet for "${query}"…` });
			searchBtn.disabled = true;
			try {
				const hits = await opts.onSearchWeb(query);
				resultsEl.empty();
				if (!hits.length) {
					resultsEl.createDiv({ cls: "pi-mode-empty", text: `No public skills found for "${query}".` });
					return;
				}
				for (const hit of hits) {
					const row = resultsEl.createDiv({ cls: "pi-skill-studio-hit" });
					const meta = row.createDiv({ cls: "pi-skill-studio-hit-meta" });
					const head = meta.createDiv({ cls: "pi-skill-studio-hit-name" });
					head.createSpan({ text: hit.name });
					if (hit.installs) head.createSpan({ cls: "pi-mode-meta", text: `${hit.installs.toLocaleString()} installs` });
					meta.createDiv({ cls: "pi-mode-hint", text: `${hit.source}${hit.description ? ` — ${hit.description}` : ""}` });
					const instBtn = row.createEl("button", { text: "Install", cls: "pi-mode-inline-btn", attr: { type: "button" } });
					instBtn.addEventListener("click", () => {
						instBtn.disabled = true;
						instBtn.setText("Installing…");
						const assignToLabel = assignScope.startsWith("label:") ? assignScope.slice("label:".length) : undefined;
						const assignToProject = assignScope === "project" ? (opts.projectKey ?? undefined) : undefined;
						void opts
							.onInstallWeb({
								candidate: hit,
								packId: targetPack,
								layer: targetLayer,
								assignToProject,
								assignToLabel,
							})
							.then(() => {
								instBtn.setText("Installed");
							})
							.catch(() => {
								instBtn.disabled = false;
								instBtn.setText("Retry");
							});
					});
				}
			} finally {
				searchBtn.disabled = false;
			}
		};
		searchBtn.addEventListener("click", () => void runSearch());
		input.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter") {
				evt.preventDefault();
				void runSearch();
			}
		});
	};

	renderTabs();
	renderBody();
	modal.open();
}
