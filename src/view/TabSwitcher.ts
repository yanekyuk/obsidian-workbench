import { setIcon } from "obsidian";
import { projectDisplayName, sameProject, type ProjectCatalogConfig } from "../projectScope";
import type { AgentBackend } from "../rpc/AgentClient";
import type { ExecutionTarget } from "../syncedState";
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
	projectCatalog(): ProjectCatalogConfig;
	canChooseTarget(): boolean;
	defaultTarget(): ExecutionTarget;
	hostNameForTarget(target: ExecutionTarget): string;
	setDefaultTarget(target: ExecutionTarget): void;
	select(tab: ChatSession): void;
	close(tab: ChatSession): void;
	reload(tab: ChatSession): void;
	newTab(backend?: AgentBackend, target?: ExecutionTarget): void;
}

interface Row {
	tab: ChatSession;
	el: HTMLElement;
	statusEl: HTMLElement;
	backendEl: HTMLElement;
	hostEl: HTMLElement;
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
	private builtTargetSig = "";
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

	private scopedTabs(): { visible: ChatSession[]; scope: string | null } {
		const tabs = this.host.tabs();
		const scope = this.host.activeProject();
		if (!scope) return { visible: tabs, scope: null };
		const catalog = this.host.projectCatalog();
		return {
			visible: tabs.filter((tab) => sameProject(tab.project, scope, catalog)),
			scope,
		};
	}

	// Tabs keep working while the list is open. Rows are patched in place rather than rebuilt,
	// so a status change can't pull a row out from under a click.
	update(): void {
		if (!this.isOpen) return;
		const { visible, scope } = this.scopedTabs();
		const targetSig = `${this.host.canChooseTarget()}|${this.host.defaultTarget()}|${this.host.hostNameForTarget("local")}|${this.host.hostNameForTarget("remote")}`;
		if (
			scope !== this.builtScope ||
			targetSig !== this.builtTargetSig ||
			visible.length !== this.rows.length ||
			visible.some((tab, i) => this.rows[i].tab !== tab)
		) {
			return this.build();
		}
		const active = this.host.active();
		const catalog = this.host.projectCatalog();
		const showHost = this.host.canChooseTarget();
		this.rows.forEach((row, i) => {
			renderStatus(row.statusEl, row.tab.status);
			row.backendEl.setText(row.tab.backendLabel);
			row.backendEl.dataset.backend = row.tab.backend;
			const displayHost = showHost || row.tab.isRemote;
			row.hostEl.setText(row.tab.hostName);
			row.hostEl.dataset.target = row.tab.target;
			row.hostEl.toggle(displayHost);
			const projLabel = projectDisplayName(row.tab.project, catalog);
			const showProj = Boolean(projLabel) && !scope;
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
		const { visible, scope } = this.scopedTabs();
		const catalog = this.host.projectCatalog();
		this.builtScope = scope;
		this.builtTargetSig = `${this.host.canChooseTarget()}|${this.host.defaultTarget()}|${this.host.hostNameForTarget("local")}|${this.host.hostNameForTarget("remote")}`;
		const rows: Row[] = [];

		const appendRow = (tab: ChatSession) => {
			const idx = rows.length;
			const el = list.createDiv({ cls: "pi-switcher-row suggestion-item mod-complex" });
			const statusEl = el.createDiv({ cls: "pi-tab-status suggestion-icon" });
			const content = el.createDiv({ cls: "suggestion-content" });
			const titleRow = content.createDiv({ cls: "pi-switcher-title-row" });
			const backendEl = titleRow.createSpan({ cls: "pi-backend-badge" });
			const hostEl = titleRow.createSpan({ cls: "pi-host-badge" });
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
			rows.push({ tab, el, statusEl, backendEl, hostEl, projectEl, titleEl, noteEl, reloadBtn });
		};

		if (scope) {
			list.createDiv({ cls: "pi-switcher-section", text: projectDisplayName(scope, catalog) });
			if (visible.length) {
				for (const tab of visible) appendRow(tab);
			} else {
				list.createDiv({ cls: "pi-switcher-empty", text: "No conversations in this project yet." });
			}
		} else if (visible.length) {
			for (const tab of visible) appendRow(tab);
		} else {
			list.createDiv({ cls: "pi-switcher-empty", text: "No open conversations." });
		}

		this.rows = rows;
		this.selected = Math.min(this.selected, Math.max(0, this.rows.length - 1));

		const canChoose = this.host.canChooseTarget();
		const target = this.host.defaultTarget();
		if (canChoose) {
			const bar = list.createDiv({ cls: "pi-switcher-host-bar" });
			bar.createSpan({ cls: "pi-switcher-host-label", text: "Run new on:" });
			const addTargetBtn = (t: ExecutionTarget) => {
				const btn = bar.createEl("button", {
					cls: "pi-sessions-pill",
					attr: { type: "button" },
					text: `${this.host.hostNameForTarget(t)} (${t})`,
				});
				btn.toggleClass("is-active", target === t);
				btn.addEventListener("click", (evt) => {
					evt.stopPropagation();
					this.host.setDefaultTarget(t);
					this.build();
				});
			};
			addTargetBtn("remote");
			addTargetBtn("local");
		}

		const scopeSuffix = scope ? ` (${projectDisplayName(scope, catalog)})` : "";
		const hostSuffix = canChoose ? ` · ${this.host.hostNameForTarget(target)}` : "";
		const addFooter = (cls: string, icon: string, title: string, backend: AgentBackend) => {
			const row = list.createDiv({ cls });
			setIcon(row.createDiv({ cls: "suggestion-icon" }), icon);
			row.createDiv({ cls: "suggestion-content" }).createDiv({ cls: "suggestion-title", text: title });
			row.addEventListener("click", () => {
				this.close();
				this.host.newTab(backend, target);
			});
		};
		addFooter(
			"pi-switcher-row pi-switcher-new suggestion-item mod-complex",
			"terminal",
			`New Pi tab${scopeSuffix}${hostSuffix}`,
			"pi",
		);
		addFooter(
			"pi-switcher-row pi-switcher-new-item suggestion-item mod-complex",
			"sparkles",
			`New Agy tab${scopeSuffix}${hostSuffix}`,
			"acp",
		);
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
