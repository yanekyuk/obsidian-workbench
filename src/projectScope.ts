import { TFile, type App } from "obsidian";
import { basename } from "path";
import { formatWikilink, listConversationBriefs, normalizeSessionRef } from "./conversationBriefs";

export const DEFAULT_PROJECT_FOLDERS = ["Projects", "Works", "Research"];

export interface ProjectOption {
	/** Canonical stored key: wikilink like "[[Projects/Agent Workbench for Obsidian]]" for notes, or plain string for custom projects. */
	key: string;
	/** Short display name for badges & menus. */
	label: string;
	/** Vault note path if backed by a markdown note, else null. */
	notePath: string | null;
	/** Number of briefs/sessions currently tagged with this project. */
	count: number;
}

/** Normalize a stored project string into a consistent canonical key (trimmed wikilink if note-like, or plain name). */
export function normalizeProjectKey(raw: string | null | undefined): string | null {
	const trimmed = (raw ?? "").trim();
	if (!trimmed) return null;
	if (/^\[\[.*\]\]$/.test(trimmed)) {
		const inner = trimmed.slice(2, -2).split("|")[0]?.trim().replace(/\.md$/i, "") ?? "";
		return inner ? `[[${inner}]]` : null;
	}
	if (trimmed.includes("/") || trimmed.endsWith(".md")) {
		return formatWikilink(trimmed);
	}
	return trimmed;
}

/** Case-insensitive comparison key for matching two project values. */
export function projectMatchKey(raw: string | null | undefined): string {
	const norm = normalizeProjectKey(raw);
	if (!norm) return "";
	const inner = norm.replace(/^\[\[|\]\]$/g, "").split("|")[0]?.trim().replace(/\.md$/i, "") ?? "";
	return inner.toLowerCase();
}

export function sameProject(a: string | null | undefined, b: string | null | undefined): boolean {
	const ka = projectMatchKey(a);
	const kb = projectMatchKey(b);
	if (!ka || !kb) return false;
	if (ka === kb) return true;
	// Also match short basename against full path wikilink (e.g. "[[Agent Workbench]]" vs "[[Projects/Agent Workbench]]")
	const ba = ka.split("/").pop() ?? ka;
	const bb = kb.split("/").pop() ?? kb;
	return ba === bb;
}

/** Short human-readable label for a project key (never includes [[ ]] or folder prefix). */
export function projectDisplayName(raw: string | null | undefined): string {
	const norm = normalizeProjectKey(raw);
	if (!norm) return "";
	const inner = norm.replace(/^\[\[|\]\]$/g, "");
	const parts = inner.split("|");
	const display = (parts.length > 1 ? parts[parts.length - 1] : parts[0]) ?? inner;
	const base = display.split("/").pop() ?? display;
	return base.replace(/\.md$/i, "").trim();
}

/** Extract vault note target path (without .md) if this project key is a wikilink. */
export function projectNoteTarget(raw: string | null | undefined): string | null {
	const norm = normalizeProjectKey(raw);
	if (!norm || !norm.startsWith("[[")) return null;
	const inner = norm.slice(2, -2).split("|")[0]?.trim().replace(/\.md$/i, "") ?? "";
	return inner || null;
}

/** Resolve a project key to its vault TFile if it points to an existing note. */
export function resolveProjectFile(app: App, projectKey: string | null | undefined): TFile | null {
	const target = projectNoteTarget(projectKey);
	if (!target) return null;
	const direct = app.vault.getAbstractFileByPath(`${target}.md`);
	if (direct instanceof TFile) return direct;
	return app.metadataCache.getFirstLinkpathDest(target, "") ?? null;
}

/** Infer a project key from a vault note if it lives in one of the project folders (or declares a `project:` frontmatter field). */
export function projectForNote(app: App, file: TFile | null, projectFolders = DEFAULT_PROJECT_FOLDERS): string | null {
	if (!file || file.extension !== "md") return null;
	const fm = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
	if (typeof fm?.project === "string" && fm.project.trim()) {
		return normalizeProjectKey(fm.project);
	}
	const topFolder = file.path.split("/")[0];
	if (projectFolders.includes(topFolder)) {
		return `[[${file.path.replace(/\.md$/i, "")}]]`;
	}
	return null;
}

/**
 * Determine whether `file` belongs to `projectKey` so we only auto-inject relevant active notes
 * into `<obsidian-context>` when a project scope is active.
 */
export function isNoteInProjectScope(app: App, file: TFile | null, projectKey: string | null): boolean {
	if (!file || !projectKey) return true;
	const projectFile = resolveProjectFile(app, projectKey);

	// 1. Exact match with the project note itself
	if (projectFile && file.path === projectFile.path) return true;
	if (sameProject(`[[${file.path.replace(/\.md$/i, "")}]]`, projectKey)) return true;

	// 2. Frontmatter `project:` or `up:` points to this project
	const fm = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
	if (typeof fm?.project === "string" && sameProject(fm.project, projectKey)) return true;
	if (typeof fm?.up === "string" && sameProject(fm.up, projectKey)) return true;

	// 3. Direct link between this file and the project note (either direction)
	if (projectFile) {
		const resolved = app.metadataCache.resolvedLinks;
		if (resolved[file.path]?.[projectFile.path] || resolved[projectFile.path]?.[file.path]) return true;
	}

	// 4. Folder match for custom folder-named projects (e.g. project key "Nemara" and file under "Nemara/")
	const label = projectDisplayName(projectKey).toLowerCase();
	if (label) {
		const lowerPath = file.path.toLowerCase();
		if (lowerPath.startsWith(`${label}/`)) return true;
		// Check if file basename starts with the project prefix (e.g. "Project Nemara - World and lore.md" for "Project Nemara")
		if (projectFile) {
			const basePrefix = projectFile.basename.split(/\s+[-–—]\s+/)[0]?.trim().toLowerCase();
			if (basePrefix && basePrefix.length >= 4 && file.basename.toLowerCase().startsWith(`${basePrefix} -`)) {
				return true;
			}
		}
	}

	return false;
}

/** Discover all selectable projects: projects already referenced by sessions/briefs + notes in Projects/Works/Research. */
export function listProjectOptions(
	app: App,
	opts: {
		conversationsFolder: string;
		sessionProjects: Record<string, string>;
		activeProject?: string | null;
		projectFolders?: string[];
	},
): ProjectOption[] {
	const folders = opts.projectFolders ?? DEFAULT_PROJECT_FOLDERS;
	const byMatch = new Map<string, ProjectOption>();

	const upsert = (rawKey: string, notePath: string | null, bumpCount = 0) => {
		const key = normalizeProjectKey(rawKey);
		if (!key) return;
		const mk = projectMatchKey(key);
		const existing = byMatch.get(mk);
		if (existing) {
			existing.count += bumpCount;
			if (!existing.notePath && notePath) {
				existing.notePath = notePath;
				existing.key = `[[${notePath.replace(/\.md$/i, "")}]]`;
			}
			return;
		}
		byMatch.set(mk, {
			key,
			label: projectDisplayName(key),
			notePath,
			count: bumpCount,
		});
	};

	// 1. Projects referenced in Conversations briefs
	for (const brief of listConversationBriefs(app, opts.conversationsFolder)) {
		if (brief.project) {
			const file = resolveProjectFile(app, brief.project);
			upsert(brief.project, file?.path ?? null, 1);
		}
	}

	// 2. Projects assigned to saved sessions
	for (const proj of Object.values(opts.sessionProjects)) {
		if (!proj) continue;
		const file = resolveProjectFile(app, proj);
		upsert(proj, file?.path ?? null, 1);
	}

	// 3. Currently active project (ensure it stays listed even if count === 0)
	if (opts.activeProject) {
		const file = resolveProjectFile(app, opts.activeProject);
		upsert(opts.activeProject, file?.path ?? null, 0);
	}

	// 4. Vault notes inside Projects/ (and Works/ Research/)
	for (const file of app.vault.getMarkdownFiles()) {
		const top = file.path.split("/")[0];
		if (!folders.includes(top)) continue;
		upsert(`[[${file.path.replace(/\.md$/i, "")}]]`, file.path, 0);
	}

	return [...byMatch.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** Lookup helper for a session's project: explicit session map first, then any linked brief's project. */
export function resolveSessionProject(
	app: App,
	sessionFile: string | null,
	sessionProjects: Record<string, string>,
	conversationsFolder: string,
): string | null {
	if (!sessionFile) return null;
	const ref = normalizeSessionRef(sessionFile);
	if (!ref) return null;
	const explicit = sessionProjects[ref] ?? sessionProjects[basename(sessionFile)];
	if (explicit) return normalizeProjectKey(explicit);
	const brief = listConversationBriefs(app, conversationsFolder).find((b) => b.sessions.includes(ref));
	return brief?.project ? normalizeProjectKey(brief.project) : null;
}
