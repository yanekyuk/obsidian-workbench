import { Modal, Setting, type App } from "obsidian";
import { DEFAULT_PROJECT_FOLDERS, type ProjectCatalogConfig, type ProjectOption } from "../projectScope";
import type { AgentBackend } from "../rpc/AgentClient";

export interface CreateProjectResult {
	name: string;
	folder: string | null;
	group: string | null;
}

export function promptCreateProject(
	app: App,
	opts: {
		initialName?: string;
		existingGroups: string[];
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
		let group = "";

		let nameInputEl: HTMLInputElement | null = null;

		const submit = () => {
			const trimmed = name.trim();
			if (!trimmed) {
				nameInputEl?.focus();
				return;
			}
			result = {
				name: trimmed,
				folder,
				group: group.trim() || null,
			};
			modal.close();
		};

		new Setting(modal.contentEl)
			.setName("Project name")
			.setDesc("Short name shown in the project dropdown and conversation scope.")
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

		new Setting(modal.contentEl)
			.setName("Group (optional)")
			.setDesc(
				opts.existingGroups.length
					? `Existing groups: ${opts.existingGroups.join(", ")}`
					: "Optional category name (e.g. Coding, Academic, Creative).",
			)
			.addText((t) => {
				t.setPlaceholder("Leave empty for ungrouped")
					.setValue(group)
					.onChange((v) => {
						group = v;
					});
				t.inputEl.addEventListener("keydown", (evt) => {
					if (evt.key === "Enter" && !evt.isComposing) {
						evt.preventDefault();
						submit();
					}
				});
			});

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

export type OrganizeProjectsAction =
	| { kind: "prompt"; instruction: string; backend: AgentBackend }
	| { kind: "unload-inactive" }
	| { kind: "reset" };

const ORGANIZE_PRESETS: Array<{ label: string; prompt: string }> = [
	{
		label: "Group by theme & hide archives",
		prompt:
			"Group my projects into 4–6 clear thematic categories, merge related sub-notes/logs into their main parent project, keep only clearly active projects loaded, and hide archived/completed/reference notes.",
	},
	{
		label: "Keep only active loaded",
		prompt:
			"Keep only my currently active projects (status: active or with active conversations) loaded at the top, and unload everything else without hiding any.",
	},
	{
		label: "Merge sub-notes & clean names",
		prompt:
			"Merge related sub-notes, logs, and runbooks into their parent project (using merges), assign clean short labels for overly long project titles, and hide archive notes.",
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
		modal.modalEl.addClass("pi-project-modal", "pi-organize-modal");
		modal.setTitle("Organize projects");

		const loadedCount = opts.projects.filter((p) => p.loaded).length;
		const hiddenCount = opts.projects.filter((p) => p.hidden).length;
		const unloadedCount = opts.projects.length - loadedCount - hiddenCount;
		const groupCount = opts.catalog.groups.length;
		const mergeCount = Object.keys(opts.catalog.merges).length;

		const stats = [
			`${opts.projects.length} projects`,
			`${loadedCount} loaded`,
			`${unloadedCount} unloaded`,
			...(hiddenCount ? [`${hiddenCount} hidden`] : []),
			...(groupCount ? [`${groupCount} groups`] : []),
			...(mergeCount ? [`${mergeCount} merged`] : []),
		].join(" · ");
		modal.contentEl.createDiv({ cls: "pi-brief-modal-sub", text: stats });

		let instruction = "";
		let backend: AgentBackend = opts.defaultBackend;

		const presetsEl = modal.contentEl.createDiv({ cls: "pi-organize-presets" });
		let textareaEl!: HTMLTextAreaElement;

		for (const preset of ORGANIZE_PRESETS) {
			const chip = presetsEl.createEl("button", {
				cls: "pi-sessions-pill",
				attr: { type: "button" },
				text: preset.label,
			});
			chip.addEventListener("click", () => {
				instruction = preset.prompt;
				textareaEl.value = preset.prompt;
				textareaEl.focus();
			});
		}

		textareaEl = modal.contentEl.createEl("textarea", {
			cls: "pi-organize-textarea",
			attr: {
				rows: "4",
				placeholder:
					"Describe how to organize your projects… e.g. \"Keep only coding & thesis projects loaded, group the rest by theme, merge related GTA VI notes, and hide archives.\"",
			},
		});
		textareaEl.addEventListener("input", () => {
			instruction = textareaEl.value;
		});

		const submitPrompt = () => {
			const trimmed = instruction.trim();
			if (!trimmed) {
				textareaEl.focus();
				return;
			}
			result = { kind: "prompt", instruction: trimmed, backend };
			modal.close();
		};

		textareaEl.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" && (evt.metaKey || evt.ctrlKey)) {
				evt.preventDefault();
				submitPrompt();
			}
		});

		new Setting(modal.contentEl)
			.setName("Agent")
			.setDesc("Opens a fresh tab and runs the organizer automatically using obsidian_projects.")
			.addDropdown((d) =>
				d
					.addOption("acp", "Agy")
					.addOption("pi", "Pi")
					.setValue(backend)
					.onChange((v) => {
						backend = v === "pi" ? "pi" : "acp";
					}),
			);

		const quickRow = modal.contentEl.createDiv({ cls: "pi-organize-quick" });
		const unloadBtn = quickRow.createEl("button", {
			text: "Unload all except active",
			attr: { type: "button" },
		});
		unloadBtn.addEventListener("click", () => {
			result = { kind: "unload-inactive" };
			modal.close();
		});
		const resetBtn = quickRow.createEl("button", {
			text: "Reset organization",
			attr: { type: "button" },
		});
		resetBtn.addEventListener("click", () => {
			result = { kind: "reset" };
			modal.close();
		});

		const buttons = modal.contentEl.createDiv({ cls: "modal-button-container" });
		buttons.createEl("button", { text: "Organize with prompt", cls: "mod-cta" }).addEventListener("click", submitPrompt);
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => modal.close());

		modal.onClose = () => resolve(result);
		modal.open();
		window.setTimeout(() => textareaEl.focus());
	});
}
