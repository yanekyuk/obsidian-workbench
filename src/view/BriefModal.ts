import { Modal, Setting, type App } from "obsidian";
import {
	parseTagInput,
	type BriefDraft,
	type BriefStatus,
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
}

export function promptConversationBrief(
	app: App,
	opts: {
		draft: BriefDraft;
		existing: ConversationBrief | null;
		canPolish: boolean;
		folder: string;
	},
): Promise<BriefModalResult | null> {
	return new Promise((resolve) => {
		let result: BriefModalResult | null = null;
		const modal = new Modal(app);
		modal.modalEl.addClass("pi-brief-modal");
		modal.setTitle(opts.existing ? "Update conversation brief" : "Save conversation brief");

		let title = opts.existing?.title || opts.draft.title;
		let goal = opts.existing?.goal || opts.draft.goal;
		let project = opts.existing?.project ?? opts.draft.project ?? "";
		let tagsRaw = opts.existing?.tags.join(", ") || opts.draft.tags.join(", ");
		let status: BriefStatus = opts.existing?.status ?? opts.draft.status;
		let createNew = !opts.existing;

		const subtitle = opts.existing
			? `Linked brief: ${opts.existing.path}`
			: `Saves a portable Agy/Pi brief in ${opts.folder}/`;
		modal.contentEl.createDiv({ cls: "pi-brief-modal-sub", text: subtitle });

		let titleInputEl: HTMLInputElement | null = null;

		const titleSetting = new Setting(modal.contentEl)
			.setName("Title")
			.addText((t) => {
				titleInputEl = t.inputEl;
				t.setPlaceholder("Short goal or idea title")
					.setValue(title)
					.onChange((v) => {
						title = v;
					});
			});
		if (opts.existing) titleSetting.setDisabled(!createNew);

		new Setting(modal.contentEl)
			.setName("Goal")
			.setDesc("One-line summary shown in the Briefs drawer and search.")
			.addText((t) =>
				t
					.setPlaceholder("What is this thread trying to figure out or build?")
					.setValue(goal)
					.onChange((v) => {
						goal = v;
					}),
			);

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
			.addText((t) =>
				t
					.setPlaceholder("topic1, topic2")
					.setValue(tagsRaw)
					.onChange((v) => {
						tagsRaw = v;
					}),
			);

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
			};
			modal.close();
		};

		const buttons = modal.contentEl.createDiv({ cls: "modal-button-container" });
		const saveBtn = buttons.createEl("button", {
			text: opts.existing ? "Save" : "Save brief",
			cls: "mod-cta",
		});
		saveBtn.addEventListener("click", () => submit(false));

		if (opts.canPolish) {
			const polishBtn = buttons.createEl("button", {
				text: "Save & polish with agent",
			});
			polishBtn.addEventListener("click", () => submit(true));
		}

		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => modal.close());

		modal.contentEl.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" && (evt.metaKey || evt.ctrlKey)) {
				evt.preventDefault();
				submit(false);
			}
		});

		modal.onClose = () => resolve(result);
		modal.open();
		window.setTimeout(() => {
			if (titleInputEl && !titleInputEl.disabled) {
				titleInputEl.focus();
				titleInputEl.select();
			}
		});
	});
}
