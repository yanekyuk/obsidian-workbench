import { Platform, setIcon, type Plugin } from "obsidian";
import type { ChatSession } from "./view/ChatSession";
import type { ChatView } from "./view/ChatView";
import { summarize } from "./view/TabSwitcher";

// What pi is up to, in Obsidian's status bar: for when the panel is closed or out of sight.
// Shows only while something is running or waiting for the user; clicking goes to that tab.
export class StatusBar {
	private el: HTMLElement | null = null;
	private iconEl: HTMLElement | null = null;
	private textEl: HTMLElement | null = null;
	private target: ChatSession | null = null;
	private lastVisible = false;
	private lastStatus = "";
	private lastText = "";
	private lastAria = "";

	constructor(
		plugin: Plugin,
		private views: () => ChatView[],
		private reveal: (tab: ChatSession) => void,
	) {
		if (Platform.isMobile || typeof plugin.addStatusBarItem !== "function") return;
		const el = plugin.addStatusBarItem();
		if (!el) return;
		this.el = el;
		this.el.addClass("pi-status-bar", "mod-clickable");
		this.iconEl = this.el.createSpan({ cls: "pi-status-bar-icon" });
		this.textEl = this.el.createSpan({ cls: "pi-status-bar-text" });
		this.el.addEventListener("click", () => {
			if (this.target) this.reveal(this.target);
		});
		this.el.hide();
	}

	refresh(): void {
		if (!this.el || !this.iconEl || !this.textEl) return;
		const tabs = this.views().flatMap((view) => view.allTabs());
		const summary = summarize(tabs.filter((tab) => tab.status === "working" || tab.status === "asking"));
		if (!summary) {
			if (this.lastVisible) {
				this.el.hide();
				this.lastVisible = false;
			}
			this.target = null;
			return;
		}
		const matching = tabs.filter((tab) => tab.status === summary.status);
		this.target = matching[0] ?? null;
		if (summary.status !== this.lastStatus) {
			this.lastStatus = summary.status;
			this.el.dataset.status = summary.status;
			this.iconEl.empty();
			setIcon(this.iconEl, summary.status === "asking" ? "message-circle-question" : "loader");
		}
		const detail = this.target && summary.count === 1 ? this.target.title : `${summary.count} tabs`;
		const sameBackend = matching.length > 0 && matching.every((tab) => tab.backend === matching[0].backend);
		const prefix = sameBackend ? matching[0].backendLabel : "Agents";
		const text =
			summary.status === "asking"
				? `${prefix} ${sameBackend ? "is" : "are"} asking: ${detail}`
				: `${prefix}: ${detail}`;
		if (text !== this.lastText) {
			this.lastText = text;
			this.textEl.setText(text);
		}
		const aria = summary.label.replace("Other tabs", "Tabs");
		if (aria !== this.lastAria) {
			this.lastAria = aria;
			this.el.setAttr("aria-label", aria);
		}
		if (!this.lastVisible) {
			this.el.show();
			this.lastVisible = true;
		}
	}
}
