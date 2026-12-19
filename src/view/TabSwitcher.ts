import { setIcon } from "obsidian";
import { projectDisplayName, sameProject } from "../projectScope";
import type { AgentBackend } from "../rpc/AgentClient";
import type { ChatSession, TabStatus } from "./ChatSession";

const STATUS_ICON: Partial<Record<TabStatus, string>> = {
	working: "loader",
	asking: "message-circle-question",
	error: "alert-triangle",
	unloaded: "moon",
};

// Most pressing first: what needs the user comes before what is merely running.
const ATTENTION_ORDER: TabStatus[] = ["asking", "error", "unread", "working"];
const STATUS_PHRASE: Partial<Record<TabStatus, string>> = { asking: "waiting for you", error: "stopped", unread: "finished", working: "working" };

// The mark for one status: a spinner, a question, a dot for unread. Idle gets nothing.
export function renderStatus(el: HTMLElement, status: TabStatus): void {
	if (el.dataset.status === status) return;
	el.dataset.status = status;
	el.empty();
	const icon = STATUS_ICON[status];
	if (icon) setIcon(el, icon);
}

// What the tabs the user isn't looking at are doing, boiled down to one mark.
export function summarize(tabs: ChatSession[]): { status: TabStatus; count: number; label: string } | null {
	const counts = new Map<TabStatus, number>();
	for (const tab of tabs) counts.set(tab.status, (counts.get(tab.status) ?? 0) + 1);
	const present = ATTENTION_ORDER.filter((status) => counts.has(status));
	if (!present.length) return null;
	const label = present.map((status) => `${counts.get(status)} ${STATUS_PHRASE[status]}`).join(", ");
	return { status: present[0], count: counts.get(present[0]) ?? 0, label: `Other tabs: ${label}` };
}

export interface SwitcherHost {
	tabs(): ChatSession[];
	active(): ChatSession | null;
	activeProject(): string | null;
	select(tab: ChatSession): void;
	close(tab: ChatSession): void;
	reload(tab: ChatSession): void;
	newTab(backend?: AgentBackend): void;
}

interface Row {
	tab: ChatSession;
	el: HTMLElement;
	statusEl: HTMLElement;
	backendEl: HTMLElement;
	projectEl: HTMLElement;
	titleEl: HTMLElement;
	noteEl: HTMLElement;
	reloadBtn: HTMLElement;
}

// The list of open tabs that drops down from the panel's title.
export class TabSwitcher {
	private el: HTMLElement;
	private rows: Row[] = [];
	private selected = 0;
	private builtScope: string | null = null;
	private onOutsidePointer = (evt: PointerEvent) => {
		const target = evt.target as Node;
		if (!this.el.contains(target) && !this.anchor.contains(target)) this.close();
	};

	constructor(
		parent: HTMLElement,
		private anchor: HTMLElement,
		private host: SwitcherHost,
	) {
		this.el = parent.createDiv({ cls: "pi-switcher suggestion-container", attr: { tabindex: "-1" } });
		this.el.hide();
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
		this.build();
		const active = this.host.active();
		this.selected = Math.max(0, this.rows.findIndex((row) => row.tab === active));
		this.update();
		this.el.focus();
		this.el.ownerDocument.addEventListener("pointerdown", this.onOutsidePointer, true);
	}

	close(): void {
		if (!this.isOpen) return;
		this.el.ownerDocument.removeEventListener("pointerdown", this.onOutsidePointer, true);
		this.anchor.removeClass("is-active");
		this.el.hide();
	}

	private orderedTabs(): { inScope: ChatSession[]; other: ChatSession[]; scope: string | null } {
		const tabs = this.host.tabs();
		const scope = this.host.activeProject();
		if (!scope) return { inScope: tabs, other: [], scope: null };
		const inScope: ChatSession[] = [];
		const other: ChatSession[] = [];
		for (const tab of tabs) {
			if (sameProject(tab.project, scope)) inScope.push(tab);
			else other.push(tab);
		}
		return { inScope, other, scope };
	}

	// Tabs keep working while the list is open. Rows are patched in place rather than rebuilt,
	// so a status change can't pull a row out from under a click.
	update(): void {
		if (!this.isOpen) return;
		const { inScope, other, scope } = this.orderedTabs();
		const ordered = [...inScope, ...other];
		if (scope !== this.builtScope || ordered.length !== this.rows.length || ordered.some((tab, i) => this.rows[i].tab !== tab)) {
			return this.build();
		}
		const active = this.host.active();
		this.rows.forEach((row, i) => {
			renderStatus(row.statusEl, row.tab.status);
			row.backendEl.setText(row.tab.backendLabel);
			row.backendEl.dataset.backend = row.tab.backend;
			const projLabel = projectDisplayName(row.tab.project);
			const showProj = Boolean(projLabel) && (!scope || !sameProject(row.tab.project, scope));
			row.projectEl.setText(projLabel);
			row.projectEl.toggle(showProj);
			row.titleEl.setText(row.tab.title);
			row.noteEl.setText(row.tab.detail);
			row.noteEl.toggle(row.tab.detail !== "");
			row.reloadBtn.setAttr("aria-label", `Reload ${row.tab.backendLabel} in this tab`);
			row.el.toggleClass("is-current", row.tab === active);
			row.el.toggleClass("is-selected", i === this.selected);
		});
	}

	private build(): void {
		this.el.empty();
		const list = this.el.createDiv({ cls: "suggestion" });
		const { inScope, other, scope } = this.orderedTabs();
		this.builtScope = scope;
		const rows: Row[] = [];

		const appendRow = (tab: ChatSession, muted = false) => {
			const idx = rows.length;
			const el = list.createDiv({ cls: `pi-switcher-row suggestion-item mod-complex${muted ? " is-other-project" : ""}` });
			const statusEl = el.createDiv({ cls: "pi-tab-status suggestion-icon" });
			const content = el.createDiv({ cls: "suggestion-content" });
			const titleRow = content.createDiv({ cls: "pi-switcher-title-row" });
			const backendEl = titleRow.createSpan({ cls: "pi-backend-badge" });
			const projectEl = titleRow.createSpan({ cls: "pi-project-badge" });
			const titleEl = titleRow.createDiv({ cls: "suggestion-title" });
			const noteEl = content.createDiv({ cls: "suggestion-note" });
			const action = (icon: string, label: string, run: () => void) => {
				const button = el.createDiv({ cls: "pi-switcher-action clickable-icon", attr: { "aria-label": label } });
				setIcon(button, icon);
				button.addEventListener("click", (evt) => {
					evt.stopPropagation();
					run();
				});
				return button;
			};
			const reloadBtn = action("refresh-cw", `Reload ${tab.backendLabel} in this tab`, () => this.host.reload(tab));
			action("x", "Close tab", () => this.host.close(tab));
			el.addEventListener("click", () => this.choose(tab));
			el.addEventListener("mousemove", () => {
				if (this.selected === idx) return;
				this.selected = idx;
				this.update();
			});
			rows.push({ tab, el, statusEl, backendEl, projectEl, titleEl, noteEl, reloadBtn });
		};

		if (scope) {
			list.createDiv({ cls: "pi-switcher-section", text: projectDisplayName(scope) });
			if (inScope.length) {
				for (const tab of inScope) appendRow(tab, false);
			} else {
				list.createDiv({ cls: "pi-switcher-empty", text: "No open tabs in this project yet." });
			}
			if (other.length) {
				list.createDiv({ cls: "pi-switcher-section", text: "Other projects" });
				for (const tab of other) appendRow(tab, true);
			}
		} else {
			for (const tab of inScope) appendRow(tab, false);
		}

		this.rows = rows;
		this.selected = Math.min(this.selected, Math.max(0, this.rows.length - 1));

		const scopeSuffix = scope ? ` (${projectDisplayName(scope)})` : "";
		const addFooter = (cls: string, icon: string, title: string, backend: AgentBackend) => {
			const row = list.createDiv({ cls });
			setIcon(row.createDiv({ cls: "suggestion-icon" }), icon);
			row.createDiv({ cls: "suggestion-content" }).createDiv({ cls: "suggestion-title", text: title });
			row.addEventListener("click", () => {
				this.close();
				this.host.newTab(backend);
			});
		};
		addFooter("pi-switcher-row pi-switcher-new suggestion-item mod-complex", "terminal", `New Pi tab${scopeSuffix}`, "pi");
		addFooter("pi-switcher-row pi-switcher-new-item suggestion-item mod-complex", "sparkles", `New Agy tab${scopeSuffix}`, "acp");
		this.update();
	}

	private choose(tab: ChatSession): void {
		this.close();
		this.host.select(tab);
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
			this.update();
		} else if (evt.key === "Enter") {
			evt.preventDefault();
			const row = this.rows[this.selected];
			if (row) this.choose(row.tab);
		}
	}
}
