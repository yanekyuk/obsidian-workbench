import { Modal, Setting, setIcon, type App } from "obsidian";
import {
	parseTagInput,
	type BriefDraft,
	type BriefStatus,
	type BriefSuggestion,
	type ConversationBrief,
} from "../conversationBriefs";

export interface BriefModalResult {
	title: string;
	goal: string;
	project: string | null;
	tags: string[];
	status: BriefStatus;
	createNew: boolean;
	polishWithAgent: boolean;
	titleEdited: boolean;
}

export function promptConversationBrief(
	app: App,
	opts: {
		draft: BriefDraft;
		existing: ConversationBrief | null;
		canPolish: boolean;
		folder: string;
		suggest?: (signal: AbortSignal) => Promise<BriefSuggestion | null>;
	},
): Promise<BriefModalResult | null> {
	return new Promise((resolve) => {
		let result: BriefModalResult | null = null;
		let closed = false;
		let activeController: AbortController | null = null;
		const modal = new Modal(app);
		modal.modalEl.addClass("pi-brief-modal");
		modal.setTitle(opts.existing ? "Update conversation brief" : "Save conversation brief");

		let title = opts.existing?.title || opts.draft.title;
		let goal = opts.existing?.goal || opts.draft.goal;
		let project = opts.existing?.project ?? opts.draft.project ?? "";
		let tagsRaw = opts.existing?.tags.join(", ") || opts.draft.tags.join(", ");
		let status: BriefStatus = opts.existing?.status ?? opts.draft.status;
		let createNew = !opts.existing;
		let titleTouched = false;
		let goalTouched = false;
		let tagsTouched = false;

		const subtitle = opts.existing
			? `Linked brief: ${opts.existing.path}`
			: `Saves a portable Agy/Pi brief in ${opts.folder}/`;
		const subRow = modal.contentEl.createDiv({ cls: "pi-brief-modal-sub-row" });
		subRow.createDiv({ cls: "pi-brief-modal-sub", text: subtitle });

		let suggestStatusEl: HTMLElement | null = null;
		let suggestBtn: HTMLButtonElement | null = null;
		if (opts.suggest) {
			const suggestBar = subRow.createDiv({ cls: "pi-brief-suggest-bar" });
			suggestStatusEl = suggestBar.createSpan({ cls: "pi-brief-suggest-status", text: "" });
			suggestBtn = suggestBar.createEl("button", {
				cls: "pi-brief-suggest-btn clickable-icon",
				attr: { type: "button", "aria-label": "Suggest recognizable title and goal with model" },
			});
			setIcon(suggestBtn.createSpan({ cls: "pi-icon" }), "sparkles");
			suggestBtn.createSpan({ text: "Suggest" });
		}

		let titleInputEl: HTMLInputElement | null = null;
		let goalInputEl: HTMLInputElement | null = null;
		let tagsInputEl: HTMLInputElement | null = null;

		const titleSetting = new Setting(modal.contentEl)
			.setName("Title")
			.addText((t) => {
				titleInputEl = t.inputEl;
				t.setPlaceholder("Short goal or idea title")
					.setValue(title)
					.onChange((v) => {
						title = v;
						titleTouched = true;
					});
			});
		if (opts.existing) titleSetting.setDisabled(!createNew);

		new Setting(modal.contentEl)
			.setName("Goal")
			.setDesc("One-line summary shown in the Briefs drawer and search.")
			.addText((t) => {
				goalInputEl = t.inputEl;
				t.setPlaceholder("What is this thread trying to figure out or build?")
					.setValue(goal)
					.onChange((v) => {
						goal = v;
						goalTouched = true;
					});
			});

		new Setting(modal.contentEl)
			.setName("Project / note")
			.setDesc("Optional wikilink or note path (e.g. [[Projects/My project]]).")
			.addText((t) =>
				t
					.setPlaceholder("[[Projects/...]]")
					.setValue(project)
					.onChange((v) => {
						project = v;
					}),
			);

		new Setting(modal.contentEl)
			.setName("Tags")
			.setDesc("Comma-separated topics (e.g. vulkan, pengvin, idea).")
			.addText((t) => {
				tagsInputEl = t.inputEl;
				t.setPlaceholder("topic1, topic2")
					.setValue(tagsRaw)
					.onChange((v) => {
						tagsRaw = v;
						tagsTouched = true;
					});
			});

		const runSuggest = async (forceApply: boolean) => {
			if (!opts.suggest || closed) return;
			activeController?.abort();
			const controller = new AbortController();
			activeController = controller;
			if (suggestBtn) suggestBtn.disabled = true;
			if (suggestStatusEl) {
				suggestStatusEl.setText("Suggesting title & goal…");
				suggestStatusEl.toggleClass("is-loading", true);
			}
			try {
				const suggestion = await opts.suggest(controller.signal);
				if (closed || controller.signal.aborted) return;
				if (!suggestion) {
					if (suggestStatusEl) {
						suggestStatusEl.setText(forceApply ? "No suggestion returned" : "");
						suggestStatusEl.toggleClass("is-loading", false);
					}
					return;
				}
				const canEditTitle = !opts.existing || createNew;
				if (suggestion.title && canEditTitle && (forceApply || !titleTouched)) {
					title = suggestion.title;
					if (titleInputEl) titleInputEl.value = title;
				}
				if (suggestion.goal && (forceApply || !goalTouched)) {
					goal = suggestion.goal;
					if (goalInputEl) goalInputEl.value = goal;
				}
				if (suggestion.tags.length && (forceApply || (!tagsTouched && !tagsRaw.trim()))) {
					tagsRaw = suggestion.tags.join(", ");
					if (tagsInputEl) tagsInputEl.value = tagsRaw;
				}
				if (suggestStatusEl) {
					suggestStatusEl.setText("Suggested by model");
					suggestStatusEl.toggleClass("is-loading", false);
				}
			} catch {
				if (!closed && !controller.signal.aborted && suggestStatusEl) {
					suggestStatusEl.setText("");
					suggestStatusEl.toggleClass("is-loading", false);
				}
			} finally {
				if (activeController === controller) activeController = null;
				if (!closed && suggestBtn) suggestBtn.disabled = false;
			}
		};

		if (suggestBtn) {
			suggestBtn.addEventListener("click", () => void runSuggest(true));
		}

		new Setting(modal.contentEl)
			.setName("Status")
			.addDropdown((d) =>
				d
					.addOption("active", "Active")
					.addOption("parked", "Parked")
					.addOption("done", "Done")
					.setValue(status)
					.onChange((v) => {
						status = v === "parked" || v === "done" ? v : "active";
					}),
			);

		if (opts.existing) {
			new Setting(modal.contentEl)
				.setName("Create a new brief instead")
				.setDesc("Off updates the existing brief's metadata; on writes a fresh brief note.")
				.addToggle((t) =>
					t.setValue(createNew).onChange((v) => {
						createNew = v;
						titleSetting.setDisabled(!createNew);
					}),
				);
		}

		const submit = (polishWithAgent: boolean) => {
			result = {
				title: title.trim() || opts.draft.title || "Conversation brief",
				goal: goal.trim(),
				project: project.trim() || null,
				tags: parseTagInput(tagsRaw),
				status,
				createNew,
				polishWithAgent,
				titleEdited: titleTouched,
			};
			modal.close();
		};

		const buttons = modal.contentEl.createDiv({ cls: "modal-button-container" });
		if (opts.canPolish) {
			const polishBtn = buttons.createEl("button", {
				text: opts.existing ? "Update & polish with agent" : "Save & polish with agent",
				cls: "mod-cta",
			});
			polishBtn.addEventListener("click", () => submit(true));
		}

		const saveBtn = buttons.createEl("button", {
			text: opts.canPolish ? (opts.existing ? "Update metadata only" : "Save draft only") : opts.existing ? "Save" : "Save brief",
			cls: opts.canPolish ? undefined : "mod-cta",
		});
		saveBtn.addEventListener("click", () => submit(false));

		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => modal.close());

		modal.contentEl.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" && (evt.metaKey || evt.ctrlKey)) {
				evt.preventDefault();
				submit(opts.canPolish);
			}
		});

		modal.onClose = () => {
			closed = true;
			activeController?.abort();
			activeController = null;
			resolve(result);
		};
		modal.open();
		window.setTimeout(() => {
			if (titleInputEl && !titleInputEl.disabled) {
				titleInputEl.focus();
				titleInputEl.select();
			}
		});
	});
}
