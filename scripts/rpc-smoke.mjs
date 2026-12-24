// Headless check of the plugin's pi integration, without Obsidian.
// Bundles the real PiRpcClient + resolveEnv, then talks to a live pi process.
//
//   npm run test:rpc              handshake only (no model call)
//   npm run test:rpc -- --prompt  also streams one tiny prompt through the model
//   npm run test:rpc -- --prompt --compact  also pads the session so compaction really runs
//
// To mimic Obsidian launched from the Dock, run it with a bare environment:
//   env -i HOME="$HOME" SHELL="$SHELL" PATH=/usr/bin:/bin "$(which node)" scripts/rpc-smoke.mjs

import esbuild from "esbuild";
import { spawn } from "child_process";
import { existsSync, mkdirSync, mkdtempSync, chmodSync, writeFileSync } from "fs";
import { homedir, tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { crc32, deflateSync } from "zlib";
import { bundledFiles } from "./bundled-files.mjs";
import { mobileShims } from "./mobile-shims.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "pi-workbench-smoke-"));
const entry = join(work, "entry.ts");
writeFileSync(
	entry,
	`export { PiRpcClient } from ${JSON.stringify(join(root, "src/rpc/PiRpcClient.ts"))};
export { resolveEnv } from ${JSON.stringify(join(root, "src/env.ts"))};
export { sharedPiEnvironment } from ${JSON.stringify(join(root, "src/piEnvironment.ts"))};
export { environmentForShell } from ${JSON.stringify(join(root, "pi-extension/panel-shell.ts"))};
export { DEFAULT_SETTINGS } from ${JSON.stringify(join(root, "src/settings.ts"))};
export { listSessions, isInternalSessionTitle } from ${JSON.stringify(join(root, "src/sessions.ts"))};
export { splitHeader, splitPreviews, parseOptions, parseMultiSelect, parseElicitationFields } from ${JSON.stringify(join(root, "src/view/InlineDialogs.ts"))};
export { Requirements, parsePiList, findRequired, manualInstallCommands, REQUIRED_PACKAGES, SKILLS_PACKAGE, OBSIDIAN_SKILLS } from ${JSON.stringify(join(root, "src/requirements.ts"))};
export { vaultMcpServers, probeMcp, unusableMcpServers, hasLegacyMcpCommand } from ${JSON.stringify(join(root, "src/mcp.ts"))};
export { tasksFrom } from ${JSON.stringify(join(root, "src/view/TodoPanel.ts"))};
export { TOOL_RENDERERS } from ${JSON.stringify(join(root, "src/view/toolRenderers.ts"))};
export { summarize } from ${JSON.stringify(join(root, "src/view/TabSwitcher.ts"))};
export { extractBundledFiles } from ${JSON.stringify(join(root, "src/bundled.ts"))};
export { USER_AGENT_DIR, HARNESS_AGENT_DIR, prepareAgentDir, sessionDirFor, vaultSessionDirFor, migratePiSessionsToVault } from ${JSON.stringify(join(root, "src/agentDir.ts"))};
export { disabled, enabled, isDisabled, loadsAllSkills, readPackageEntries, replacePackageEntry } from ${JSON.stringify(join(root, "src/packages.ts"))};
export { scopeModels } from ${JSON.stringify(join(root, "src/models.ts"))};
export { backendLabel } from ${JSON.stringify(join(root, "src/rpc/AgentClient.ts"))};
export { savedTabsFrom, panelsIn } from ${JSON.stringify(join(root, "src/view/savedTabs.ts"))};
export { splitTitle, markdownOf } from ${JSON.stringify(join(root, "src/view/writeBack.ts"))};
export { commandAllowed, ObsidianControl } from ${JSON.stringify(join(root, "src/obsidianControl.ts"))};
export { snapshotBefore, snapshotAfter, unchangedSince } from ${JSON.stringify(join(root, "src/view/revert.ts"))};
export { transcriptMarkdown } from ${JSON.stringify(join(root, "src/exportNote.ts"))};
export { resolveLinked, sessionDirs } from ${JSON.stringify(join(root, "src/noteLink.ts"))};
export { activeBranchesOf, activePathOf, branchTurnsOf, cleanBranchSummary, entryIdOf, BRANCH_ANCHOR_TYPE, BRANCH_START_TYPE } from ${JSON.stringify(join(root, "src/view/editMessage.ts"))};
export { buildSystemPrompt, extractProjectScope, lastInjectedProjectFromMessages, planProjectScopeInjection, rewordMessage, splitContext, withContext } from ${JSON.stringify(join(root, "src/prompt.ts"))};
export { DEFAULT_SHELL_TIMEOUT_SECONDS, TREE_COMMAND } from ${JSON.stringify(join(root, "pi-extension/panel-shell.ts"))};
export { SearchIndex } from ${JSON.stringify(join(root, "src/search/SearchIndex.ts"))};
export { default as trimToolOutput } from ${JSON.stringify(join(root, "pi-extension/trim-tool-output.ts"))};
export { lineHash, formatHashlines, applyHashlineEdits } from ${JSON.stringify(join(root, "pi-extension/hashline.ts"))};
export { capMcpText, ObsidianMcpBridge } from ${JSON.stringify(join(root, "src/mcpBridge.ts"))};
export { extractTouchedPath, runVerifyCommand, formatVerifyRetryPrompt, LoopGuard, appendFriction, buildRetroPrompt, buildHandoffPrompt, buildEvaluatorPrompt } from ${JSON.stringify(join(root, "src/harness.ts"))};
export { parseTranscript, isTranscriptFinished, parentTranscriptReceivedFrom, findSubagentConversationIdInParent, resolveSubagentTranscriptPath, checkSubagentFinished } from ${JSON.stringify(join(root, "src/view/SubagentModal.ts"))};
export { AcpClient, classifyAcpCommands, formatUnifiedDiff, buildPriorConversationContext } from ${JSON.stringify(join(root, "src/rpc/AcpClient.ts"))};
export { loadPackCatalog, parseProjectModeFrontmatter, seedTabModeState, resolveProjectTabModeState, computeProjectSkillOverride, setTabMode, togglePackInState, toggleSkillInState, resolveModeRuntime, formatModeDeltaBlock, packSkillsAsSlashCommands, parseModeCommand, describeModePill } from ${JSON.stringify(join(root, "src/modes.ts"))};
export { commandItemsOf, filterCommandItems } from ${JSON.stringify(join(root, "src/view/ComposerSuggest.ts"))};
export { PiRemoteServer } from ${JSON.stringify(join(root, "src/remote/server.ts"))};
export { PiRemoteClient } from ${JSON.stringify(join(root, "src/remote/client.ts"))};
export { DEFAULT_SERVER_PORT, generateServerToken, tokensMatch, normalizeHttpUrl, normalizeWsUrl } from ${JSON.stringify(join(root, "src/remote/ws.ts"))};
export { DEFAULT_PROJECT_CATALOG, NO_PROJECT_SCOPE, isNoProjectScope, normalizeProjectScope, activeRealProjectOfScope, matchesProjectScope, normalizeProjectKey, normalizeProjectCatalog, applyProjectCatalogPatch, canonicalProjectKey, sameProject, projectDisplayName, isProjectLoaded, isProjectHidden, projectGroupOf, projectLabelsOf, allKnownProjectLabels, normalizeLabelSlug, splitLegacyGroupToLabels, resolveSessionProject, inheritSessionProjectEntry, renameProjectKeyInSettings, buildOrganizeProjectsPrompt, extractProjectBrief, listProjectOptions } from ${JSON.stringify(join(root, "src/projectScope.ts"))};
export { createEmptyProjectMemory, projectMemorySlug, serializeProjectMemory, parseProjectMemory, summarizeProjectMemory, formatProjectMemoryContext, buildProjectMemoryPromptInput, parseProjectMemoryUpdateResponse, applyProjectMemoryUpdate, buildPiMemoryArgs, buildAgyMemoryArgs } from ${JSON.stringify(join(root, "src/projectMemory.ts"))};
export { normalizeSkillSlug, normalizeEvolutionLayer, classifySkillLayerHeuristic, ensureSkillFrontmatter, createOrUpdatePackSkill, searchInternetSkills, resolveGithubSkillRawUrl, installInternetSkill, buildSkillEvolutionPromptContext, createEmptySkillEvolutionStore, readSkillEvolutionStore, writeSkillEvolutionStore, upsertSkillProposals } from ${JSON.stringify(join(root, "src/skillEvolution.ts"))};
export { conversationIndexSlug, conversationIndexPath, readConversationIndex, writeConversationIndex, listAllConversationIndexes, upsertConversationIndexEntry, moveConversationIndexEntry, buildFallbackDigest, extractAgyUserRequestText, readPiTranscriptTurns, readAgyTranscriptTurns, readSessionTranscriptTurns, normalizeSearchText, searchConversationEntries, paginateTranscriptTurns } from ${JSON.stringify(join(root, "src/conversationIndex.ts"))};
export { extractIntentLine } from ${JSON.stringify(join(root, "src/view/blocks.ts"))};
export { pickIdleTabsToUnload } from ${JSON.stringify(join(root, "src/view/idleReaper.ts"))};
export { createEmptySyncedState, normalizeSyncedState, mergeSyncedStates, seedSyncedStateFromLegacy, projectMapFromSyncedState, acpTitlesFromSyncedState, sessionHostsFromSyncedState, archivedSessionsFromSyncedState, setSyncedProjectCatalog, setSyncedSessionProject, setSyncedAcpTitle, setSyncedSessionHost, setSyncedSessionArchived, upsertKnownHost } from ${JSON.stringify(join(root, "src/syncedState.ts"))};
export { buildBriefSuggestionInput, buildContinuePrompt, buildPolishBriefPrompt, extractBriefContinuationInfo, extractBriefContinuationTitle, formatBriefContinuationTitle, inferBriefDraft, parseBriefSuggestionResponse, stripContinuationTimestamp } from ${JSON.stringify(join(root, "src/conversationBriefs.ts"))};
export { buildAgySuggestArgs, buildPiSuggestArgs, extractAgyPrintOutput, extractPiJsonOutput } from ${JSON.stringify(join(root, "src/briefSuggest.ts"))};`,
);
// sessions.ts reaches prompt.ts, which imports the Obsidian API; outside the app a stub will do.
const obsidianStub = {
	name: "obsidian-stub",
	setup(build) {
		build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
		build.onResolve({ filter: /^@earendil-works\/pi-coding-agent$/ }, () => ({ path: "pi", namespace: "stub" }));
		build.onResolve({ filter: /^typebox$/ }, () => ({ path: "typebox", namespace: "stub" }));
		build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
			contents: "export class Component {}\nexport class Modal {}\nexport class MarkdownView {}\nexport class TFile {}\nexport class Notice {}\nexport class PluginSettingTab {}\nexport class Setting {}\nexport const Type = new Proxy({}, { get: () => () => ({}) });\nexport const createBashTool = () => {};\nexport const createLocalBashOperations = () => {};\nexport const createPowerShellTool = () => {};\nexport const createLocalPowerShellOperations = () => {};\nexport const MarkdownRenderer = {};\nexport const setIcon = () => {};\nexport const normalizePath = (p) => p.replace(/\\/+/g, '/');\nexport const getAllTags = () => [];\nexport const prepareFuzzySearch = (q) => (t) => t.toLowerCase().includes(q.toLowerCase()) ? { score: -t.length } : null;",
		}));
	},
};
const outfile = join(work, "bundle.mjs");
await esbuild.build({ entryPoints: [entry], bundle: true, platform: "node", format: "esm", outfile, logLevel: "error", plugins: [obsidianStub, bundledFiles] });
const { PiRpcClient, Requirements, resolveEnv, sharedPiEnvironment, environmentForShell, DEFAULT_SETTINGS, listSessions, isInternalSessionTitle, splitHeader, splitPreviews, parseOptions, parseMultiSelect, parseElicitationFields, parsePiList, findRequired, manualInstallCommands, REQUIRED_PACKAGES, SKILLS_PACKAGE, OBSIDIAN_SKILLS, tasksFrom, TOOL_RENDERERS, vaultMcpServers, probeMcp, unusableMcpServers, hasLegacyMcpCommand, summarize, scopeModels, backendLabel, savedTabsFrom, panelsIn, extractBundledFiles, USER_AGENT_DIR, HARNESS_AGENT_DIR, prepareAgentDir, sessionDirFor, vaultSessionDirFor, migratePiSessionsToVault, disabled, enabled, isDisabled, loadsAllSkills, readPackageEntries, replacePackageEntry, splitTitle, markdownOf, commandAllowed, ObsidianControl, snapshotBefore, snapshotAfter, unchangedSince, transcriptMarkdown, resolveLinked, sessionDirs, activeBranchesOf, activePathOf, branchTurnsOf, cleanBranchSummary, entryIdOf, BRANCH_ANCHOR_TYPE, BRANCH_START_TYPE, buildSystemPrompt, extractProjectScope, lastInjectedProjectFromMessages, planProjectScopeInjection, DEFAULT_SHELL_TIMEOUT_SECONDS, TREE_COMMAND, rewordMessage, splitContext, withContext, SearchIndex, trimToolOutput, lineHash, formatHashlines, applyHashlineEdits, capMcpText, ObsidianMcpBridge, extractTouchedPath, runVerifyCommand, formatVerifyRetryPrompt, LoopGuard, appendFriction, buildRetroPrompt, buildHandoffPrompt, buildEvaluatorPrompt, parseTranscript, isTranscriptFinished, parentTranscriptReceivedFrom, findSubagentConversationIdInParent, resolveSubagentTranscriptPath, checkSubagentFinished, AcpClient, classifyAcpCommands, loadPackCatalog, parseProjectModeFrontmatter, seedTabModeState, resolveProjectTabModeState, computeProjectSkillOverride, setTabMode, togglePackInState, toggleSkillInState, resolveModeRuntime, formatModeDeltaBlock, packSkillsAsSlashCommands, parseModeCommand, describeModePill, commandItemsOf, filterCommandItems, formatUnifiedDiff, buildPriorConversationContext, PiRemoteServer, PiRemoteClient, DEFAULT_SERVER_PORT, generateServerToken, tokensMatch, normalizeHttpUrl, normalizeWsUrl, DEFAULT_PROJECT_CATALOG, NO_PROJECT_SCOPE, isNoProjectScope, normalizeProjectScope, activeRealProjectOfScope, matchesProjectScope, normalizeProjectKey, normalizeProjectCatalog, applyProjectCatalogPatch, canonicalProjectKey, sameProject, projectDisplayName, isProjectLoaded, isProjectHidden, projectGroupOf, projectLabelsOf, allKnownProjectLabels, normalizeLabelSlug, splitLegacyGroupToLabels, resolveSessionProject, inheritSessionProjectEntry, renameProjectKeyInSettings, buildOrganizeProjectsPrompt, extractProjectBrief, listProjectOptions, createEmptyProjectMemory, projectMemorySlug, serializeProjectMemory, parseProjectMemory, summarizeProjectMemory, formatProjectMemoryContext, buildProjectMemoryPromptInput, parseProjectMemoryUpdateResponse, applyProjectMemoryUpdate, buildPiMemoryArgs, buildAgyMemoryArgs, normalizeSkillSlug, normalizeEvolutionLayer, classifySkillLayerHeuristic, ensureSkillFrontmatter, createOrUpdatePackSkill, searchInternetSkills, resolveGithubSkillRawUrl, installInternetSkill, buildSkillEvolutionPromptContext, createEmptySkillEvolutionStore, readSkillEvolutionStore, writeSkillEvolutionStore, upsertSkillProposals, conversationIndexSlug, conversationIndexPath, readConversationIndex, writeConversationIndex, listAllConversationIndexes, upsertConversationIndexEntry, moveConversationIndexEntry, buildFallbackDigest, extractAgyUserRequestText, readPiTranscriptTurns, readAgyTranscriptTurns, readSessionTranscriptTurns, normalizeSearchText, searchConversationEntries, paginateTranscriptTurns, extractIntentLine, pickIdleTabsToUnload, createEmptySyncedState, normalizeSyncedState, mergeSyncedStates, seedSyncedStateFromLegacy, projectMapFromSyncedState, acpTitlesFromSyncedState, sessionHostsFromSyncedState, archivedSessionsFromSyncedState, setSyncedProjectCatalog, setSyncedSessionProject, setSyncedAcpTitle, setSyncedSessionHost, setSyncedSessionArchived, upsertKnownHost, buildBriefSuggestionInput, buildContinuePrompt, buildPolishBriefPrompt, extractBriefContinuationInfo, extractBriefContinuationTitle, formatBriefContinuationTitle, inferBriefDraft, parseBriefSuggestionResponse, stripContinuationTimestamp, buildAgySuggestArgs, buildPiSuggestArgs, extractAgyPrintOutput, extractPiJsonOutput } =
	await import(pathToFileURL(outfile).href);

const withPrompt = process.argv.includes("--prompt");
const check = (ok, label, detail = "") => {
	console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
	if (!ok) process.exitCode = 1;
};

// ---- shared and isolated profile environments, including an app launched from Pi's shell
{
	check(DEFAULT_SETTINGS.isolate === false, "a new panel shares the terminal Pi profile unless isolation is explicitly enabled");
	check(USER_AGENT_DIR === join(homedir(), ".pi/agent") && HARNESS_AGENT_DIR === join(homedir(), ".pi/harness"), "the inheritance source remains ~/.pi/agent even if the app inherited a profile override");
	const inherited = { PATH: "/bin", PI_CODING_AGENT_DIR: "/tmp/stale-profile", PI_MCP_CONFIG_MODE: "exclusive", PI_HARNESS_PI: "custom-pi", PI_SESSION_ID: "parent-session", HOME: "/tmp/home" };
	const shared = sharedPiEnvironment(inherited);
	check(!("PI_CODING_AGENT_DIR" in shared) && !("PI_MCP_CONFIG_MODE" in shared) && !("PI_HARNESS_PI" in shared) && shared.HOME === inherited.HOME && inherited.PI_CODING_AGENT_DIR === "/tmp/stale-profile", "shared mode drops inherited profile overrides without changing the parent environment");
	const isolated = { ...shared, PI_CODING_AGENT_DIR: "/tmp/isolated-profile", PI_MCP_CONFIG_MODE: "exclusive", PI_HARNESS_PI: "custom-pi" };
	check(isolated.PI_CODING_AGENT_DIR === "/tmp/isolated-profile" && isolated.PI_MCP_CONFIG_MODE === "exclusive", "explicit isolation can set a profile and MCP policy on the Pi child");
	const launchedApp = environmentForShell(isolated);
	check(!("PI_CODING_AGENT_DIR" in launchedApp) && !("PI_MCP_CONFIG_MODE" in launchedApp) && !("PI_HARNESS_PI" in launchedApp) && !("PI_SESSION_ID" in launchedApp) && isolated.PI_CODING_AGENT_DIR === "/tmp/isolated-profile" && launchedApp.PATH === "/bin", "shell to open to launched app: panel overrides do not escape; isolated Pi keeps its own environment");
	const deliberateChild = { ...launchedApp, PI_CODING_AGENT_DIR: isolated.PI_CODING_AGENT_DIR };
	check(deliberateChild.PI_CODING_AGENT_DIR === isolated.PI_CODING_AGENT_DIR, "a deliberately isolated Pi child can still opt into the profile");
}

// ---- session titles, from hand-written files (no pi needed)
{
	const dir = join(work, "fixtures");
	mkdirSync(dir);
	const line = (o) => JSON.stringify(o) + "\n";
	const header = line({ type: "session", version: 3, id: "x", timestamp: "2026-01-01T00:00:00.000Z", cwd: "/v" });
	const user = (text) => line({ type: "message", id: "u1", parentId: null, message: { role: "user", content: text } });
	const info = (name) => line({ type: "session_info", id: "i1", parentId: "u1", name });
	writeFileSync(join(dir, "a-unnamed.jsonl"), header + user("<obsidian-context>\nActive note: Inbox.md\n</obsidian-context>\n\nSummarize   this\nnote"));
	writeFileSync(join(dir, "b-named.jsonl"), header + user("first prompt") + info("Old name") + user("more") + info("New name"));
	writeFileSync(join(dir, "c-cleared.jsonl"), header + user("back to the prompt") + info("Temporary") + info(""));
	// A transcript that merely talks about session_info entries must not be mistaken for one.
	writeFileSync(join(dir, "d-mention.jsonl"), header + user([{ type: "text", text: 'what does {"type":"session_info"} mean' }]));
	writeFileSync(join(dir, "e-empty.jsonl"), header);
	writeFileSync(join(dir, "ignored.txt"), "not a session");
	const byFile = Object.fromEntries((await listSessions(dir)).map((s) => [s.path.split("/").pop(), s]));
	check(Object.keys(byFile).length === 5, "listSessions finds only .jsonl files");
	check(byFile["a-unnamed.jsonl"].title === "Summarize this note" && !byFile["a-unnamed.jsonl"].named, "unnamed session: first prompt, context block stripped", byFile["a-unnamed.jsonl"].title);
	check(byFile["b-named.jsonl"].title === "New name" && byFile["b-named.jsonl"].named, "named session: latest name wins");
	check(byFile["c-cleared.jsonl"].title === "back to the prompt" && !byFile["c-cleared.jsonl"].named, "cleared name falls back to the first prompt");
	check(byFile["d-mention.jsonl"].title.startsWith("what does") && !byFile["d-mention.jsonl"].named, "a message mentioning session_info is not a name");
	check(byFile["e-empty.jsonl"].title === "Empty session", "session with no messages");

	const otherDir = join(work, "other-session-profile");
	mkdirSync(otherDir);
	writeFileSync(join(otherDir, "from-other-profile.jsonl"), header + user("other profile"));
	const missingDir = join(work, "no-session-profile-yet");
	const acrossProfiles = await listSessions([missingDir, dir, otherDir, dir]);
	check(acrossProfiles.length === 6 && acrossProfiles.some((s) => s.title === "other profile"), "session list merges profiles, ignores missing and duplicate directories");
	let readFailed = false;
	try {
		await listSessions(join(dir, "ignored.txt"));
	} catch {
		readFailed = true;
	}
	check(readFailed, "session list reports unexpected directory errors");

	for (let i = 0; i < 201; i++) writeFileSync(join(otherDir, `history-${i}.jsonl`), header + user(`older session ${i}`));
	check((await listSessions([dir, otherDir])).length === 207, "session list does not hide history beyond 200 files");
}

// ---- bundled files: what an install from the community list has to unpack for itself
{
	const { execFileSync } = await import("child_process");
	const { statSync } = await import("fs");
	const target = join(work, "plugin-dir");
	await extractBundledFiles(target);
	const same = (dir) => {
		try {
			execFileSync("diff", ["-r", "-x", ".DS_Store", join(root, dir), join(target, dir)]);
			return true;
		} catch {
			return false;
		}
	};
	check(same("bin") && same("pi-extension"), "bin/ and pi-extension/ unpack from the bundle exactly as they are in the repo");
	check((statSync(join(target, "bin/obsidian")).mode & 0o111) !== 0, "the CLI launcher is executable after unpacking");
	writeFileSync(join(target, "bin/obsidian"), "tampered");
	await extractBundledFiles(target);
	check(same("bin"), "a changed file is put right on the next load");
	check(!existsSync(join(target, "skills")), "no copy of anyone's skills in the bundle");
}


// ---- the panel's own pi config folder: what crosses over from the user's, and what doesn't
{
	const { lstatSync, readFileSync, readlinkSync, symlinkSync } = await import("fs");
	const user = join(work, "user-agent");
	const harness = join(work, "harness-agent");
	const vault = join(work, "home", "vaults", "notes");
	mkdirSync(join(user, "mcp-oauth"), { recursive: true });
	mkdirSync(join(user, "extensions"));
	mkdirSync(vault, { recursive: true });
	writeFileSync(join(user, "auth.json"), '{"anthropic":"secret"}');
	writeFileSync(join(user, "settings.json"), JSON.stringify({ defaultModel: "m1", theme: "dark", packages: ["npm:something"], compaction: { enabled: true } }));
	writeFileSync(join(user, "trust.json"), JSON.stringify({ [join(work, "home")]: true, [join(work, "home", "vaults")]: false, "/elsewhere": true }));
	// pi's own first start leaves an empty auth.json behind; the link has to take its place.
	mkdirSync(harness);
	writeFileSync(join(harness, "auth.json"), "{}");

	await prepareAgentDir(vault, undefined, user, harness);
	const json = (p) => JSON.parse(readFileSync(p, "utf8"));
	check(lstatSync(join(harness, "auth.json")).isSymbolicLink() && readlinkSync(join(harness, "auth.json")) === join(user, "auth.json"), "credentials are linked, so a refreshed token is shared");
	check(lstatSync(join(harness, "mcp-oauth")).isSymbolicLink() && !existsSync(join(harness, "models.json")), "MCP logins are linked; what the user doesn't have isn't invented");
	const seeded = json(join(harness, "settings.json"));
	check(seeded.defaultModel === "m1" && seeded.compaction?.enabled === true && !("packages" in seeded) && !("theme" in seeded), "settings: model defaults cross over, the package list and theme don't");
	check(!existsSync(join(harness, "extensions")), "extensions, skills and the rest of the user's folder stay behind");
	check(Object.keys(json(join(harness, "trust.json"))).length === 1 && json(join(harness, "trust.json"))[vault] === false, "trust: the nearest decision above the vault is carried, and only for the vault");

	writeFileSync(join(harness, "settings.json"), JSON.stringify({ ...seeded, defaultModel: "chosen-in-panel", packages: ["npm:@juicesharp/rpiv-todo"] }));
	await prepareAgentDir(vault, undefined, user, harness);
	const again = json(join(harness, "settings.json"));
	check(again.defaultModel === "chosen-in-panel" && again.packages.length === 1, "a second start changes nothing the panel's pi has set for itself");

	const own = join(work, "harness-own-login");
	mkdirSync(own);
	writeFileSync(join(own, "auth.json"), '{"openai":"logged in here"}');
	await prepareAgentDir(vault, undefined, user, own);
	check(!lstatSync(join(own, "auth.json")).isSymbolicLink(), "credentials that exist only in the panel's folder are not overwritten");
	// Settings → Inheritance: each switch adds or takes away exactly its own thing.
	const all = { logins: true, models: true, mcpLogins: true, settings: true, trust: true, sessions: true, skills: true, mcpServers: true, extensions: true, agents: true, prompts: true };
	await prepareAgentDir(vault, all, user, harness);
	check(lstatSync(join(harness, "extensions")).isSymbolicLink() && !existsSync(join(harness, "agents")), "inheritance on: local extensions are linked; a folder the user doesn't have is skipped");
	await prepareAgentDir(vault, { ...all, logins: false, extensions: false, trust: false }, user, harness);
	check(!existsSync(join(harness, "auth.json")) && !existsSync(join(harness, "extensions")) && lstatSync(join(harness, "mcp-oauth")).isSymbolicLink(), "inheritance off: that link goes away, the others stay");
	check(!(vault in json(join(harness, "trust.json"))), "inheritance off: the carried trust decision is withdrawn");
	check(existsSync(join(user, "auth.json")) && existsSync(join(user, "extensions")), "switching off never touches the user's own files");
	await prepareAgentDir(vault, { ...all, logins: false }, user, own);
	check(readFileSync(join(own, "auth.json"), "utf8").includes("logged in here"), "switching logins off leaves a login made in the panel's folder alone");
	const bare = join(work, "harness-bare");
	await prepareAgentDir(vault, { ...all, settings: false }, user, bare);
	check(!existsSync(join(bare, "settings.json")), "settings inheritance off: nothing is copied");

	check(sessionDirFor("/Users/me/My Vault", "/u/.pi/agent") === "/u/.pi/agent/sessions/--Users-me-My Vault--", "sessions stay in the folder pi itself would use for the vault");
}

// ---- packages: switching one off and on again in pi's settings.json
{
	const { readFileSync } = await import("fs");
	const file = join(work, "pkg-settings.json");
	const filtered = { source: "npm:with-filter", skills: ["skills/keep"], note: "mine" };
	writeFileSync(file, JSON.stringify({ defaultModel: "m", packages: ["npm:plain", filtered, { source: "npm:off", extensions: [], skills: [], prompts: [], themes: [] }] }));
	const entries = await readPackageEntries(file);
	check(entries.length === 3 && !isDisabled(entries[0]) && !isDisabled(entries[1]) && isDisabled(entries[2]), "packages: only an entry that loads nothing of any kind counts as off");
	check(loadsAllSkills(entries[0]) && !loadsAllSkills(entries[1]) && !loadsAllSkills(entries[2]), "packages: a skills filter means the panel must not name that package's skills itself");

	const before = await replacePackageEntry(file, "npm:with-filter", disabled);
	let now = await readPackageEntries(file);
	check(isDisabled(now[1]) && now[1].note === "mine" && JSON.parse(readFileSync(file, "utf8")).defaultModel === "m", "packages: off keeps the entry's other keys and the rest of the file");
	await replacePackageEntry(file, "npm:with-filter", (entry) => enabled(entry, before));
	now = await readPackageEntries(file);
	check(JSON.stringify(now[1]) === JSON.stringify(filtered), "packages: on brings back the filters the entry had before");
	await replacePackageEntry(file, "npm:plain", disabled);
	await replacePackageEntry(file, "npm:plain", (entry) => enabled(entry));
	await replacePackageEntry(file, "npm:off", (entry) => enabled(entry));
	now = await readPackageEntries(file);
	check(now[0] === "npm:plain" && now[2] === "npm:off", "packages: with nothing remembered, on means the plain source again");
	check((await replacePackageEntry(file, "npm:absent", disabled)) === null, "packages: a source that isn't listed changes nothing");
}

// ---- web viewer: the scripts sent into the page, built minified the way the released main.js is
{
	const out = join(work, "browser.min.mjs");
	await esbuild.build({ entryPoints: [join(root, "src/browser.ts")], bundle: true, minify: true, platform: "node", format: "esm", target: "es2020", outfile: out, logLevel: "error", plugins: [obsidianStub] });
	const { inPage, readPage, clickOnPage, typeOnPage } = await import(pathToFileURL(out).href);
	const clicked = [];
	const link = { innerText: "Sign  in\nnow", title: "", href: "https://example.com/login", offsetParent: {}, getAttribute: () => null, scrollIntoView() {}, click: () => clicked.push("link") };
	const body = { innerText: "Hello page. ".repeat(10), querySelectorAll: () => [link] };
	const run = (code, document) => new Function("document", "getComputedStyle", `return ${code}`)(document, () => ({ position: "static" }));
	const page = { body, querySelector: (sel) => (sel === "#main" ? body : null), querySelectorAll: () => [link] };

	const read = run(inPage(readPage, null, true, 50, 10), page);
	check(read.text.length === 50 && read.truncated === true && read.links[0].text === "Sign in now" && read.links[0].href === "https://example.com/login", "web viewer: reading a page gives capped text and tidy links, from minified code");
	check(run(inPage(readPage, "#nope", false, 50, 10), page).error?.includes("#nope"), "web viewer: a selector that matches nothing is reported, not thrown");
	run(inPage(clickOnPage, null, "sign in"), page);
	check(clicked.length === 1 && run(inPage(clickOnPage, null, "no such button"), page).error, "web viewer: clicking by visible text finds the link; a miss is reported");
	const hostile = 'x"); globalThis.__pwned = true; ("';
	run(inPage(readPage, hostile, false, 50, 10), page);
	check(globalThis.__pwned === undefined && run(inPage(typeOnPage, hostile, "t", false), page).error, "web viewer: arguments travel as data and can't break out into the page script");
}

// ---- scoped models: pi's enabledModels patterns against what pi can actually use
{
	const m = (provider, id, name = id) => ({ provider, id, name });
	const available = [m("anthropic", "claude-sonnet-5"), m("anthropic", "claude-sonnet-5-20260301"), m("anthropic", "claude-opus-5"), m("openai-codex", "gpt-5.6-sol"), m("openai-codex", "gpt-5.6-luna")];
	const ids = (r) => r.models.map((x) => x.id).join();
	const exact = scopeModels(["openai-codex/gpt-5.6-sol", "anthropic/claude-opus-5:high", "antigravity/gemini-3.8-flash"], available);
	check(ids(exact) === "gpt-5.6-sol,claude-opus-5" && exact.unavailable.join() === "antigravity/gemini-3.8-flash", "scoped models: exact names in the order given, thinking suffix ignored, a provider pi doesn't have is reported", exact.unavailable.join());
	check(ids(scopeModels(["*sonnet*", "OPENAI-CODEX/*"], available)) === "claude-sonnet-5,claude-sonnet-5-20260301,gpt-5.6-sol,gpt-5.6-luna", "scoped models: globs match the id or provider/id, case-insensitively");
	check(ids(scopeModels(["sonnet", "sonnet"], available)) === "claude-sonnet-5", "scoped models: a partial name stands for one model, and nothing is listed twice");
	check(scopeModels([], available).models.length === 0 && scopeModels(["a.b"], [m("x", "aXb")]).models.length === 0, "scoped models: no patterns, no scope; a dot is a dot");
}

// ---- write-back: a reply becoming a note
{
	const md = markdownOf([{ type: "thinking", thinking: "hm" }, { type: "text", text: "First.\n" }, { type: "toolCall", id: "1" }, { type: "text", text: "  Second." }, { type: "text", text: "" }]);
	check(md === "First.\n\nSecond.", "markdownOf: text blocks only, trimmed, joined by a blank line", JSON.stringify(md));
	const headed = splitTitle("# A *plan*: part 1/2\n\nBody here\n");
	check(headed.title === "A plan part 1-2" && headed.body === "Body here\n", "splitTitle: a top heading names the file (unsafe characters replaced) and leaves the body", JSON.stringify(headed));
	const plain = splitTitle("\n**Just** a line with [[Link]] and more.\nSecond line");
	check(plain.title === "Just a line with Link and more" && plain.body === "**Just** a line with [[Link]] and more.\nSecond line\n", "splitTitle: otherwise the first line names it, trailing dot dropped, text kept as written", JSON.stringify(plain));
	check(splitTitle("   ").title === "Agent reply" && splitTitle("   ").body === "", "splitTitle: nothing to go on falls back to a fixed name");
	check(splitTitle("# " + "x".repeat(100)).title.length === 60, "splitTitle: names are cut to 60 characters");
}

// ---- Obsidian commands: which ids the allowlist lets pi run
{
	check(!commandAllowed("", "editor:toggle-source") && !commandAllowed("  \n# editor:*\n", "editor:toggle-source"), "commands: an empty list (or only comments) allows nothing");
	check(commandAllowed("*", "anything:at-all") && commandAllowed("editor:*\napp:reload", "app:reload") && commandAllowed("editor:*", "Editor:Toggle-Source"), "commands: * matches all, a prefix glob its ids, case ignored");
	check(!commandAllowed("editor:*", "workspace:split") && !commandAllowed("editor:toggle", "editor:toggle-source") && !commandAllowed("a.b", "aXb"), "commands: no partial or prefix match without *, and a dot is a dot");
}

// ---- obsidian_search: ranked sections from the note index
{
	// A note the way VaultSearch hands it over: headings found by their line, the body after the properties.
	const note = (path, text, extra = {}) => {
		const headings = [...text.matchAll(/^(#+) (.*)$/gm)].map((m) => ({ level: m[1].length, heading: m[2], offset: m.index }));
		const bodyStart = text.startsWith("---\n") ? text.indexOf("\n---\n", 4) + 5 : 0;
		return { path, names: [path.split("/").pop().replace(/\.md$/, "")], tags: [], text, bodyStart, headings, ...extra };
	};
	const index = new SearchIndex();
	index.put(note("Projects/Budget.md", "---\nsecretword: yes\n---\n# Budget\n\nWhat this is for.\n\n## Quarterly planning\n\nWe plan the quarterly budget here.\nTwo lines of it.\n\n## Travel\n\nFlights and hotels.\n"));
	index.put(note("Journal/2026-09-01.md", "Walked the dog. Thought about the budget for a while, then about travel.\n"));
	index.put(note("Areas/Trips.md", "Where we went.\n", { names: ["Trips", "Travel"] }));
	const search = (query, options = {}, links = {}) => index.search(query, { limit: 8, ...options }, links);

	const quarterly = search("quarterly budget").hits;
	check(quarterly[0]?.path === "Projects/Budget.md" && quarterly[0].headings.join(" > ") === "Budget > Quarterly planning", "search: the section matching every word comes first, with the headings above it", JSON.stringify(quarterly[0]));
	check(quarterly[0].startLine === 8 && quarterly[0].endLine === 11, "search: a hit gives the lines to read for its section, counted in the whole file (properties included)", `${quarterly[0].startLine}-${quarterly[0].endLine}`);
	check(quarterly[0].snippet.includes("quarterly budget"), "search: the snippet shows where the words are", quarterly[0].snippet);
	check(search("plann").hits[0]?.headings.at(-1) === "Quarterly planning", "search: a word also finds longer words that start with it");
	const travel = search("travel").hits.map((h) => h.path);
	check(travel.indexOf("Areas/Trips.md") >= 0 && travel.indexOf("Areas/Trips.md") < travel.indexOf("Journal/2026-09-01.md"), "search: a match in a note's name or alias outranks one in running text", travel.join());
	check(search("secretword").hits.length === 0, "search: the properties block is not searched as text");
	check(search("budget", { folder: "/Journal/" }).hits.every((h) => h.path.startsWith("Journal/")) && search("budget", { folder: "Journal" }).hits.length === 1, "search: a folder narrows the search to notes below it");
	check(search("  ,. ").hits.length === 0, "search: no words, no hits");

	const accents = new SearchIndex();
	accents.put(note("Recipes/\u00dcz\u00fcm re\u00e7eli.md", "Grape jam, the slow way.\n"));
	accents.put(note("Journal/Monday.md", "Bought uzum at the market.\n"));
	accents.put(note("Journal/Tuesday.md", "\u0130\u0130 \u00df\u00df \ud83d\ude00 \u00d6\u011fretmen said \u00dcZ\u00dcM would come with the I\u015eIK project.\n"));
	const paths = (query) => accents.search(query, { limit: 8 }, {}).hits.map((h) => h.path).sort().join();
	const all = "Journal/Monday.md,Journal/Tuesday.md,Recipes/\u00dcz\u00fcm re\u00e7eli.md";
	check(paths("\u00dcz\u00fcm") === all && paths("uzum") === all, "search: accents and case don't matter, either way round", paths("uzum"));
	check(paths("\u0131\u015f\u0131k") === "Journal/Tuesday.md" && paths("isik") === "Journal/Tuesday.md", "search: Turkish dotless and dotted i match plain i");
	const tuesday = accents.search("uzum", { limit: 8 }, {}).hits.find((h) => h.path === "Journal/Tuesday.md");
	check(tuesday?.snippet.includes("said \u00dcZ\u00dcM would"), "search: the snippet shows the words as written, even after characters that fold oddly", tuesday?.snippet);

	index.put(note("Journal/2026-09-01.md", "Nothing about money today.\n"));
	index.remove("Projects/Budget.md");
	check(search("budget").hits.length === 0, "search: a changed or removed note is found only as it is now");

	const repeated = Array.from({ length: 5 }, (_, i) => `## Part ${i}\n\nzebra notes ${i}\n`).join("\n");
	index.put(note("Zoo.md", repeated));
	index.put(note("Other.md", "A zebra once.\n"));
	check(search("zebra").hits.filter((h) => h.path === "Zoo.md").length === 2 && search("zebra").hits.some((h) => h.path === "Other.md"), "search: at most two sections of one note, so others get a look in");

	const long = Array.from({ length: 60 }, (_, i) => `Paragraph ${i} of ordinary words about nothing in particular.`).join("\n\n") + "\n\nThe giraffe comes last.\n";
	index.put(note("Long.md", long));
	const giraffe = search("giraffe").hits[0];
	check(giraffe?.path === "Long.md" && giraffe.startLine > 1 && giraffe.endLine === long.trimEnd().split("\n").length && giraffe.endLine - giraffe.startLine < 60, "search: a long section is cut into parts, and a hit points at the part with the word", JSON.stringify(giraffe));

	index.put(note("Ideas/A.md", "compost heap ideas\n"));
	index.put(note("Ideas/B.md", "compost heap ideas\n"));
	index.put(note("Ideas/C.md", "compost heap ideas\n"));
	const links = { "Ideas/A.md": { "Ideas/C.md": 1, "Garden.md": 1 }, "Ideas/B.md": { "Garden.md": 2 }, "Garden.md": { "Ideas/C.md": 1 }, "Ideas/C.md": { "photo.png": 1 } };
	const compost = search("compost heap", {}, links);
	check(compost.hits[0]?.path !== "Ideas/B.md" && compost.hits.at(-1)?.path === "Ideas/B.md", "search: among equal matches, notes linked with the other results rank higher", compost.hits.map((h) => h.path).join());
	check(compost.related.length === 1 && compost.related[0].path === "Garden.md" && compost.related[0].linkedHits === 3, "search: a note linked with several results, either way, is suggested; attachments aren't", JSON.stringify(compost.related));
}

// ---- trimming old tool output before each model call
{
	let onContext;
	trimToolOutput({ on: (event, handler) => event === "context" && (onContext = handler) });
	const big = "x".repeat(5000);
	// Each turn: the user asks, pi reads a note (big) and lists a folder (small), then answers.
	const turn = (n) => [
		{ role: "user", content: `question ${n}`, timestamp: n },
		{ role: "assistant", content: [{ type: "toolCall", id: `r${n}`, name: "read", arguments: { path: `note-${n}.md`, limit: 400 } }, { type: "toolCall", id: `l${n}`, name: "ls", arguments: {} }], timestamp: n },
		{ role: "toolResult", toolCallId: `r${n}`, toolName: "read", content: [{ type: "text", text: big }], isError: false, timestamp: n },
		{ role: "toolResult", toolCallId: `l${n}`, toolName: "ls", content: [{ type: "text", text: "a.md" }], isError: false, timestamp: n },
		{ role: "assistant", content: [{ type: "text", text: `answer ${n}` }], timestamp: n },
	];
	const conversation = (turns) => Array.from({ length: turns }, (_, i) => turn(i + 1)).flat();
	const trimmedReads = (messages) => messages.filter((m) => m.role === "toolResult" && m.toolName === "read" && m.content[0].text !== big).length;

	check(onContext({ type: "context", messages: conversation(5) }) === undefined, "trim: a short conversation goes out as it is");
	const six = conversation(6);
	const sent = onContext({ type: "context", messages: six }).messages;
	const standIn = sent.find((m) => m.toolCallId === "r1").content[0].text;
	check(trimmedReads(sent) === 3 && sent.find((m) => m.toolCallId === "r4").content[0].text === big, "trim: big output of older turns is trimmed, the latest three turns go whole");
	check(standIn.includes('read(path="note-1.md", limit="400")') && standIn.includes("5000 characters"), "trim: the stand-in names the call and its size, so pi can run it again", standIn);
	check(sent.find((m) => m.toolCallId === "l1").content[0].text === "a.md" && six.find((m) => m.toolCallId === "r1").content[0].text === big, "trim: small output stays, and the session's own messages are left untouched");
	const counts = [7, 8, 9].map((turns) => trimmedReads(onContext({ type: "context", messages: conversation(turns) }).messages));
	check(counts.join() === "3,3,6", "trim: the trimmed part grows in steps of three turns, so the cached prompt changes rarely", counts.join());
	const withImage = conversation(6);
	withImage[2] = { ...withImage[2], content: [{ type: "image", data: "AAAA", mimeType: "image/png" }] };
	check(onContext({ type: "context", messages: withImage }).messages[2].content[0].text.includes("1 image"), "trim: an old screenshot is trimmed whatever its size");
	const withErr = conversation(6);
	withErr[2] = { ...withErr[2], isError: true, content: [{ type: "text", text: "ENOENT: file missing\n" + big }] };
	const errStandIn = onContext({ type: "context", messages: withErr }).messages[2].content[0].text;
	check(errStandIn.includes("Error: ENOENT: file missing"), "trim: bulky error stand-in preserves the first error line", errStandIn);
}

// ---- harness engineering: MCP cap, verify-on-stop, loop guard, friction retro, handoff/evaluator, hashline
{
	const { readFileSync } = await import("fs");
	// MCP payload cap & temp spill
	check(capMcpText("obsidian_search", "short", 100, work) === "short", "mcp cap: short payloads pass through untouched");
	const huge = "A".repeat(400) + "MIDDLE".repeat(100) + "Z".repeat(400);
	const capped = capMcpText("browser_read", huge, 600, work);
	const spillMatch = capped.match(/Full output saved to (\S+)/);
	check(capped.length < huge.length && Boolean(spillMatch) && readFileSync(spillMatch[1], "utf8") === huge, "mcp cap: oversized output spills full text to a temp file and returns head+tail preview");

	// File-mutating path extraction
	check(extractTouchedPath("edit_file", { Path: "Notes/A.md" }) === "Notes/A.md" && extractTouchedPath("hashline_edit", { path: "x.ts" }) === "x.ts" && extractTouchedPath("read", { path: "x.ts" }) === null, "harness: detects file-mutating tools across Pi, Agy, and hashline");

	// Verify-on-stop oracle runner
	const passRes = await runVerifyCommand("echo 'VERIFY OK'", work, process.env);
	check(passRes.ok && passRes.exitCode === 0 && passRes.summary === "VERIFY OK", "verify oracle: captures passing command summary");
	const failRes = await runVerifyCommand("echo 'ERROR note.md: missing up' && exit 1", work, process.env);
	const retryPrompt = formatVerifyRetryPrompt("scripts/verify.sh", failRes, 1, 2);
	check(!failRes.ok && failRes.exitCode === 1 && retryPrompt.includes("attempt 1/2") && retryPrompt.includes("ERROR note.md: missing up"), "verify oracle: failing command builds concise retry prompt");

	// LoopGuard: doom loop + severe loop + step budget + reset on success
	const guard = new LoopGuard();
	guard.onToolStart("c1", "edit", { path: "a.md" }, 0);
	check(guard.onToolEnd("c1", "edit", true, "target not found", 3) === null, "loop guard: 1st error is ignored");
	guard.onToolStart("c2", "edit", { path: "a.md" }, 0);
	check(guard.onToolEnd("c2", "edit", true, "target not found", 3) === null, "loop guard: 2nd error is ignored");
	guard.onToolStart("c3", "edit", { path: "a.md" }, 0);
	const doom = guard.onToolEnd("c3", "edit", true, "target not found", 3);
	check(doom?.kind === "doom_loop" && doom.count === 3, "loop guard: 3rd identical failure raises doom_loop");
	guard.onToolStart("c4", "edit", { path: "a.md" }, 0);
	guard.onToolEnd("c4", "edit", true, "target not found", 3);
	guard.onToolStart("c5", "edit", { path: "a.md" }, 0);
	const severe = guard.onToolEnd("c5", "edit", true, "target not found", 3);
	check(severe?.kind === "severe_loop" && severe.count === 5, "loop guard: sustained retries escalate to severe_loop");
	guard.reset();
	guard.onToolStart("b1", "read", { path: "a" }, 2);
	const budget = guard.onToolStart("b2", "read", { path: "b" }, 2);
	check(budget?.kind === "budget" && budget.count === 2, "loop guard: enforces per-turn tool call budget");

	// Friction log + /retro + Handoff + Blind Evaluator prompts
	let log = [];
	for (let i = 0; i < 105; i++) log = appendFriction(log, { ts: i, kind: "tool_error", backend: "pi", tool: "edit", detail: `err ${i}` });
	check(log.length === 100 && log[0].ts === 5, "friction log: caps persisted history at 100 entries");
	const retro = buildRetroPrompt(log.slice(-2), log, "Main");
	check(retro.includes("tool_error:edit ×100") && retro.includes("mechanical harness fix"), "retro: highlights recurring patterns and demands mechanical fixes");
	const sampleMsgs = [
		{ role: "user", content: "<obsidian-context>\nActive note: X.md\n</obsidian-context>\n\nBuild the oracle" },
		{ role: "assistant", content: [{ type: "text", text: "Created verify script." }] },
	];
	const handoff = buildHandoffPrompt({ title: "Oracle", messages: sampleMsgs, editedFiles: ["scripts/verify.sh"], friction: log.slice(-1) });
	check(handoff.includes("Build the oracle") && handoff.includes("scripts/verify.sh") && handoff.includes("Dead ends & friction"), "handoff: generates structured fresh-context contract");
	const evalPrompt = buildEvaluatorPrompt({ title: "Oracle", messages: sampleMsgs, editedFiles: ["scripts/verify.sh"], verifyCommand: ".agents/scripts/verify_vault.sh" });
	check(evalPrompt.includes("default FAIL") && evalPrompt.includes(".agents/scripts/verify_vault.sh") && !evalPrompt.includes("Created verify script."), "blind evaluator: excludes generator claims and includes spec + verify oracle");

	// Hashline read/edit
	const src = "alpha\nbeta\ngamma\ndelta";
	const formatted = formatHashlines(src);
	const h2 = lineHash("beta");
	const h3 = lineHash("gamma");
	const h4 = lineHash("delta");
	check(formatted.text.includes(`2:${h2}|beta`), "hashline: formats <line>:<2-hex-hash>|text anchors");
	const edited = applyHashlineEdits(src, [
		{ op: "replace", start: `2:${h2}`, end: `3:${h3}`, content: "BETA\nGAMMA" },
		{ op: "insert_after", anchor: `4:${h4}`, content: "epsilon" },
	]);
	check(edited.content === "alpha\nBETA\nGAMMA\ndelta\nepsilon" && edited.applied === 2, "hashline: applies multi-hunk replace + insert_after atomically bottom-up");
	const deleted = applyHashlineEdits(src, [{ op: "delete", start: `2:${h2}` }]);
	check(deleted.content === "alpha\ngamma\ndelta", "hashline: deletes anchored line cleanly");
	let staleThrew = "";
	try {
		applyHashlineEdits(src, [{ op: "replace", start: "2:00", content: "bad" }]);
	} catch (err) {
		staleThrew = err.message;
	}
	check(staleThrew.includes("Hash mismatch") && staleThrew.includes(`2:${h2}|beta`), "hashline: rejects stale hash and returns fresh anchors around mismatch");
	let overlapThrew = false;
	try {
		applyHashlineEdits(src, [
			{ op: "replace", start: `2:${h2}`, end: `3:${h3}`, content: "x" },
			{ op: "delete", start: `3:${h3}` },
		]);
	} catch {
		overlapThrew = true;
	}
	check(overlapThrew, "hashline: rejects overlapping edit spans before mutating");

	// Subagent transcript completion detection
	check(!isTranscriptFinished(parseTranscript('{"type":"USER_INPUT","status":"DONE","content":"check claims"}\n')), "subagent status: USER_INPUT alone is still running");
	check(!isTranscriptFinished(parseTranscript('{"type":"PLANNER_RESPONSE","status":"DONE","tool_calls":[{"name":"read_file"}]}\n')), "subagent status: PLANNER_RESPONSE with tool_calls is still running");
	check(!isTranscriptFinished(parseTranscript('{"type":"PLANNER_RESPONSE","status":"DONE","tool_calls":[{"name":"read_file"}]}\n{"type":"GENERIC","status":"DONE","content":"file contents"}\n')), "subagent status: trailing GENERIC tool output is still running");
	check(isTranscriptFinished(parseTranscript('{"type":"USER_INPUT","status":"DONE"}\n{"type":"PLANNER_RESPONSE","status":"DONE","tool_calls":[],"content":"All verified."}\n')), "subagent status: terminal PLANNER_RESPONSE with 0 tool_calls is finished");
	check(!isTranscriptFinished(parseTranscript('{"type":"PLANNER_RESPONSE","status":"DONE","tool_calls":[]}\n{"type":"USER_INPUT","status":"DONE","content":"follow up"}\n')), "subagent status: revived subagent with new USER_INPUT is running again");
	check(parentTranscriptReceivedFrom('{"type":"SYSTEM_MESSAGE","content":"[Message] sender=sub-1234 content=done"}\n', "sub-1234"), "subagent status: detects completion from parent transcript sender=<id>");
	check(parentTranscriptReceivedFrom('{"type":"SYSTEM_MESSAGE","created_at":"2026-11-27T12:00:00Z","content":"All your subagents and background tasks have been stopped"}\n', "sub-1234", Date.parse("2026-11-27T11:59:00Z")), "subagent status: detects server-restart stop notice after subagent start");
	check(!parentTranscriptReceivedFrom('{"type":"SYSTEM_MESSAGE","created_at":"2026-11-27T11:00:00Z","content":"All your subagents and background tasks have been stopped"}\n', "sub-1234", Date.parse("2026-11-27T11:59:00Z")), "subagent status: ignores older server-restart notices from before subagent start");
	check(parentTranscriptReceivedFrom('{"type":"GENERIC","created_at":"2026-11-27T12:00:00Z","content":"Successfully killed 1 subagent(s).\\nKilled roles: Blind Claim Verifier"}\n', "", Date.parse("2026-11-27T11:59:00Z"), "Blind Claim Verifier"), "subagent status: detects killed subagent by role when conversationId is missing");

	// Parent transcript pairing + SYSTEM_MESSAGE brain directory fallback (matches real Antigravity subagent transcripts)
	const fakeBrain = join(work, "fake-brain");
	const parentCid = "11111111-1111-1111-1111-111111111111";
	const childCid = "22222222-2222-2222-2222-222222222222";
	const child2Cid = "33333333-3333-3333-3333-333333333333";
	mkdirSync(join(fakeBrain, parentCid, ".system_generated", "logs"), { recursive: true });
	mkdirSync(join(fakeBrain, childCid, ".system_generated", "logs"), { recursive: true });
	mkdirSync(join(fakeBrain, child2Cid, ".system_generated", "logs"), { recursive: true });
	const nowIso = new Date().toISOString();
	const parentTranscript = [
		JSON.stringify({ type: "PLANNER_RESPONSE", status: "DONE", created_at: nowIso, tool_calls: [{ name: "invoke_subagent", args: { Prompt: '"Verify file hello.txt"', Role: '"Quick Reader"' } }] }),
		JSON.stringify({ type: "GENERIC", status: "DONE", created_at: nowIso, content: `Created the following subagent:\n{\n  "conversationId": "${childCid}"\n}` }),
	].join("\n") + "\n";
	writeFileSync(join(fakeBrain, parentCid, ".system_generated", "logs", "transcript.jsonl"), parentTranscript);
	writeFileSync(
		join(fakeBrain, childCid, ".system_generated", "logs", "transcript.jsonl"),
		[
			JSON.stringify({ type: "SYSTEM_MESSAGE", status: "DONE", created_at: nowIso, content: `[Message] sender=${parentCid} content=Verify file hello.txt` }),
			JSON.stringify({ type: "PLANNER_RESPONSE", status: "DONE", created_at: nowIso, tool_calls: [], content: "Done." }),
		].join("\n") + "\n",
	);
	writeFileSync(
		join(fakeBrain, child2Cid, ".system_generated", "logs", "transcript.jsonl"),
		[
			JSON.stringify({ type: "SYSTEM_MESSAGE", status: "DONE", created_at: nowIso, content: `[Message] sender=${parentCid} content=Inspect fallback transcript` }),
			JSON.stringify({ type: "PLANNER_RESPONSE", status: "DONE", created_at: nowIso, tool_calls: [], content: "Fallback done." }),
		].join("\n") + "\n",
	);
	check(
		findSubagentConversationIdInParent(parentTranscript, { label: "Quick Reader", prompt: "Verify file hello.txt", startedAt: Date.now() }) === childCid,
		"subagent status: extracts conversationId from parent transcript invoke_subagent pairing",
	);
	const subViaParent = { toolCallId: "tc-sub-1", label: "Quick Reader", typeName: "research", model: "flash_lite", prompt: "Verify file hello.txt", startedAt: Date.now() };
	const doneViaParent = await checkSubagentFinished(subViaParent, `acp:${parentCid}`, fakeBrain);
	check(doneViaParent && subViaParent.conversationId === childCid, "subagent status: resolves conversationId via parent transcript and detects finished subagent");
	const subViaFallback = { toolCallId: "tc-sub-2", label: "Fallback", typeName: "research", model: "flash_lite", prompt: "Inspect fallback transcript", startedAt: Date.now() };
	const resolvedFallback = await resolveSubagentTranscriptPath(subViaFallback, `acp:${parentCid}`, fakeBrain);
	const doneViaFallback = await checkSubagentFinished(subViaFallback, `acp:${parentCid}`, fakeBrain);
	check(Boolean(resolvedFallback) && subViaFallback.conversationId === child2Cid && doneViaFallback, "subagent status: fallback brain scan matches SYSTEM_MESSAGE subagent transcripts");

	// Unified diff builder + ACP edit_file undo support
	const udiff = formatUnifiedDiff("hello.txt", "line1\nline2\nline3\nline4\nline5\nline6\n", "line1\nline2\nLINE3\nline4\nline5\nline6\n", 1);
	check(udiff.includes("@@ -2,3 +2,3 @@") && udiff.includes("-line3") && udiff.includes("+LINE3") && !udiff.includes("-line1"), "acp diff: formats compact unified diff with context instead of dumping full file", udiff);
	const agyEditFile = join(work, "agy-edited.md");
	writeFileSync(agyEditFile, "alpha\nbeta\ngamma\n");
	const agySnapBefore = snapshotBefore(agyEditFile);
	writeFileSync(agyEditFile, "alpha\nBETA\ngamma\n");
	const agySnapAfter = snapshotAfter(agySnapBefore, "edit_file", { Path: agyEditFile, Target: "beta", Replacement: "BETA" });
	check(agySnapAfter?.before === "alpha\nbeta\ngamma\n" && agySnapAfter?.after === "alpha\nBETA\ngamma\n", "undo: edit_file with Target/Replacement captures before and after");
	const agyLateBefore = snapshotBefore(agyEditFile); // simulates race where file was already modified
	const agyDiffRecovered = snapshotAfter(agyLateBefore, "edit_file", { Path: agyEditFile }, { oldText: "alpha\nbeta\ngamma\n", newText: "alpha\nBETA\ngamma\n" });
	check(agyDiffRecovered?.before === "alpha\nbeta\ngamma\n" && agyDiffRecovered?.after === "alpha\nBETA\ngamma\n", "undo: edit_file recovers exact before/after from ACP diff block when snapshotBefore races");

	const priorCtx = buildPriorConversationContext([
		{ role: "user", content: "First question", timestamp: 1 },
		{ role: "assistant", content: [{ type: "text", text: "First answer" }] },
	]);
	check(priorCtx.includes("<prior-conversation-context>") && priorCtx.includes("First question") && priorCtx.includes("First answer"), "acp edit: serializes prior conversation context cleanly");
}

// ---- undo for pi's edits: what the panel keeps of a file around an edit or write
{
	const file = join(work, "edited.md");
	writeFileSync(file, "one two three");
	let snap = snapshotBefore(file);
	writeFileSync(file, "one 2 three");
	let done = snapshotAfter(snap, "edit", { oldText: "two", newText: "2" });
	check(done?.before === "one two three" && done.after === "one 2 three" && unchangedSince(done), "undo: an edit seen from before keeps both versions");
	// The before reading came after pi had already written: recovered from the arguments.
	snap = snapshotBefore(file);
	done = snapshotAfter(snap, "edit", { oldText: "two", newText: "2" });
	check(done?.before === "one two three" && done.after === "one 2 three", "undo: a late reading is recovered from the edit's own old and new text");
	check(snapshotAfter(snapshotBefore(file), "edit", { oldText: "x", newText: "e" }) === undefined, "undo: not offered when the new text isn't in the file exactly once");
	const fresh = join(work, "fresh.md");
	snap = snapshotBefore(fresh);
	writeFileSync(fresh, "new");
	done = snapshotAfter(snap, "write", { content: "new" });
	check(snap.before === null && done?.after === "new", "undo: a write that created the file remembers it wasn't there");
	check(snapshotAfter(snapshotBefore(fresh), "write", { content: "new" }) === undefined, "undo: a write seen too late (nothing changed) offers nothing");
	writeFileSync(fresh, "changed by hand");
	check(!unchangedSince(done), "undo: a file changed since the edit is recognised");
}

// ---- a conversation as a note, and the note ↔ session link
{
	const messages = [
		{ role: "user", content: "<obsidian-context>\nActive note: Inbox/Todo.md\nSelected text:\nbuy milk\n</obsidian-context>\n\nWhat's this?" },
		{ role: "assistant", content: [{ type: "thinking", thinking: "private" }, { type: "toolCall", id: "1", name: "read", arguments: { path: "Inbox/Todo.md" } }, { type: "text", text: "A shopping list.  " }] },
		{ role: "toolResult", toolCallId: "1", toolName: "read", content: [{ type: "text", text: "secret output" }], isError: false },
		{ role: "user", content: [{ type: "image", data: "…", mimeType: "image/png" }] },
		{ role: "assistant", content: [{ type: "text", text: "" }], stopReason: "aborted" },
	];
	const note = transcriptMarkdown(messages, "Milk", "/s/2026-01-01_abc.jsonl", new Date("2026-09-22T10:00:00Z"), "Pi");
	check(note.startsWith("---\npi-session: 2026-01-01_abc.jsonl\nexported: 2026-09-22\n---\n\n# Milk\n\n**You**\n\n*Looking at [[Inbox/Todo]], with a selection*\n\nWhat's this?\n\n---\n\n**Pi**\n\n> ⚙ `read` Inbox/Todo.md\n\nA shopping list.\n"), "export: properties, title, turns with context, tool calls as asides", JSON.stringify(note.slice(0, 200)));
	check(!note.includes("private") && !note.includes("secret output") && !note.includes("**Pi**\n\n\n"), "export: thinking, tool output and empty turns stay out");
	check(transcriptMarkdown(messages, "Milk", null, new Date("2026-09-22T10:00:00Z"), "Agy").includes("**Agy**"), "export: uses the active backend label");
	check(backendLabel("pi") === "Pi" && backendLabel("acp") === "Agy", "backendLabel: maps pi -> Pi and acp -> Agy");
	mkdirSync(join(work, "sessions-a"), { recursive: true });
	writeFileSync(join(work, "sessions-a", "one.jsonl"), "");
	check(resolveLinked("one.jsonl", [null, join(work, "nope"), join(work, "sessions-a")]) === join(work, "sessions-a", "one.jsonl") && resolveLinked("two.jsonl", [join(work, "sessions-a")]) === null, "link: a stored file name is found in the first folder that has it");
	check(resolveLinked(join(work, "sessions-a", "one.jsonl"), []) && !resolveLinked("/nowhere/x.jsonl", []), "link: an absolute value stands on its own");
	check(sessionDirs("/a", "/b/x.jsonl").join() === "/a,/b" && sessionDirs("/a", "/a/x.jsonl").join() === "/a" && sessionDirs("/a", "").join() === "/a", "link: folders to search are the configured one and the last session's, once each");
}

// ---- editing a sent message: finding it in the session, and the words it goes out with again
{
	const entry = (id, parentId, message, type = "message") => ({ type, id, parentId, message });
	const user = (timestamp) => ({ role: "user", content: "again", timestamp });
	// Two branches share the first prompt; the session is on the one ending in "b2".
	const entries = [entry("m", null, undefined, "model_change"), entry("u1", "m", user(1)), entry("a1", "u1", { role: "assistant", content: [], timestamp: 2 }), entry("x2", "a1", user(3)), entry("b2", "a1", user(3))];
	check(entryIdOf(user(1), entries, "b2") === "u1", "edit: a message is found by its timestamp, walking back from the leaf");
	check(entryIdOf(user(3), entries, "b2") === "b2", "edit: a message is looked up on the branch the session is on, not an abandoned one");
	check(entryIdOf(user(2), entries, "b2") === null && entryIdOf(user(1), entries, null) === null && entryIdOf({ role: "user", content: "" }, entries, "b2") === null, "edit: not found for an assistant's timestamp, an empty session, or a message without a timestamp");
	const sent = withContext("What's this?", { project: "[[Projects/Alpha]]", projectMode: "initial" });
	check(rewordMessage(sent, "And that?") === withContext("And that?", { project: "[[Projects/Alpha]]", projectMode: "initial" }), "edit: the new words go out with the context prefix of the original");
	const legacySent = "<obsidian-context>\nActive note: Inbox/Todo.md\nSelected text:\nbuy milk\n</obsidian-context>\n\nWhat's this?";
	check(rewordMessage(legacySent, "And that?") === "<obsidian-context>\nActive note: Inbox/Todo.md\nSelected text:\nbuy milk\n</obsidian-context>\n\nAnd that?", "edit: legacy active-note context blocks are preserved when rewording historical messages");
	check(rewordMessage(sent, "/compact") === "/compact" && rewordMessage("plain", "new") === "new", "edit: a slash command goes out bare, as does a message that had no context");
	const sysPrompt = buildSystemPrompt("Notes", "");
	check(sysPrompt.includes("vault root ('.')") && sysPrompt.includes("recursive searches across the home directory") && !sysPrompt.includes("the active note"), "buildSystemPrompt: scopes searches to the vault, forbids home directory scans, and no longer advertises active-note injection");
	check(typeof DEFAULT_SHELL_TIMEOUT_SECONDS === "number" && DEFAULT_SHELL_TIMEOUT_SECONDS > 0, "DEFAULT_SHELL_TIMEOUT_SECONDS is configured", `${DEFAULT_SHELL_TIMEOUT_SECONDS}s`);

	// Delta project scope injection, brief cards, and transcript state reconstruction.
	const pInit = planProjectScopeInjection("[[Projects/Alpha]]", undefined, sameProject);
	check(pInit.inject === true && pInit.mode === "initial" && pInit.nextLastInjected === "[[Projects/Alpha]]", "project-delta: injects initial scope on first turn / post-compaction");
	const pSame = planProjectScopeInjection("[[Projects/Alpha]]", pInit.nextLastInjected, sameProject);
	check(pSame.inject === false && pSame.nextLastInjected === "[[Projects/Alpha]]", "project-delta: omits project scope when unchanged on subsequent turns");
	const pChanged = planProjectScopeInjection("[[Projects/Beta]]", pSame.nextLastInjected, sameProject);
	check(pChanged.inject === true && pChanged.mode === "changed" && pChanged.nextLastInjected === "[[Projects/Beta]]", "project-delta: injects changed scope when switched mid-session");
	const pCleared = planProjectScopeInjection(null, pChanged.nextLastInjected, sameProject);
	check(pCleared.inject === true && pCleared.mode === "cleared" && pCleared.nextLastInjected === null, "project-delta: announces cleared scope once when removed");
	const pStillCleared = planProjectScopeInjection(null, pCleared.nextLastInjected, sameProject);
	check(pStillCleared.inject === false && pStillCleared.nextLastInjected === null, "project-delta: does not repeat cleared notice on subsequent turns");
	const pReassigned = planProjectScopeInjection("[[Projects/Alpha]]", pStillCleared.nextLastInjected, sameProject);
	check(pReassigned.inject === true && pReassigned.mode === "changed" && pReassigned.nextLastInjected === "[[Projects/Alpha]]", "project-delta: announces reassigned scope after clearing");
	const pEmptyFresh = planProjectScopeInjection(null, undefined, sameProject);
	check(pEmptyFresh.inject === false && pEmptyFresh.nextLastInjected === undefined, "project-delta: fresh unassigned session injects nothing");

	const msgInitial = withContext("Hello", { project: "[[Projects/Alpha]]", projectMode: "initial", projectBrief: "Status: active\nGoal: Build Alpha." });
	const msgChanged = withContext("Switch", { project: "[[Projects/Beta]]", projectMode: "changed", projectBrief: "Goal: Build Beta." });
	const msgCleared = withContext("Unscoped", { projectMode: "cleared" });
	check(
		msgInitial.includes("Project scope: [[Projects/Alpha]]\nProject brief:\nStatus: active\nGoal: Build Alpha.") &&
			splitContext(msgInitial).text === "Hello",
		"withContext: formats initial project scope with brief card and splitContext strips it cleanly",
	);
	check(
		msgChanged.includes("Project scope changed to: [[Projects/Beta]]\nProject brief:\nGoal: Build Beta.") &&
			msgCleared === "<obsidian-context>\nProject scope cleared\n</obsidian-context>\n\nUnscoped",
		"withContext: formats changed and cleared project scope modes",
	);
	check(
		extractProjectScope(msgInitial).project === "[[Projects/Alpha]]" &&
			extractProjectScope(msgChanged).project === "[[Projects/Beta]]" &&
			extractProjectScope(msgCleared).present === true &&
			extractProjectScope(msgCleared).project === null &&
			extractProjectScope("plain message").present === false,
		"extractProjectScope: parses initial, changed, cleared, and absent project headers",
	);
	check(
		lastInjectedProjectFromMessages([
			{ role: "user", content: msgInitial },
			{ role: "assistant", content: "ok" },
			{ role: "user", content: [{ type: "text", text: "Follow up without header" }] },
		]) === "[[Projects/Alpha]]" &&
			lastInjectedProjectFromMessages([
				{ role: "user", content: msgInitial },
				{ role: "user", content: msgChanged },
				{ role: "user", content: msgCleared },
			]) === null &&
			lastInjectedProjectFromMessages([{ role: "user", content: "No project" }]) === undefined,
		"lastInjectedProjectFromMessages: reconstructs last injected project state from transcript",
	);

	const briefFromCallout = extractProjectBrief(
		"---\nstatus: active\nup: \"[[Projects]]\"\n---\n\n> [!abstract] Goal\n> Build a native plugin.\n>\n> **Repo:** ~/Projects/demo\n\n## Details\nIgnored body.",
		{ status: "active", up: "[[Projects]]" },
	);
	check(
		briefFromCallout === "Status: active | Up: [[Projects]]\nBuild a native plugin.\n\n**Repo:** ~/Projects/demo",
		"extractProjectBrief: extracts frontmatter metadata and leading callout without later sections",
		briefFromCallout ?? "null",
	);
	const briefFromPara = extractProjectBrief("# Heading\n\nFirst paragraph summary.\n\n## Next\nOther text.", null);
	check(briefFromPara === "First paragraph summary.", "extractProjectBrief: falls back to opening paragraph when no callout exists");
	const briefCapped = extractProjectBrief("word ".repeat(300), null, 80);
	check(Boolean(briefCapped) && briefCapped.length <= 80 && briefCapped.endsWith("…"), "extractProjectBrief: caps output length cleanly");

	// Subtopic branching: branch stack, parent history boundary, and finished branch turn reconstruction.
	const branchTree = [
		entry("u1", null, { role: "user", content: "Main question", timestamp: 10 }),
		entry("a1", "u1", { role: "assistant", content: [{ type: "text", text: "Main answer" }], timestamp: 20 }),
		{ type: "custom", id: "anc1", parentId: "a1", customType: BRANCH_ANCHOR_TYPE, data: {} },
		{ type: "custom", id: "st1", parentId: "anc1", customType: BRANCH_START_TYPE, data: { anchorId: "anc1" } },
		entry("u2_old", "st1", { role: "user", content: "Replaced subtopic question", timestamp: 30 }),
		entry("a2_old", "u2_old", { role: "assistant", content: [{ type: "text", text: "Replaced subtopic answer" }], timestamp: 40 }),
		entry("u2", "st1", { role: "user", content: "Subtopic question", timestamp: 31 }),
		entry("a2", "u2", { role: "assistant", content: [{ type: "text", text: "Subtopic answer" }], timestamp: 41 }),
		{ type: "custom", id: "anc2", parentId: "a2", customType: BRANCH_ANCHOR_TYPE, data: {} },
		{ type: "custom", id: "st2", parentId: "anc2", customType: BRANCH_START_TYPE, data: { anchorId: "anc2" } },
		entry("u3", "st2", { role: "user", content: "Nested subtopic", timestamp: 50 }),
	];
	check(activePathOf(branchTree, "a2").map((e) => e.id).join() === "u1,a1,anc1,st1,u2,a2", "branch: activePathOf follows parent pointers from root to leaf, skipping replaced turns");
	const stackAtNested = activeBranchesOf(branchTree, "u3");
	check(stackAtNested.length === 2 && stackAtNested[0].anchorId === "anc1" && stackAtNested[0].messageCount === 3 && stackAtNested[1].anchorId === "anc2" && stackAtNested[1].messageCount === 1, "branch: nested subtopic branches form a stack with exact message counts");
	check(entryIdOf({ role: "user", content: "", timestamp: 50 }, branchTree, "u3") === "u3" && entryIdOf({ role: "user", content: "", timestamp: 31 }, branchTree, "u3") === null && entryIdOf({ role: "user", content: "", timestamp: 10 }, branchTree, "u3") === null, "branch: only user messages inside the innermost active branch are editable");
	// Discarding the outer branch moves leafId back to anc1, popping the branch.
	check(activeBranchesOf(branchTree, "anc1").length === 0, "branch: discarding back to anchor pops the branch from the active stack");
	// Finishing the outer branch appends a branch_summary entry at anc1 pointing to fromId = a2.
	const finishedTree = [
		...branchTree,
		{ type: "branch_summary", id: "bs1", parentId: "anc1", fromId: "a2", summary: "The user explored a different conversation branch before returning here.\nSummary of that exploration:\n\n## Goal\nSubtopic summary." },
	];
	check(activeBranchesOf(finishedTree, "bs1").length === 0, "branch: finishing a branch pops it from the active stack");
	const turns = branchTurnsOf("a2", finishedTree);
	check(turns.length === 2 && turns[0].role === "user" && turns[0].content === "Subtopic question" && turns[1].role === "assistant", "branch: branchTurnsOf reconstructs the kept turns of a finished branch and omits replaced ones");
	check(cleanBranchSummary(finishedTree.at(-1).summary) === "## Goal\nSubtopic summary.", "branch: cleanBranchSummary strips Pi's default preamble");
}

// ---- tabs: what the title shows for the tabs out of sight, and what the layout brings back
{
	const tabs = (...statuses) => statuses.map((status) => ({ status }));
	check(summarize(tabs("idle", "unloaded")) === null, "idle and unloaded tabs need no mark");
	const busy = summarize(tabs("working", "idle", "working"));
	check(busy?.status === "working" && busy.count === 2, "working tabs are counted", busy?.label);
	const mixed = summarize(tabs("working", "unread", "asking", "working"));
	check(mixed?.status === "asking" && mixed.count === 1 && mixed.label === "Other tabs: 1 waiting for you, 1 finished, 2 working", "a question outranks finished and working tabs", mixed?.label);

	const saved = savedTabsFrom({ tabs: [{ sessionFile: "/s/a.jsonl", title: "A" }, { title: "no file" }, { sessionFile: "/s/b.jsonl" }], active: 1 });
	check(saved?.tabs.length === 2 && saved.tabs[1].title === "" && saved.active === 1, "saved tabs: entries without a file are dropped");
	check(savedTabsFrom({ sessionFile: "/s/old.jsonl" })?.tabs[0].sessionFile === "/s/old.jsonl", "saved tabs: a single-session layout from before tabs still opens");
	const layout = { main: { type: "split", children: [{ type: "leaf", id: "m1", state: { type: "markdown", state: { file: "a.md" } } }] }, right: { type: "split", children: [{ type: "tabs", children: [
		{ type: "leaf", id: "old1", state: { type: "pi-agent-chat", state: { tabs: [{ sessionFile: "/s/a.jsonl", title: "A" }, { sessionFile: "/s/b.jsonl", title: "B" }], active: 1 }, icon: "pi" } },
		{ type: "leaf", id: "new1", state: { type: "pi-workbench-chat", state: { tabs: [{ sessionFile: "/s/b.jsonl", title: "B" }] } } },
		{ type: "leaf", id: "theirs", state: { type: "pi-agent-chat", state: { conversation: "someone else's plugin" } } },
	] }] } };
	const old = panelsIn(layout, "pi-agent-chat");
	check(old.length === 1 && old[0].id === "old1" && old[0].tabs.map((t) => t.title).join() === "A,B", "old panels are found in a saved layout by view type; a pane whose state isn't ours is left out");
	check(savedTabsFrom({ fresh: true })?.tabs.length === 0 && savedTabsFrom({}) === null && savedTabsFrom(null) === null, "saved tabs: fresh panel vs. no saved state");
}

// ---- projects: loaded/unloaded catalog, merges, labels, groups, organize prompt
{
	const cat = normalizeProjectCatalog({
		loaded: ["[[Projects/Agent Workbench]]", "Projects/Agent Workbench.md"],
		hidden: ["[[Projects/Agent Workbench]]", "[[Projects/Old Archive]]"],
		groups: [{ name: "Coding", projects: ["[[Projects/Agent Workbench]]", "[[Projects/Engram]]"] }],
		labels: { "[[Projects/GTA VI larp runbook]]": "GTA VI" },
		merges: { "[[Projects/GTA VI logs]]": "[[Projects/GTA VI larp runbook]]" },
	});
	check(cat.loaded.length === 1 && cat.loaded[0] === "[[Projects/Agent Workbench]]", "projects: loaded list deduplicates equivalent paths and wikilinks");
	check(!isProjectHidden("[[Projects/Agent Workbench]]", cat) && isProjectHidden("[[Projects/Old Archive]]", cat), "projects: loaded project is never hidden");
	check(canonicalProjectKey("[[Projects/GTA VI logs]]", cat) === "[[Projects/GTA VI larp runbook]]", "projects: merges map child note to parent project");
	check(sameProject("[[Projects/GTA VI logs]]", "[[Projects/GTA VI larp runbook]]", cat), "projects: sameProject honors catalog merges");
	check(projectDisplayName("[[Projects/GTA VI logs]]", cat) === "GTA VI", "projects: display name resolves through merge to custom label");
	check(projectGroupOf("[[Projects/Engram]]", cat) === "Coding" && isProjectLoaded("[[Projects/Agent Workbench]]", cat), "projects: group and loaded lookup work");
	const patched = applyProjectCatalogPatch(cat, { loaded: ["[[Projects/Engram]]"] });
	check(isProjectLoaded("[[Projects/Engram]]", patched) && !isProjectLoaded("[[Projects/Agent Workbench]]", patched) && patched.groups.length === 1, "projects: partial patch updates loaded while preserving groups");
	const reset = applyProjectCatalogPatch(cat, { loaded: [], replace: true });
	check(reset.loaded.length === 0 && reset.groups.length === 0 && Object.keys(reset.merges).length === 0, "projects: replace patch resets unspecified catalog fields");
	const prompt = buildOrganizeProjectsPrompt({
		userInstruction: "Group by theme",
		projects: [{ key: "[[Projects/Engram]]", label: "Engram", notePath: "Projects/Engram.md", folder: "Projects", status: "active", count: 2, loaded: true, hidden: false, group: "Coding", mergedCount: 0 }],
		catalog: cat,
		activeProject: "[[Projects/Engram]]",
	});
	check(prompt.includes("obsidian_projects") && prompt.includes("Group by theme") && prompt.includes("[[Projects/Engram]]"), "projects: organize prompt includes instruction, catalog, and obsidian_projects tool guidance");

	// Fast-path session project lookup uses cached briefProjectBySession map without scanning vault files.
	let scannedVault = false;
	const fakeApp = {
		vault: { getMarkdownFiles: () => { scannedVault = true; return []; } },
	};
	const briefMap = new Map([["acp:sess-42", "[[Projects/GTA VI logs]]"]]);
	const resolved = resolveSessionProject(fakeApp, "acp:sess-42", {}, "Conversations", cat, briefMap);
	check(resolved === "[[Projects/GTA VI larp runbook]]" && !scannedVault, "projects: resolveSessionProject resolves via brief map without scanning vault");

	// Session metadata inheritance across ACP rewind, Pi clone/fork, and session/load fallback.
	const inheritedMap = { "acp:orig-1": "[[Projects/GTA VI logs]]" };
	const r1 = inheritSessionProjectEntry(inheritedMap, "acp:orig-1", "acp:rewound-2", { catalog: cat });
	check(
		r1.changed && inheritedMap["acp:rewound-2"] === "[[Projects/GTA VI larp runbook]]",
		"projects: inheritSessionProjectEntry carries project to rewound ACP session and canonicalizes merges",
	);
	const r2 = inheritSessionProjectEntry(inheritedMap, "acp:unmapped", "acp:rewound-3", {
		fallbackProject: "[[Projects/Agent Workbench]]",
		catalog: cat,
	});
	check(
		r2.changed && inheritedMap["acp:rewound-3"] === "[[Projects/Agent Workbench]]",
		"projects: inheritSessionProjectEntry uses fallbackProject when source only came from brief/tab state",
	);
	const r3 = inheritSessionProjectEntry(inheritedMap, "acp:orig-1", "acp:rewound-3", { catalog: cat });
	check(
		!r3.changed && inheritedMap["acp:rewound-3"] === "[[Projects/Agent Workbench]]",
		"projects: inheritSessionProjectEntry does not overwrite an existing assignment on target session",
	);

	// Project note rename migrates activeProject, sessionProjects, and catalog entries cleanly.
	const renameState = {
		activeProject: "[[Projects/nativ64 vkx runbook]]",
		sessionProjects: {
			"acp:a": "[[Projects/nativ64 vkx runbook]]",
			"acp:b": "[[Projects/nativ64]]",
			"acp:c": "nativ64 vkx runbook",
		},
		projectCatalog: normalizeProjectCatalog({
			loaded: ["[[Projects/nativ64 vkx runbook]]", "[[Projects/nativ64]]"],
			custom: [],
			groups: [{ name: "Gaming", projects: ["[[Projects/nativ64 vkx runbook]]", "[[Projects/nativ64]]"] }],
			hidden: [],
			labels: { "[[Projects/nativ64 vkx runbook]]": "nativ64" },
			merges: { "[[Projects/nativ64 old log]]": "[[Projects/nativ64 vkx runbook]]" },
		}),
	};
	const renamed = renameProjectKeyInSettings(renameState, "Projects/nativ64 vkx runbook.md", "Projects/nativ64.md");
	check(
		renamed.changed &&
			renamed.activeProject === "[[Projects/nativ64]]" &&
			renamed.sessionProjects["acp:a"] === "[[Projects/nativ64]]" &&
			renamed.sessionProjects["acp:c"] === "nativ64 vkx runbook" &&
			renamed.projectCatalog.loaded.length === 1 &&
			renamed.projectCatalog.loaded[0] === "[[Projects/nativ64]]" &&
			renamed.projectCatalog.groups[0].projects.length === 1 &&
			!("[[Projects/nativ64]]" in renamed.projectCatalog.labels) &&
			renamed.projectCatalog.merges["[[Projects/nativ64 old log]]"] === "[[Projects/nativ64]]",
		"projects: renameProjectKeyInSettings migrates activeProject, sessions, catalog, merges, and drops redundant label",
	);
}

// ---- performance: O(1) tail intent extraction & idle background agent reaper
{
	const bigThinking = "Old paragraph line.\n".repeat(6000) + "## Checking **final** step. Now verifying cache!\n\n";
	const t0 = Date.now();
	const intent = extractIntentLine(bigThinking);
	const dt = Date.now() - t0;
	check(intent === "Now verifying cache!" && dt < 50, "perf: extractIntentLine extracts last sentence from 120KB thinking text quickly", `${dt}ms`);
	const trailingBlanks = "First line.\nLast real thought." + "\n".repeat(1500);
	check(extractIntentLine(trailingBlanks) === "Last real thought.", "perf: extractIntentLine falls back cleanly when tail is all whitespace");

	const now = 1_000_000;
	const tabs = [
		{ index: 0, isActive: true, canAutoUnload: true, lastActiveAt: now - 999_999 }, // active: never unload
		{ index: 1, isActive: false, canAutoUnload: false, lastActiveAt: now - 999_999 }, // busy/subagent: never unload
		{ index: 2, isActive: false, canAutoUnload: true, lastActiveAt: now - 10_000 }, // most recent idle bg (warm)
		{ index: 3, isActive: false, canAutoUnload: true, lastActiveAt: now - 60_000 }, // 2nd idle bg (over cap=1)
		{ index: 4, isActive: false, canAutoUnload: true, lastActiveAt: now - 700_000 }, // oldest idle bg (over cap + TTL)
	];
	const cap1 = pickIdleTabsToUnload(tabs, { maxIdleBackground: 1, idleTtlMs: 600_000, now });
	check(JSON.stringify(cap1) === JSON.stringify([3, 4]), "idleReaper: keeps active, busy, and newest warm background tab; unloads older idle tabs", JSON.stringify(cap1));
	const cap0 = pickIdleTabsToUnload(tabs, { maxIdleBackground: 0, idleTtlMs: 600_000, now });
	check(JSON.stringify(cap0) === JSON.stringify([2, 3, 4]), "idleReaper: maxIdleBackground=0 unloads all idle background tabs but spares active and busy", JSON.stringify(cap0));
	const ttlOnly = pickIdleTabsToUnload(tabs, { maxIdleBackground: -1, idleTtlMs: 600_000, now });
	check(JSON.stringify(ttlOnly) === JSON.stringify([4]), "idleReaper: unlimited cap still respects idle TTL", JSON.stringify(ttlOnly));
}

// ---- question cards: the panel's decoder against the real encoder in rpiv-ask-user-question
{
	const fallback = join(homedir(), ".pi/agent/npm/node_modules/@juicesharp/rpiv-ask-user-question/rpc-fallback.ts");
	if (!existsSync(fallback)) {
		console.log("SKIP  rpiv-ask-user-question is not installed; question decoding not checked");
	} else {
		const out = join(work, "fallback.mjs");
		await esbuild.build({ entryPoints: [fallback], bundle: true, platform: "node", format: "esm", outfile: out, logLevel: "error", packages: "external" });
		const { runRpcQuestionnaire } = await import(pathToFileURL(out).href);
		const seen = {};
		// Stands in for the panel: decode what the extension sends, "click" by returning what the card would.
		const ui = {
			select: async (title, options) => {
				const { header, body } = splitHeader(title);
				const { question, previews } = splitPreviews(body);
				seen.select = { header, question, options: parseOptions(options, previews) };
				return seen.select.options[1].value;
			},
			input: async (title, placeholder) => {
				seen.multi = parseMultiSelect({ method: "input", title, placeholder });
				seen.multiHeader = seen.multi && splitHeader(seen.multi.question);
				return "1,3";
			},
		};
		const result = await runRpcQuestionnaire(ui, {
			questions: [
				{ header: "Library", question: "Which date library?", options: [{ label: "dayjs", description: "Small and familiar" }, { label: "date-fns", description: "Tree-shakeable — functional", preview: "import { format } from 'date-fns'\n\nformat(d, 'P')" }] },
				{ header: "Scope", question: "Which folders?", multiSelect: true, options: [{ label: "Journal", description: "Daily notes" }, { label: "People", description: "Contacts" }, { label: "Projects", description: "Active work" }] },
			],
		});
		const s = seen.select;
		check(s?.header === "Library" && s.question === "Which date library?", "question card: header chip and question are separated", `${s?.header} / ${s?.question}`);
		check(s?.options.length === 3 && s.options[0].label === "dayjs" && s.options[0].description === "Small and familiar", "question card: options split into label and description");
		check(s?.options[1].description === "Tree-shakeable — functional", "question card: a description containing a dash survives", s?.options[1].description);
		check(s?.options[1].preview.includes("format(d, 'P')") && s.options[0].preview === "", "question card: previews attach to their option");
		check(s?.options[2].description === "" && /type/i.test(s.options[2].label), "question card: the free-text row is kept", s?.options[2].label);
		const m = seen.multi;
		check(m?.options.map((o) => o.label).join() === "Journal,People,Projects" && seen.multiHeader.header === "Scope" && seen.multiHeader.body === "Which folders?", "multi-select: decoded into checkboxes, typing instructions dropped");
		check(result.answers[0]?.answer === "date-fns" && result.answers[0].kind === "option", "round trip: clicking option 2 answers with its label", result.answers[0]?.answer);
		check(result.answers[1]?.selected?.join() === "Journal,Projects" && !result.cancelled, "round trip: ticking boxes 1 and 3 selects those labels", result.answers[1]?.selected?.join());
		const combined = await runRpcQuestionnaire(
			{
				select: async () => "1",
				input: async () => "1,3; custom answer",
			},
			{
				questions: [
					{ header: "Scope", question: "Which folders?", multiSelect: true, options: [{ label: "Journal", description: "Daily notes" }, { label: "People", description: "Contacts" }, { label: "Projects", description: "Active work" }] },
				],
			},
		);
		check(
			combined.answers[0]?.selected?.join() === "Journal,Projects" && combined.answers[0]?.answer === "custom answer",
			"round trip: selection and custom answer submit together in multi-select",
			`${combined.answers[0]?.selected?.join()} / ${combined.answers[0]?.answer}`,
		);
		check(parseMultiSelect({ method: "input", title: "Enter a value", placeholder: "type something..." }) === null, "an ordinary input is not mistaken for a multi-select");
		check(parseMultiSelect({ method: "input", title: "Which?\n\n1. A\n2. B", placeholder: "1,3; custom answer" }) !== null, "multi-select: accepts rpiv 2.13.6+ placeholder");
		check(parseMultiSelect({ method: "input", title: "Which?\n\n1. A\n2. B", placeholder: "1,3" }) !== null, "multi-select: accepts legacy 1,3 placeholder");
		const plain = parseOptions(["Allow", "Block"], new Map());
		check(plain[0].label === "Allow" && plain[0].value === "Allow" && plain[0].description === "", "an ordinary select keeps its options as they are");
	}
}

// ---- tasks and tool cards
{
	const details = { action: "update", tasks: [{ id: 1, subject: "Write parser", status: "completed" }, { id: 2, subject: "Add tests", activeForm: "Adding tests", status: "in_progress", blockedBy: [1] }, { junk: true }], nextId: 3 };
	check(tasksFrom(details)?.length === 2 && tasksFrom({}) === null && tasksFrom(null) === null, "task snapshot is read from details.tasks, junk ignored");
	const stateEntry = { type: "custom", customType: "rpiv-todo-state", data: details };
	check(tasksFrom(stateEntry.data)?.length === 2, "todo: snapshot is read from rpiv-todo-state custom entry data");
	const todo = TOOL_RENDERERS.todo;
	check(todo.summary({ action: "create", subject: "Write parser" }) === "Write parser", "todo card: create shows the task");
	check(todo.summary({ action: "update", id: 2, status: "in_progress" }) === "#2 → in progress", "todo card: update shows id until the result arrives");
	check(todo.summary({ action: "update", id: 2, status: "in_progress" }, { details }) === "Add tests → in progress", "todo card: update names the task once the snapshot is in");
	check(TOOL_RENDERERS.web_search.summary({ query: "obsidian bases" }, { details: { resultCount: 5 } }) === "obsidian bases · 5 results", "web_search card: query and result count");
	check(TOOL_RENDERERS.ask_user_question.summary({ questions: [{ question: "A?" }, { question: "B?" }] }) === "A? (+1)", "ask_user_question card: first question and count");
}

// ---- MCP availability: the probe is a real `initialize`, against real listeners
{
	const { createServer } = await import("http");
	let lastBody = "";
	const listen = (status) =>
		new Promise((res) => {
			const server = createServer((req, reply) => {
				let body = "";
				req.on("data", (d) => (body += d)).on("end", () => {
					lastBody = body;
					reply.statusCode = status;
					reply.end(status === 200 ? '{"jsonrpc":"2.0","id":1,"result":{}}' : "");
				});
			});
			server.listen(0, "127.0.0.1", () => res(server));
		});
	const [ok, needsAuth, notMcp] = await Promise.all([listen(200), listen(401), listen(404)]);
	const url = (server) => `http://127.0.0.1:${server.address().port}/mcp`;
	const vault = join(work, "vault");
	mkdirSync(vault);
	check((await vaultMcpServers(vault)).length === 0, "mcp: a vault without .mcp.json has nothing to check");
	check(
		!hasLegacyMcpCommand([{ name: "mcp", source: "extension", sourceInfo: { path: "builtin:mcp", source: "builtin" } }]) &&
			hasLegacyMcpCommand([{ name: "mcp", source: "extension", sourceInfo: { path: "/x/node_modules/pi-mcp-adapter/index.ts", source: "npm:pi-mcp-adapter" } }]) &&
			!hasLegacyMcpCommand([]),
		"mcp: only the legacy adapter's /mcp is asked to reconnect .mcp.json servers, not pi's built-in one",
	);
	writeFileSync(join(vault, ".mcp.json"), JSON.stringify({ mcpServers: {
		working: { type: "http", url: url(ok) },
		auth: { type: "http", url: url(needsAuth) },
		squatter: { type: "http", url: url(notMcp) },
		dead: { type: "http", url: "http://127.0.0.1:1/mcp" },
		off: { type: "http", url: "http://127.0.0.1:1/mcp", disabled: true },
		stdio: { command: "npx", args: ["some-server"] },
	} }));
	check((await vaultMcpServers(vault)).map((s) => s.name).join() === "working,auth,squatter,dead", "mcp: only enabled HTTP servers are checked (stdio and disabled skipped)");
	check((await probeMcp(url(ok))) === null && JSON.parse(lastBody).method === "initialize", "mcp: the probe is an MCP initialize request, and a 200 means usable");
	check((await probeMcp(url(needsAuth))) === null, "mcp: a server asking for auth is up (auth is the adapter's job)");
	const bad = await unusableMcpServers(vault);
	check(bad.map((s) => s.name).join() === "squatter,dead", "mcp: reported: the port answering 404 and the dead one", bad.map((s) => `${s.name}: ${s.reason}`).join(" | "));
	const okUrl = url(ok);
	await new Promise((r) => ok.close(r));
	check((await probeMcp(okUrl)) !== null, "mcp: the working server is reported once it stops");
	needsAuth.close();
	notMcp.close();
}

// ---- required extensions, against the real `pi list`
{
	const sample = "User packages:\n  npm:@juicesharp/rpiv-todo\n    /u/.pi/agent/npm/node_modules/@juicesharp/rpiv-todo\n  git:github.com/x/y (filtered)\n    /u/.pi/agent/git/github.com/x/y\n  ../../Projects/rpiv-mono/packages/rpiv-web-tools\n    /u/Projects/rpiv-mono/packages/rpiv-web-tools\n";
	const parsed = parsePiList(sample);
	check(parsed.length === 3 && parsed[1].source === "git:github.com/x/y", "pi list: sources paired with paths, (filtered) stripped");
	const found = findRequired(parsed);
	check(found.get("rpiv-todo")?.source.startsWith("npm:") && found.get("rpiv-web-tools")?.source.startsWith("../") && found.get("rpiv-btw") === null, "requirements: a local checkout counts as installed; absent ones are missing");
	check(!REQUIRED_PACKAGES.includes("pi-mcp-adapter") && !found.has("pi-mcp-adapter"), "requirements: native MCP does not require an adapter package");
	const commands = manualInstallCommands(["rpiv-todo"], true);
	check(commands.join("\n") === "pi install -l npm:@juicesharp/rpiv-todo\npi install -l git:github.com/kepano/obsidian-skills", "requirements: manual setup commands target this vault and use the canonical sources");
	check(!["ensure", "install", "remove", "update", "installSkills"].some((name) => name in Requirements.prototype), "requirements: package access is inspection-only");
}

// ---- mobile bundle and remote server (HTTP /api + WebSocket /rpc)
{
	const { readFileSync } = await import("fs");
	const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
	check(manifest.isDesktopOnly === false, "manifest: isDesktopOnly is false so Obsidian Mobile loads the plugin");

	// Bundle src/main.ts the same way esbuild.config.mjs does, then evaluate it in an isolated
	// VM without Node's Buffer or process globals, with a mobile-only require("obsidian").
	const { runInNewContext } = await import("vm");
	const mobileBundle = join(work, "mobile-main.cjs");
	await esbuild.build({
		entryPoints: [join(root, "src/main.ts")],
		bundle: true,
		external: ["obsidian"],
		format: "cjs",
		target: "es2020",
		outfile: mobileBundle,
		logLevel: "error",
		plugins: [bundledFiles, mobileShims],
	});
	const mobileCode = readFileSync(mobileBundle, "utf8");
	const mobileRequire = (id) => {
		if (id === "obsidian") {
			return {
				Platform: { isMobile: true, isDesktop: false },
				FileSystemAdapter: class {},
				Plugin: class {
					constructor(app, manifestObj) {
						this.app = app;
						this.manifest = manifestObj;
					}
					addChild() {}
					registerView() {}
					registerHoverLinkSource() {}
					addSettingTab() {}
					addRibbonIcon() {}
					registerObsidianProtocolHandler() {}
					addCommand() {}
					registerEvent() {}
					async loadData() {
						return {};
					}
				},
				ItemView: class {},
				PluginSettingTab: class {},
				Modal: class {},
				FuzzySuggestModal: class {},
				Component: class {
					registerEvent() {}
				},
				TFile: class {},
				Notice: class {},
				Menu: class {},
				Setting: class {},
				MarkdownView: class {},
				MarkdownRenderer: {},
				Keymap: {},
				addIcon: () => {},
				setIcon: () => {},
				prepareFuzzySearch: () => () => null,
				normalizePath: (p) => p,
				getAllTags: () => [],
				moment: () => ({ startOf: () => ({ diff: () => 0 }), fromNow: () => "now" }),
			};
		}
		throw new Error(`Cannot find module '${id}'`);
	};
	const mobileModule = { exports: {} };
	const sandbox = {
		window: {},
		document: {},
		navigator: {},
		URL,
		URLSearchParams,
		TextDecoder,
		TextEncoder,
		Uint8Array,
		ArrayBuffer,
		Blob,
		Promise,
		Map,
		Set,
		WeakMap,
		WeakSet,
		Error,
		TypeError,
		RegExp,
		Date,
		Math,
		JSON,
		Object,
		Array,
		String,
		Number,
		Boolean,
		Symbol,
		Proxy,
		Reflect,
		parseInt,
		parseFloat,
		isNaN,
		isFinite,
		setTimeout,
		clearTimeout,
		setInterval,
		clearInterval,
		console,
		crypto: globalThis.crypto,
		WebSocket: globalThis.WebSocket,
		fetch: globalThis.fetch,
		module: mobileModule,
		exports: mobileModule.exports,
		require: mobileRequire,
	};
	sandbox.globalThis = sandbox;
	sandbox.window = sandbox;
	runInNewContext(mobileCode, sandbox);
	const MobilePlugin = mobileModule.exports.default ?? mobileModule.exports;
	const mobileInstance = new MobilePlugin(
		{
			vault: { adapter: {}, getName: () => "MobileVault", on: () => ({}) },
			metadataCache: { on: () => ({}) },
			workspace: { onLayoutReady: () => {}, on: () => ({}) },
		},
		manifest,
	);
	await mobileInstance.onload();
	check(typeof MobilePlugin === "function" && mobileInstance.hasLocalFs === false && mobileInstance.isRemote === true, "mobile bundle: loads and runs onload() in a browser VM without Node globals or Electron");

	// Reload and session reselection: a tab that holds a session file must be allowed to resume
	// its own session on reload/connect, while blocking any second tab from taking the same file.
	{
		const fakeTabA = { heldSessionFile: "/s/active.jsonl" };
		const fakeTabB = { heldSessionFile: "/s/other.jsonl" };
		const fakeView = {
			tabFor(sessionFile, except) {
				return [fakeTabA, fakeTabB].find((t) => t !== except && t.heldSessionFile === sessionFile) ?? null;
			},
			heldSessionFiles(except) {
				return [fakeTabA, fakeTabB].filter((t) => t !== except).flatMap((t) => t.heldSessionFile ?? []);
			},
		};
		mobileInstance.chatViews = () => [fakeView];
		check(
			mobileInstance.canRestoreTab("/s/active.jsonl") === false &&
				mobileInstance.canRestoreTab("/s/active.jsonl", fakeTabA) === true &&
				mobileInstance.canRestoreTab("/s/active.jsonl", fakeTabB) === false,
			"reload/restore: canRestoreTab excludes the requesting tab itself so reload and addTab keep their session, while still blocking other tabs",
		);
		const dupTab = { heldSessionFile: "/s/active.jsonl" };
		const viewWithDup = {
			tabFor(sessionFile, except) {
				return [fakeTabA, dupTab].find((t) => t !== except && t.heldSessionFile === sessionFile) ?? null;
			},
		};
		mobileInstance.chatViews = () => [viewWithDup];
		check(
			mobileInstance.holderOf("/s/active.jsonl", fakeTabA)?.tab === dupTab,
			"holderOf: checks remaining tabs in the same view when excluding a tab",
		);
	}

	// URL and token helpers
	const tok = generateServerToken();
	check(tok.length === 48 && tokensMatch(tok, tok) && !tokensMatch(tok, "wrong") && !tokensMatch("", ""), "remote auth: token generation and constant-time comparison");
	check(
		normalizeHttpUrl("100.64.1.2") === `http://100.64.1.2:${DEFAULT_SERVER_PORT}` &&
			normalizeHttpUrl("ws://100.64.1.2:4000/") === "http://100.64.1.2:4000" &&
			normalizeWsUrl("http://100.64.1.2:31415", "/rpc", "abc") === "ws://100.64.1.2:31415/rpc?token=abc",
		"remote URLs: bare Tailscale IPs, ws:// and http:// normalize cleanly",
	);

	// ACP elicitation schema parser: pairs qN + qN_other into single/multi fields and preserves generic fields
	{
		const fields = parseElicitationFields({
			type: "object",
			properties: {
				q1: { type: "string", title: "Color?", oneOf: [{ const: "1", title: "Red" }, { const: "2", title: "Blue" }] },
				q1_other: { type: "string", title: "Other" },
				q2: { type: "array", title: "Fruits?", items: { anyOf: [{ const: "1", title: "Apple" }, { const: "2", title: "Banana" }] } },
				q2_other: { type: "string", title: "Other" },
				confirmFlag: { type: "boolean", title: "Proceed?" },
			},
			required: ["q1"],
		});
		check(
			fields.length === 3 &&
				fields[0].kind === "single" &&
				fields[0].otherKey === "q1_other" &&
				fields[0].required === true &&
				fields[1].kind === "multi" &&
				fields[1].otherKey === "q2_other" &&
				fields[2].kind === "boolean",
			"parseElicitationFields: pairs single/multi _other inputs and handles generic types",
		);
	}

	// Remote Agy (ACP) over WebSocket using a mock `agy acp` script
	const mockAgyScript = join(work, "mock-agy.mjs");
	const mockAgyBin = join(work, "mock-agy");
	writeFileSync(
		mockAgyScript,
		`import * as readline from "readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let sessionSeq = 0;
let activeSession = "mock-acp-1";
let lastSystemPromptAppend = "";
let sawFormCapability = false;
let currentThought = "high";
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
const configOptions = () => [
	{ id: "model", name: "Model", category: "model", type: "select", currentValue: "gemini-4-neon", options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }] },
	{ id: "thought_level", name: "Thinking Level", category: "thought_level", type: "select", currentValue: currentThought, options: [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }, { value: "high", name: "High" }] },
];
const models = () => ({
	availableModels: [
		{ modelId: "gemini-4-neon-low", name: "Gemini 4 Neon (Low)" },
		{ modelId: "gemini-4-neon-medium", name: "Gemini 4 Neon (Medium)" },
		{ modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
	],
	currentModelId: "gemini-4-neon-" + currentThought,
});
let activeSlowTimer = null;
let activeSlowId = null;
rl.on("line", (line) => {
	if (!line.trim()) return;
	const msg = JSON.parse(line);
	if (msg.method === "initialize") {
		sawFormCapability = Boolean(msg.params?.clientCapabilities?.elicitation?.form);
		send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } });
	} else if (msg.method === "session/new") {
		sessionSeq++;
		activeSession = "mock-acp-" + sessionSeq;
		lastSystemPromptAppend = String(msg.params?._meta?.antigravity?.systemPrompt?.append ?? "");
		send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: activeSession, models: models(), configOptions: configOptions() } });
	} else if (msg.method === "session/load") {
		activeSession = msg.params?.sessionId || activeSession;
		send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: activeSession, models: models(), configOptions: configOptions() } });
	} else if (msg.method === "session/set_model") {
		send({ jsonrpc: "2.0", id: msg.id, result: {} });
	} else if (msg.method === "session/set_config_option") {
		if (msg.params?.configId === "thought_level") currentThought = msg.params.value;
		send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: configOptions() } });
	} else if (msg.method === "session/cancel") {
		if (activeSlowTimer && activeSlowId !== null) {
			clearTimeout(activeSlowTimer);
			activeSlowTimer = null;
			const cancelledId = activeSlowId;
			activeSlowId = null;
			send({ jsonrpc: "2.0", id: cancelledId, result: { stopReason: "cancelled" } });
		}
	} else if (msg.method === "session/prompt") {
		const promptId = msg.id;
		const promptText = String(msg.params?.prompt?.[0]?.text ?? "");
		if (promptText.startsWith("check-prior:")) {
			const hasPrior = lastSystemPromptAppend.includes("<prior-conversation-context>") && lastSystemPromptAppend.includes("Remote Agy reply");
			send({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: [{ type: "text", text: hasPrior ? "PRIOR_OK:" + promptText.slice(12) : "PRIOR_MISSING" }] } } });
			send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn" } });
			return;
		}
		if (promptText.startsWith("slow:")) {
			const tag = promptText.slice(5);
			activeSlowId = promptId;
			send({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: [{ type: "text", text: "Working:" + tag }] } } });
			activeSlowTimer = setTimeout(() => {
				activeSlowTimer = null;
				activeSlowId = null;
				send({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: [{ type: "text", text: " Done:" + tag }] } } });
				send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn" } });
			}, 250);
			return;
		}
		if (promptText.startsWith("echo:")) {
			send({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: [{ type: "text", text: "Echo:" + promptText.slice(5) }] } } });
			send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn" } });
			return;
		}
		send({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "session_info_update", title: "Agy Auto Title" } } });
		send({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "usage_update", used: 50000, size: 1000000 } } });
		send({
			jsonrpc: "2.0",
			method: "session/update",
			params: { update: { sessionUpdate: "agent_thought_chunk", content: [{ type: "text", text: "Thinking..." }] } },
		});
		send({
			jsonrpc: "2.0",
			method: "session/update",
			params: {
				update: {
					sessionUpdate: "tool_call",
					toolCallId: "tc-steps",
					name: "update_steps",
					title: "Run update_steps",
					rawInput: { steps: [{ title: "Inspect ACP", status: "done" }, { title: "Ask user", status: "in_progress" }] },
				},
			},
		});
		send({
			jsonrpc: "2.0",
			method: "session/update",
			params: { update: { sessionUpdate: "tool_call_update", toolCallId: "tc-steps", name: "update_steps", status: "completed" } },
		});
		send({
			jsonrpc: "2.0",
			method: "session/update",
			params: { update: { sessionUpdate: "tool_call", toolCallId: "tc-1", title: "Read file", rawInput: { path: "note.md" } } },
		});
		send({
			jsonrpc: "2.0",
			id: 9001,
			method: "session/request_permission",
			params: {
				toolCall: { title: "Allow Read file?" },
				options: [
					{ optionId: "allow", name: "Allow once", kind: "allow_once" },
					{ optionId: "deny", name: "Deny", kind: "reject_once" },
				],
			},
		});
		const onPerm = (permLine) => {
			if (!permLine.trim()) return;
			const resp = JSON.parse(permLine);
			if (resp.id !== 9001) return;
			rl.off("line", onPerm);
			send({
				jsonrpc: "2.0",
				method: "session/update",
				params: { update: { sessionUpdate: "tool_call_update", toolCallId: "tc-1", status: "completed", rawOutput: "ok" } },
			});
			send({
				jsonrpc: "2.0",
				method: "session/update",
				params: {
					update: {
						sessionUpdate: "tool_call",
						toolCallId: "tc-ask",
						name: "ask_question",
						title: "Run ask_question",
						rawInput: {
							questions: [
								{ question: "Color?", options: ["Red", "Blue"], is_multi_select: false },
								{ question: "Fruits?", options: ["Apple", "Banana", "Cherry"], is_multi_select: true },
							],
						},
					},
				},
			});
			send({
				jsonrpc: "2.0",
				id: "elicit-1",
				method: "elicitation/create",
				params: {
					sessionId: activeSession,
					toolCallId: "tc-ask",
					mode: "form",
					message: "The agent has 2 questions.",
					requestedSchema: {
						type: "object",
						properties: {
							q1: { type: "string", title: "Color?", oneOf: [{ const: "1", title: "Red" }, { const: "2", title: "Blue" }] },
							q1_other: { type: "string", title: "Other" },
							q2: { type: "array", title: "Fruits?", items: { anyOf: [{ const: "1", title: "Apple" }, { const: "2", title: "Banana" }, { const: "3", title: "Cherry" }] } },
							q2_other: { type: "string", title: "Other" },
						},
					},
				},
			});
			const onElicit = (elicitLine) => {
				if (!elicitLine.trim()) return;
				const eResp = JSON.parse(elicitLine);
				if (eResp.id !== "elicit-1") return;
				rl.off("line", onElicit);
				send({
					jsonrpc: "2.0",
					method: "session/update",
					params: { update: { sessionUpdate: "tool_call_update", toolCallId: "tc-ask", name: "ask_question", status: "completed" } },
				});
				const reply = sawFormCapability && eResp.result?.action === "accept" && eResp.result?.content?.q1 === "2" && eResp.result?.content?.q2_other === "Mango"
					? "Remote Agy reply"
					: "Unexpected elicitation response: " + JSON.stringify(eResp.result);
				send({
					jsonrpc: "2.0",
					method: "session/update",
					params: { update: { sessionUpdate: "agent_message_chunk", content: [{ type: "text", text: reply }] } },
				});
				send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn", usage: { inputTokens: 1000, outputTokens: 200, totalTokens: 1200 } } });
			};
			rl.on("line", onElicit);
		};
		rl.on("line", onPerm);
	}
});
`,
	);
	writeFileSync(mockAgyBin, `#!/bin/sh\nexec "${process.execPath}" "${mockAgyScript}" "$@"\n`);
	chmodSync(mockAgyBin, 0o755);
	const acpServerToken = generateServerToken();
	let acpServerRef = null;
	const acpServer = new PiRemoteServer({
		vaultName: () => "AcpVault",
		vaultPath: () => work,
		enabledModelPatterns: async () => [],
		sessionDirectories: () => [],
		lastSessionFile: () => "",
		heldSessionFiles: () => acpServerRef?.heldSessionFiles() ?? [],
		isSessionHeld: (file) => Boolean(acpServerRef?.isSessionHeld(file)),
		buildSpawnOptions: async () => {
			throw new Error("Pi not used in ACP test");
		},
		buildAcpSpawnOptions: async (sessionFile) => ({
			binary: mockAgyBin,
			args: [],
			cwd: work,
			env: process.env,
			sessionId: sessionFile?.startsWith("acp:") ? sessionFile.slice(4) : null,
			skipPermissions: false,
			mcpServers: [],
		}),
		piCommand: async () => ({ binary: "pi", env: process.env, cwd: work }),
		installedPackages: async () => [],
		trashSession: async () => {},
		swapVersion: async (snap) => snap,
	});
	acpServerRef = acpServer;
	const acpPort = await acpServer.start({ port: 0, bindHost: "127.0.0.1", token: acpServerToken });
	const acpRemote = new PiRemoteClient(() => ({ url: `ws://127.0.0.1:${acpPort}`, token: acpServerToken }));
	const acpRpc = new PiRpcClient("acp");
	const acpEvents = [];
	acpRpc.onEvent((e) => {
		acpEvents.push(e);
		if (e.type === "extension_ui_request") {
			if (e.method === "form") {
				acpRpc.respondToUi(e.id, { content: { q1: "2", q2: ["1", "3"], q2_other: "Mango" } });
			} else if (e.method === "select") {
				acpRpc.respondToUi(e.id, { value: "Allow once" });
			}
		}
	});
	await acpRpc.start(acpRemote.buildSpawnOptions(null, {}, "acp"));
	const acpState = await acpRpc.getState();
	const acpLevels = await acpRpc.getAvailableThinkingLevels();
	check(
		acpRpc.running &&
			acpRpc.backend === "acp" &&
			acpRpc.capabilities.queueing &&
			acpRpc.capabilities.thinkingLevels &&
			acpState.sessionFile === "acp:mock-acp-1" &&
			acpState.model?.id === "gemini-4-neon-high" &&
			acpState.thinkingLevel === "high" &&
			acpLevels.join(",") === "low,medium,high",
		"remote Agy: PiRpcClient('acp') connects over WebSocket, initializes ACP session, and reads thought_level configOptions",
	);
	await acpRpc.setThinkingLevel("medium");
	const acpStateAfterThought = await acpRpc.getState();
	check(
		acpStateAfterThought.thinkingLevel === "medium" && acpStateAfterThought.model?.id === "gemini-4-neon-medium",
		"remote Agy: setThinkingLevel updates thought_level via session/set_config_option",
	);
	check(acpServer.isSessionHeld("acp:mock-acp-1") && (await acpRemote.sessionExists("acp:mock-acp-1")), "remote Agy: tracks held acp session and session_exists returns true");

	const acpDup = new PiRpcClient("acp");
	let acpConflict = false;
	await acpDup.start(acpRemote.buildSpawnOptions("acp:mock-acp-1", {}, "acp")).catch(() => (acpConflict = true));
	check(acpConflict, "remote Agy: prevents a second client from opening an already held acp session");

	const acpSettled = new Promise((res) => acpRpc.onEvent((e) => e.type === "agent_settled" && res()));
	await acpRpc.prompt("hello agy");
	await Promise.race([acpSettled, new Promise((_, rej) => setTimeout(() => rej(new Error("timed out waiting for remote Agy turn")), 5000))]);
	const acpMsgs = await acpRpc.getMessages();
	const acpReplyText = acpMsgs.find((m) => m.role === "assistant")?.content?.find((b) => b.type === "text")?.text ?? "";
	const acpAskEnd = acpEvents.find((e) => e.type === "tool_execution_end" && e.toolName === "ask_question");
	const acpStepsEnd = acpEvents.find((e) => e.type === "tool_execution_end" && e.toolName === "update_steps");
	const acpStats = await acpRpc.getSessionStats();
	const acpStateAfterPrompt = await acpRpc.getState();
	check(
		acpEvents.some((e) => e.type === "extension_ui_request" && e.method === "select") &&
			acpEvents.some((e) => e.type === "extension_ui_request" && e.method === "form" && e.schema?.properties?.q1?.oneOf?.length === 2) &&
			!acpEvents.some((e) => e.type === "extension_ui_request" && e.method === "setTitle") &&
			acpAskEnd?.result?.details?.answers?.length === 2 &&
			acpAskEnd?.result?.details?.answers?.[0]?.answer === "Blue" &&
			acpStepsEnd?.result?.details?.tasks?.length === 2 &&
			acpStats.contextUsage?.percent === 5 &&
			!acpStateAfterPrompt.sessionName &&
			acpReplyText === "Remote Agy reply",
		"remote Agy: forwards native elicitation/create forms, records ask_question answers, maps update_steps, tracks usage & ignores auto-title",
	);
	await acpRpc.setSessionName("Manual Agy Title");
	check(
		(await acpRpc.getState()).sessionName === "Manual Agy Title",
		"remote Agy: manual setSessionName still sets sessionName",
	);

	let acpUnexpectedExit = false;
	let acpReattached = null;
	acpRpc.onExit((info) => {
		if (!info.expected) acpUnexpectedExit = true;
	});
	const acpReconnected = new Promise((res) => {
		acpRpc.onReconnected((reattached) => {
			acpReattached = reattached;
			acpRpc.finishRemoteSync();
			res();
		});
	});
	acpRpc.ws.close();
	const acpStateAfterReconnect = await acpRpc.getState();
	await acpReconnected;
	check(
		!acpUnexpectedExit && acpReattached === true && acpStateAfterReconnect.sessionFile === "acp:mock-acp-1",
		"remote Agy: unexpected WebSocket drop auto-reconnects and reattaches to running ACP session",
	);

	// Queue (followUp): runs queued message automatically after the active turn finishes.
	const qEventsStart = acpEvents.length;
	const waitSettled = () =>
		new Promise((res, rej) => {
			const timer = setTimeout(() => rej(new Error("timed out waiting for Agy queue/steer settle")), 5000);
			const off = acpRpc.onEvent((e) => {
				if (e.type === "agent_settled") {
					clearTimeout(timer);
					off();
					res(e);
				}
			});
		});
	const waitWorking = (tag) =>
		new Promise((res, rej) => {
			const timer = setTimeout(() => rej(new Error(`timed out waiting for Working:${tag}`)), 5000);
			const off = acpRpc.onEvent((e) => {
				if (e.type === "message_update" && e.assistantMessageEvent?.type === "text_delta" && e.assistantMessageEvent.delta.includes(`Working:${tag}`)) {
					clearTimeout(timer);
					off();
					res();
				}
			});
		});
	const followSettled = waitSettled();
	const followStarted = waitWorking("first");
	await acpRpc.prompt("slow:first");
	await followStarted;
	await acpRpc.followUp("echo:second");
	await followSettled;
	const followSlice = acpEvents.slice(qEventsStart);
	const followTexts = (await acpRpc.getMessages())
		.filter((m) => m.role === "assistant")
		.map((m) => m.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
	check(
		followSlice.some((e) => e.type === "queue_update" && e.followUp.includes("echo:second")) &&
			followSlice.filter((e) => e.type === "agent_settled").length === 1 &&
			followTexts.some((t) => t.includes("Done:first")) &&
			followTexts.some((t) => t.includes("Echo:second")),
		"remote Agy: followUp queues while streaming, emits queue_update, and drains after the active turn completes",
	);

	// Steer: cancels the active slow turn and immediately runs the steering message within one run.
	const steerStartIdx = acpEvents.length;
	const steerSettled = waitSettled();
	const steerStarted = waitWorking("third");
	await acpRpc.prompt("slow:third");
	await steerStarted;
	await acpRpc.steer("echo:pivoted");
	const steerEnd = await steerSettled;
	const steerSlice = acpEvents.slice(steerStartIdx);
	const steerTexts = (await acpRpc.getMessages())
		.filter((m) => m.role === "assistant")
		.map((m) => m.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
	check(
		steerSlice.some((e) => e.type === "queue_update" && e.steering.includes("echo:pivoted")) &&
			!steerEnd.aborted &&
			!steerTexts.some((t) => t.includes("Done:third")) &&
			steerTexts.some((t) => t.includes("Echo:pivoted")),
		"remote Agy: steer interrupts the active turn via session/cancel and immediately runs the steering prompt",
	);

	// clearQueue: removes queued followUp items before they run and returns them.
	const clearSettled = waitSettled();
	const clearStarted = waitWorking("fourth");
	await acpRpc.prompt("slow:fourth");
	await clearStarted;
	await acpRpc.followUp("echo:dropme");
	const cleared = await acpRpc.clearQueue();
	await clearSettled;
	const clearTexts = (await acpRpc.getMessages())
		.filter((m) => m.role === "assistant")
		.map((m) => m.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
	check(
		cleared.followUp.join(",") === "echo:dropme" &&
			cleared.steering.length === 0 &&
			!clearTexts.some((t) => t.includes("Echo:dropme")),
		"remote Agy: clearQueue drains pending items and prevents them from executing",
	);

	// Edit & rerun (rewindToMessage): truncates messages before the edited user message, starts a fresh ACP session
	// carrying prior turns in systemPromptAppend, and preserves thinking level.
	const msgsBeforeEdit = await acpRpc.getMessages();
	const secondUserMsg = msgsBeforeEdit.filter((m) => m.role === "user")[1];
	await acpRpc.rewindToMessage(secondUserMsg.timestamp);
	const msgsAfterRewind = await acpRpc.getMessages();
	const stateAfterRewind = await acpRpc.getState();
	const editSettled = waitSettled();
	await acpRpc.prompt("check-prior:edited-second");
	await editSettled;
	const msgsAfterEdit = await acpRpc.getMessages();
	const lastEditedReply = msgsAfterEdit
		.filter((m) => m.role === "assistant")
		.at(-1)
		?.content?.find((b) => b.type === "text")?.text ?? "";
	check(
		acpRpc.capabilities.editMessages &&
			msgsAfterRewind.length === 2 &&
			stateAfterRewind.sessionFile === "acp:mock-acp-2" &&
			stateAfterRewind.thinkingLevel === "medium" &&
			lastEditedReply === "PRIOR_OK:edited-second",
		"remote Agy: rewindToMessage rewinds before edited user message, preserves thinking level, and passes prior turns into fresh ACP session",
	);

	await acpRpc.stop();
	await acpServer.stop();
}

console.log(`inherited PATH: ${process.env.PATH}`);
const env = await resolveEnv();
check(env.PATH.split(":").length > (process.env.PATH ?? "").split(":").length || env.PATH.includes("homebrew"), "resolveEnv widened PATH", `${env.PATH.split(":").length} entries`);

{
	const { execFileSync } = await import("child_process");
	const real = findRequired(parsePiList(execFileSync("pi", ["list"], { env, encoding: "utf8" })));
	const missing = REQUIRED_PACKAGES.filter((name) => !real.get(name));
	check(missing.length === 0, "all required extensions are found in this machine's `pi list`", missing.length ? `missing: ${missing.join(", ")}` : [...real.values()].map((p) => p.source.replace("npm:@juicesharp/", "")).join(", "));
}

const client = new PiRpcClient();
const events = [];
client.onEvent((e) => events.push(e));
let exitInfo = null;
client.onExit((info) => (exitInfo = info));

// A pi that exits during startup (e.g. a broken extension) must surface stderr on the
// rejected startup request rather than swallowing it behind a bare "pi process exited".
{
	const broken = new PiRpcClient();
	await broken.start({
		binary: "pi",
		args: ["--no-session", "--no-skills", "-e", join(work, "missing-extension.ts")],
		cwd: work,
		env,
	});
	const startupErr = await broken.getState().then(() => null, (err) => err);
	check(Boolean(startupErr?.message?.includes("missing-extension.ts")), "startup failure surfaces pi's stderr instead of a bare exit error", startupErr?.message?.split("\n")[0]);
}

// cwd is a scratch dir, not a vault: nothing personal gets loaded. The Obsidian skills come
// from their author's repository the way the plugin installs them, except that `-e` fetches
// the package for this run only and leaves this machine's pi settings alone.
await client.start({
	binary: "pi",
	args: ["--session-dir", join(work, "sessions"), "--thinking", "minimal", "-e", SKILLS_PACKAGE.source],
	cwd: work,
	env,
});
check(client.running, "pi spawned in rpc mode");

const state = await client.getState();
check(typeof state.thinkingLevel === "string", "get_state", `model=${state.model?.provider}/${state.model?.id} thinking=${state.thinkingLevel}`);

const commands = await client.getCommands();
const fromPackage = OBSIDIAN_SKILLS.filter((name) => commands.some((c) => c.name === `skill:${name}` && /obsidian-skills/.test(c.sourceInfo?.path ?? "")));
check(fromPackage.length === OBSIDIAN_SKILLS.length, `the Obsidian skills load from ${SKILLS_PACKAGE.source} as a pi package`, `${fromPackage.length}/${OBSIDIAN_SKILLS.length}: ${fromPackage.join(", ")}`);

// A second pi, set up the way the panel sets up its own: a fresh config folder prepared from this
// machine's real one. It must be able to log in, and must not see what the user has for the terminal.
{
	const isolatedDir = join(work, "isolated-agent");
	await prepareAgentDir(work, undefined, undefined, isolatedDir);
	const isolated = new PiRpcClient();
	let isolatedExit = null;
	isolated.onExit((info) => (isolatedExit = info));
	// With the plugin's own extensions loaded the way the panel loads them.
	const extensions = ["browser", "obsidian", "trim-tool-output", "panel-shell", "hashline"].flatMap((name) => ["-e", join(root, "pi-extension", `${name}.ts`)]);
	await isolated.start({ binary: "pi", args: ["--no-session", "--no-skills", ...extensions], cwd: work, env: { ...env, PI_CODING_AGENT_DIR: isolatedDir } });
	const theirs = await isolated.getCommands();
	const usable = await isolated.getAvailableModels();

	// Exercise panel-shell's live RPC tree commands against a real Pi process.
	let emptyBranchRejected = false;
	await isolated.startBranch().catch(() => (emptyBranchRejected = true));
	check(emptyBranchRejected, "live rpc tree: starting a branch in an empty session is rejected");

	const treeSessionFile = join(work, "tree-session.jsonl");
	writeFileSync(
		treeSessionFile,
		[
			{ type: "session", version: 3, id: "tree-test-1", timestamp: "2026-01-01T00:00:00.000Z", cwd: work },
			{ type: "message", id: "u1", parentId: null, timestamp: "2026-01-01T00:00:01.000Z", message: { role: "user", content: "First question", timestamp: 1 } },
			{ type: "message", id: "a1", parentId: "u1", timestamp: "2026-01-01T00:00:02.000Z", message: { role: "assistant", content: [{ type: "text", text: "First answer" }], timestamp: 2 } },
			{ type: "message", id: "u2", parentId: "a1", timestamp: "2026-01-01T00:00:03.000Z", message: { role: "user", content: "Second question", timestamp: 3 } },
			{ type: "message", id: "a2", parentId: "u2", timestamp: "2026-01-01T00:00:04.000Z", message: { role: "assistant", content: [{ type: "text", text: "Second answer" }], timestamp: 4 } },
		]
			.map((o) => JSON.stringify(o))
			.join("\n") + "\n",
	);
	await isolated.switchSession(treeSessionFile);
	await isolated.startBranch();
	let treeState = await isolated.getEntries();
	let openBranches = activeBranchesOf(treeState.entries, treeState.leafId);
	check(openBranches.length === 1 && openBranches[0].anchorId !== null, "live rpc tree: startBranch appends branch markers on the active path");
	await isolated.navigateTree(openBranches[0].anchorId, { summarize: false });
	treeState = await isolated.getEntries();
	check(activeBranchesOf(treeState.entries, treeState.leafId).length === 0, "live rpc tree: navigateTree to anchor discards the active branch in place");
	await isolated.navigateTree("u2", { summarize: false });
	treeState = await isolated.getEntries();
	const currentFileAfterEdit = (await isolated.getState()).sessionFile;
	check(treeState.leafId === "a1" && currentFileAfterEdit === treeSessionFile, "live rpc tree: in-place edit rewinds before the edited user message without creating a new session file");

	await isolated.stop();
	check(isolatedExit && !/error|failed/i.test(isolatedExit.stderr), "the panel's Pi extensions, including the shell boundary, load without complaint", isolatedExit?.stderr.slice(0, 200));
	// RPC's `bash` command exercises the !/!! path without a model call. A child process
	// stands in for `open` and the app it launches; it must not receive Pi's profile.
	const shellResult = await new Promise((resolveResult, rejectResult) => {
		const child = spawn("pi", ["--mode", "rpc", "--no-session", "--no-skills", "-e", join(root, "pi-extension/panel-shell.ts")], {
			cwd: work,
			env: { ...env, PI_CODING_AGENT_DIR: isolatedDir, PI_MCP_CONFIG_MODE: "exclusive", PI_HARNESS_PI: "pi" },
			stdio: ["pipe", "pipe", "pipe"],
		});
		const timeout = setTimeout(() => child.kill(), 15000);
		let output = "";
		child.stdout.on("data", (chunk) => {
			output += chunk.toString();
			let end;
			while ((end = output.indexOf("\n")) !== -1) {
				const line = output.slice(0, end);
				output = output.slice(end + 1);
				let response;
				try { response = JSON.parse(line); } catch { continue; }
				if (response.id !== "env-check" || response.type !== "response") continue;
				clearTimeout(timeout);
				child.kill();
				resolveResult(response);
			}
		});
		child.on("error", rejectResult);
		child.on("exit", () => { clearTimeout(timeout); rejectResult(new Error("Pi exited before its shell check responded")); });
		const command = `node -p 'JSON.stringify({profile:process.env.PI_CODING_AGENT_DIR,mcp:process.env.PI_MCP_CONFIG_MODE,binary:process.env.PI_HARNESS_PI,session:process.env.PI_SESSION_ID})'`;
		child.stdin.write(JSON.stringify({ id: "env-check", type: "bash", command }) + "\n");
	});
	const shellEnv = JSON.parse(shellResult.data?.output?.trim() ?? "{}");
	check(shellResult.success && Object.keys(shellEnv).length === 0, "RPC user bash does not leak the isolated profile to an app it launches", JSON.stringify(shellEnv));
	check(usable.length > 0, "isolated pi: the linked credentials give it models to use", `${usable.length} models`);
	// Pi's own commands (llama.cpp and, in v1.0.0, MCP) and the panel's internal tree command aren't the user's extensions.
	const builtIn = (c) => c.sourceInfo?.source === "builtin" || (c.sourceInfo?.path ?? "").startsWith("<inline:") || c.name === TREE_COMMAND;
	check(theirs.some((c) => c.name === TREE_COMMAND), "isolated pi: panel-shell registers the internal tree command");
	check(theirs.filter((c) => (c.source === "extension" || c.source === "skill") && !builtIn(c)).length === 0, "isolated pi: none of the user's extensions or skills are loaded", `${commands.filter((c) => c.source === "extension").length} extension commands in the user's own pi`);

	// Remote server + WebSocket RPC + HTTP /api, as used by Obsidian Mobile over Tailscale
	const remoteSessionDir = join(work, "remote-sessions");
	mkdirSync(remoteSessionDir, { recursive: true });
	const lockedSession = join(remoteSessionDir, "locked.jsonl");
	writeFileSync(
		lockedSession,
		JSON.stringify({ type: "session", version: 3, id: "s1", timestamp: "2026-01-01T00:00:00.000Z", cwd: work }) +
			"\n" +
			JSON.stringify({ type: "message", id: "u1", parentId: null, message: { role: "user", content: "Remote session title" } }) +
			"\n",
	);
	const serverToken = generateServerToken();
	let serverRef = null;
	const server = new PiRemoteServer({
		vaultName: () => "TestVault",
		vaultPath: () => work,
		panelSettingsFile: () => join(isolatedDir, "settings.json"),
		sessionDirectories: () => [remoteSessionDir],
		lastSessionFile: () => lockedSession,
		heldSessionFiles: () => serverRef?.heldSessionFiles() ?? [],
		isSessionHeld: (file) => Boolean(serverRef?.isSessionHeld(file)),
		buildSpawnOptions: async (sessionFile) => ({
			binary: "pi",
			args: [
				"--no-skills",
				"--session-dir",
				remoteSessionDir,
				...(sessionFile ? ["--session", sessionFile] : []),
			],
			cwd: work,
			env: { ...env, PI_CODING_AGENT_DIR: isolatedDir },
		}),
		piCommand: async () => ({ binary: "pi", env: { ...env, PI_CODING_AGENT_DIR: isolatedDir }, cwd: work }),
		installedPackages: async () => [],
		trashSession: async () => {},
		swapVersion: async (snap) => snap,
	});
	serverRef = server;
	const port = await server.start({ port: 0, bindHost: "127.0.0.1", token: serverToken });
	const badClient = new PiRemoteClient(() => ({ url: `ws://127.0.0.1:${port}`, token: "wrong-token" }));
	let authRejected = false;
	await badClient.ping().catch(() => (authRejected = true));
	check(authRejected, "remote server: rejects requests with an invalid token");

	const remoteClient = new PiRemoteClient(() => ({ url: `ws://127.0.0.1:${port}`, token: serverToken }));
	const ping = await remoteClient.ping();
	check(ping.vaultName === "TestVault" && ping.vaultPath === work, "remote server: ping returns vault name and path");
	const listed = await remoteClient.listSessions();
	check(listed.sessions.length === 1 && listed.sessions[0].title === "Remote session title", "remote server: lists sessions from the host");

	const wsRpc = new PiRpcClient();
	await wsRpc.start(remoteClient.buildSpawnOptions(lockedSession, {}));
	const remoteState = await wsRpc.getState();
	check(wsRpc.running && typeof remoteState.thinkingLevel === "string", "remote server: PiRpcClient talks to pi over WebSocket");
	check(server.isSessionHeld(lockedSession), "remote server: tracks sessions held by connected mobile clients");

	// A second mobile or desktop tab must not open a session file already held by an active client.
	const duplicateRpc = new PiRpcClient();
	let conflictRejected = false;
	await duplicateRpc.start(remoteClient.buildSpawnOptions(lockedSession, {})).catch(() => (conflictRejected = true));
	check(conflictRejected, "remote server: prevents a second client from opening a session file that is already in use");

	// Mobile backgrounding / unexpected WebSocket drop: the server keeps the pi process alive
	// and the client automatically reconnects and reattaches without emitting a false exit.
	let unexpectedExit = false;
	let reconnectingCount = 0;
	let reattachedFlag = null;
	wsRpc.onExit((info) => {
		if (!info.expected) unexpectedExit = true;
	});
	wsRpc.onReconnecting(() => {
		reconnectingCount++;
	});
	const reconnectedPromise = new Promise((resolveReconnect) => {
		wsRpc.onReconnected((reattached) => {
			reattachedFlag = reattached;
			wsRpc.finishRemoteSync();
			resolveReconnect();
		});
	});
	// Simulate the mobile OS dropping the WebSocket when the app is minimized.
	wsRpc.ws.close();
	// A request issued while reconnecting queues and resolves once the new socket reattaches.
	const stateDuringReconnect = wsRpc.getState();
	await reconnectedPromise;
	const recoveredState = await stateDuringReconnect;
	check(
		!unexpectedExit && reconnectingCount === 1 && reattachedFlag === true && recoveredState.sessionFile === lockedSession,
		"remote server: unexpected mobile WebSocket drop auto-reconnects and reattaches to the running pi process without firing onExit",
	);

	// Foreground liveness ping: verifySocket() confirms the socket is responsive via pi_workbench_ping/pong.
	await wsRpc.verifySocket();
	check(wsRpc.running && !wsRpc.isReconnecting, "remote server: verifySocket confirms a healthy WebSocket on foreground wake");

	await wsRpc.stop();
	// Immediate restart on the same session (as /reload does) must succeed without racing the server close handler.
	await wsRpc.start(remoteClient.buildSpawnOptions(lockedSession, {}));
	check(wsRpc.running && (await wsRpc.getState()).sessionFile === lockedSession, "remote server: reloading a remote session reopens the same session file immediately after stop()");
	await wsRpc.stop();
	await server.stop();
}

const levels = await client.getAvailableThinkingLevels();
check(Array.isArray(levels) && levels.length > 0, "get_available_thinking_levels", levels.join(","));
const models = await client.getAvailableModels();
check(models.length > 0, "get_available_models", `${models.length} models`);
check((await client.getMessages()).length === 0, "get_messages on a fresh session is empty");

let rejected = false;
await client.setModel("no-such-provider", "no-such-model").catch(() => (rejected = true));
check(rejected, "failed commands reject instead of hanging");

if (withPrompt) {
	const settled = new Promise((res) => client.onEvent((e) => e.type === "agent_settled" && res()));
	await client.prompt("Reply with exactly the word: pong");
	await Promise.race([settled, new Promise((_, rej) => setTimeout(() => rej(new Error("timed out waiting for agent_settled")), 90_000))]);
	const types = new Set(events.map((e) => e.type));
	const deltas = events.filter((e) => e.type === "message_update" && e.assistantMessageEvent.type === "text_delta");
	const streamed = deltas.map((e) => e.assistantMessageEvent.delta).join("");
	const final = events.filter((e) => e.type === "message_end" && e.message.role === "assistant").pop();
	const finalText = final?.message.content.filter((b) => b.type === "text").map((b) => b.text).join("") ?? "";
	check(types.has("agent_start") && types.has("agent_settled"), "agent_start … agent_settled lifecycle");
	check(events.some((e) => e.type === "message_start" && e.message.role === "user"), "user message echoed via message_start");
	check(streamed.length > 0 && streamed === finalText, "streamed deltas reassemble to the final text", JSON.stringify(finalText));
	check(/pong/i.test(finalText), "model answered");
	const stats = await client.getSessionStats();
	check(stats.tokens.total > 0, "get_session_stats", `${stats.tokens.total} tokens, $${stats.cost.toFixed(4)}`);

	// ---- sessions, against files pi really wrote
	const original = (await client.getState()).sessionFile;
	const dir = dirname(original);
	check(existsSync(original), "session file is on disk after the first exchange");
	let list = await listSessions(dir);
	check(list.length === 1 && list[0].title === "Reply with exactly the word: pong" && !list[0].named, "new session is listed under its first prompt", list[0]?.title);

	await client.setSessionName("Smoke test name");
	list = await listSessions(dir);
	check(list[0].title === "Smoke test name" && list[0].named, "rename shows up in the list (pi's session_info format matches)", list[0].title);
	check((await client.getState()).sessionName === "Smoke test name", "get_state reports the new name");

	const cloned = await client.cloneSession();
	const copy = (await client.getState()).sessionFile;
	check(!cloned.cancelled && copy !== original && existsSync(copy), "clone moves pi onto a new session file");
	check((await listSessions(dir)).length === 2, "clone is listed as a second session");

	const switched = await client.switchSession(original);
	check(!switched.cancelled && (await client.getState()).sessionFile === original, "switch_session returns to the original");
	check((await client.getMessages()).length >= 2, "switched session brings its transcript");

	// ---- editing the first prompt: pi branches from just before it into a new file
	const sentPong = events.find((e) => e.type === "message_start" && e.message.role === "user")?.message;
	const { entries, leafId } = await client.getEntries();
	const pongEntry = sentPong && entryIdOf(sentPong, entries, leafId);
	check(Boolean(pongEntry), "edit: the message as it streamed is found among the session's entries", pongEntry ?? "not found");
	if (pongEntry) {
		const forked = await client.fork(pongEntry);
		const branch = (await client.getState()).sessionFile;
		check(!forked.cancelled && /pong/.test(forked.text ?? "") && branch !== original, "edit: fork moves pi onto a new session and names the message it branched from", forked.text);
		// pi keeps the system prompt as a message of its own; the panel doesn't show it.
		const inBranch = (await client.getMessages()).filter((m) => m.role !== "system");
		check(inBranch.length === 0, "edit: the branch holds what came before the edited message (nothing, for the first)", inBranch.map((m) => m.role).join());
		check((await client.switchSession(original)).cancelled === false && (await client.getMessages()).length >= 2, "edit: the original conversation is left as it was");
	}

	// ---- images: a solid red PNG sent with no text at all, the way a bare paste goes out
	const png = (() => {
		const size = 32;
		const chunk = (type, data) => {
			const body = Buffer.concat([Buffer.from(type), data]);
			const out = Buffer.alloc(body.length + 8);
			out.writeUInt32BE(data.length, 0);
			body.copy(out, 4);
			out.writeUInt32BE(crc32(body), body.length + 4);
			return out;
		};
		const ihdr = Buffer.alloc(13);
		ihdr.writeUInt32BE(size, 0);
		ihdr.writeUInt32BE(size, 4);
		ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
		const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [255, 0, 0]).flat())]);
		const pixels = Buffer.concat(Array.from({ length: size }, () => row));
		return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
	})();
	const before = events.length;
	const settledAgain = new Promise((res) => client.onEvent((e) => e.type === "agent_settled" && res()));
	let accepted = true;
	await client.prompt("", { images: [{ type: "image", data: png.toString("base64"), mimeType: "image/png" }] }).catch((err) => {
		accepted = false;
		console.log("      prompt error:", err.message);
	});
	check(accepted, "pi accepts a message that is only an image");
	if (accepted) {
		await Promise.race([settledAgain, new Promise((_, rej) => setTimeout(() => rej(new Error("timed out on the image prompt")), 90_000))]);
		const fresh = events.slice(before);
		const echoed = fresh.find((e) => e.type === "message_start" && e.message.role === "user")?.message.content;
		check(Array.isArray(echoed) && echoed.some((b) => b.type === "image" && b.mimeType === "image/png"), "user message comes back with its image block (transcript can show it)");
		const reply = fresh.filter((e) => e.type === "message_end" && e.message.role === "assistant").pop()?.message;
		const replyText = reply?.content.filter((b) => b.type === "text").map((b) => b.text).join("") ?? "";
		check(/red/i.test(replyText), "the model saw the image", JSON.stringify(replyText.slice(0, 80)));
		const stored = (await client.getMessages()).filter((m) => m.role === "user").pop();
		check(Array.isArray(stored?.content) && stored.content.some((b) => b.type === "image"), "get_messages keeps the image, so it survives a session reload");
	}

	// ---- /compact with instructions. pi refuses to compact a small session, so --compact
	// first pads this one with a long message (costs a few cents more than the other checks).
	if (process.argv.includes("--compact")) {
		const filler = Array.from({ length: 1400 }, (_, i) => `Line ${i}: the archive shelf ${i % 97} holds folder ${i * 7}.`).join("\n");
		for (const text of [`Here is an inventory. Reply with just: noted\n\n${filler}`, "Reply with just: ok"]) {
			const done = new Promise((res) => client.onEvent((e) => e.type === "agent_settled" && res()));
			await client.prompt(text);
			await done;
		}
	}
	const beforeCompact = events.length;
	let compactError = null;
	const summary = await client.compact("Keep the fact that the user asked for the word pong.").catch((err) => (compactError = err.message));
	if (compactError) {
		// A two-message session can be too small for pi to compact; that is pi's call, not a plugin fault.
		console.log(`NOTE  compact was declined by pi: ${compactError}`);
	} else {
		const seenEvents = events.slice(beforeCompact);
		const end = seenEvents.find((e) => e.type === "compaction_end");
		check(seenEvents.some((e) => e.type === "compaction_start" && e.reason === "manual"), "compact: compaction_start arrives with reason manual");
		check(typeof summary?.summary === "string" && summary.summary.length > 0, "compact: returns a summary", JSON.stringify(summary.summary.slice(0, 70)));
		check(end && !end.errorMessage && end.result?.tokensBefore > 0, "compact: compaction_end carries token counts for the notice", `${end?.result?.tokensBefore} → ${end?.result?.estimatedTokensAfter}`);
	}

	let refused = false;
	await client.setSessionName("").catch(() => (refused = true));
	check(refused, "pi refuses an empty session name (so the plugin never sends one)");
}

await client.stop();
check(!client.running && exitInfo?.expected === true, "stop() shuts pi down and reports the exit as expected");

// ---- Multi-device sync, in-vault Pi sessions, and host-aware remote API
{
	// 1. SyncedWorkbenchState LWW merging + tombstones + legacy seeding
	let desktop = createEmptySyncedState();
	desktop = setSyncedProjectCatalog(
		desktop,
		{ ...DEFAULT_PROJECT_CATALOG, loaded: ["[[Projects/Agent Workbench]]"], custom: ["Scratch"] },
		1000,
	);
	desktop = setSyncedSessionProject(desktop, "/home/yanek/Obsidian/Main/.pi/sessions/a.jsonl", "[[Projects/Agent Workbench]]", 1000, "yanek-desktop");
	desktop = setSyncedSessionHost(desktop, "/home/yanek/Obsidian/Main/.pi/sessions/a.jsonl", "yanek-desktop", 1000, "yanek-desktop");
	desktop = setSyncedAcpTitle(desktop, "acp:1111", "Desktop Thread", 1000, "yanek-desktop");
	desktop = upsertKnownHost(desktop, "yanek-desktop", "ws://100.98.44.26:31415", 1000);

	let laptop = createEmptySyncedState();
	laptop = setSyncedSessionProject(laptop, "/Users/yanek/Vault/.pi/sessions/b.jsonl", "Scratch", 1100, "yanek-laptop");
	laptop = setSyncedSessionHost(laptop, "/Users/yanek/Vault/.pi/sessions/b.jsonl", "yanek-laptop", 1100, "yanek-laptop");
	// Tombstone clearing a.jsonl's project at a newer timestamp
	laptop = setSyncedSessionProject(laptop, "a.jsonl", null, 1200, "yanek-laptop");

	const merged = mergeSyncedStates(desktop, laptop);
	const mergedProjects = projectMapFromSyncedState(merged);
	const mergedHosts = sessionHostsFromSyncedState(merged);
	const mergedTitles = acpTitlesFromSyncedState(merged);
	check(!("a.jsonl" in mergedProjects) && mergedProjects["b.jsonl"] === "Scratch", "syncedState: LWW tombstone clears older project and preserves other device's sessions");
	check(mergedHosts["a.jsonl"] === "yanek-desktop" && mergedHosts["b.jsonl"] === "yanek-laptop", "syncedState: preserves per-session execution host across devices");
	check(mergedTitles["1111"] === "Desktop Thread" && merged.knownHosts["yanek-desktop"]?.url === "ws://100.98.44.26:31415", "syncedState: preserves Agy titles and knownHosts without tokens");

	const seeded = seedSyncedStateFromLegacy(
		merged,
		{
			sessionProjects: { "a.jsonl": "[[Projects/Old]]", "c.jsonl": "[[Projects/Legacy]]" },
			acpSessionTitles: { "1111": "Old Title", "2222": "Legacy Agy" },
		},
		500,
		"yanek-desktop",
	);
	const seededProjects = projectMapFromSyncedState(seeded.state);
	const seededTitles = acpTitlesFromSyncedState(seeded.state);
	check(!("a.jsonl" in seededProjects) && seededProjects["c.jsonl"] === "[[Projects/Legacy]]", "syncedState: legacy seeding skips tombstoned/existing keys and imports missing ones");
	check(seededTitles["1111"] === "Desktop Thread" && seededTitles["2222"] === "Legacy Agy", "syncedState: legacy seeding preserves synced Agy titles");

	// 2. SavedTab target persistence
	const restoredTabs = savedTabsFrom({
		tabs: [
			{ sessionFile: "a.jsonl", title: "Remote Pi", backend: "pi", target: "remote" },
			{ sessionFile: "acp:1234", title: "Local Agy", backend: "acp", target: "local" },
		],
		active: 1,
	});
	check(
		restoredTabs?.tabs.length === 2 && restoredTabs.tabs[0].target === "remote" && restoredTabs.tabs[1].target === "local",
		"savedTabsFrom: preserves per-tab local/remote execution target",
	);

	// 3. In-vault Pi session storage + migration + basename deduplication
	const fakeVault = mkdtempSync(join(tmpdir(), "pi-workbench-vault-sync-"));
	const legacyDir = mkdtempSync(join(tmpdir(), "pi-workbench-legacy-sessions-"));
	const vaultSessions = vaultSessionDirFor(fakeVault);
	writeFileSync(
		join(legacyDir, "2026-12-20T10-00-00Z_sync1.jsonl"),
		JSON.stringify({ type: "message", message: { role: "user", content: "Synced hello" } }) + "\n",
	);
	const mig1 = await migratePiSessionsToVault([legacyDir], vaultSessions);
	const mig2 = await migratePiSessionsToVault([legacyDir], vaultSessions);
	check(mig1.copied === 1 && mig1.skipped === 0 && mig2.copied === 0 && mig2.skipped === 1, "migratePiSessionsToVault: copies once and skips already-migrated sessions");
	const deduped = await listSessions([vaultSessions, legacyDir]);
	check(
		deduped.length === 1 && deduped[0].path.startsWith(vaultSessions) && deduped[0].title === "Synced hello",
		"listSessions: deduplicates vault + legacy Pi copies and prefers the vault .pi/sessions/ copy",
	);

	// 4. Host-aware PiRemoteServer: hostName in ping/list_sessions, basename resolution, and syncedState API
	let serverState = desktop;
	const syncToken = generateServerToken();
	const syncServer = new PiRemoteServer({
		vaultName: () => "Main",
		vaultPath: () => fakeVault,
		hostName: () => "yanek-desktop",
		enabledModelPatterns: async () => [],
		sessionDirectories: () => [vaultSessions],
		lastSessionFile: () => "",
		heldSessionFiles: () => [],
		isSessionHeld: () => false,
		buildSpawnOptions: async () => ({ binary: "pi", args: [], cwd: fakeVault, env: process.env }),
		piCommand: async () => ({ binary: "pi", env: process.env, cwd: fakeVault }),
		installedPackages: async () => [],
		trashSession: async () => {},
		swapVersion: async (snap) => snap,
		getSyncedState: () => serverState,
		mergeSyncedState: async (incoming) => {
			serverState = mergeSyncedStates(serverState, incoming);
			return serverState;
		},
	});
	const syncPort = await syncServer.start({ port: 0, bindHost: "127.0.0.1", token: syncToken });
	const syncClient = new PiRemoteClient(() => ({ url: `ws://127.0.0.1:${syncPort}`, token: syncToken }));
	const pingInfo = await syncClient.ping();
	check(pingInfo.hostName === "yanek-desktop" && syncClient.hostName === "yanek-desktop", "remote server: ping returns and caches hostName");
	const listInfo = await syncClient.listSessions();
	check(listInfo.hostName === "yanek-desktop" && listInfo.sessions.length === 1, "remote server: list_sessions includes hostName and vault Pi sessions");
	const existsByOtherPath = await syncClient.sessionExists("/Users/other-machine/Vault/.pi/sessions/2026-12-20T10-00-00Z_sync1.jsonl");
	check(existsByOtherPath === true, "remote server: session_exists resolves cross-machine synced Pi session paths by basename");
	const remoteMerged = await syncClient.mergeSyncedState(laptop);
	check(
		remoteMerged &&
			sessionHostsFromSyncedState(remoteMerged)["a.jsonl"] === "yanek-desktop" &&
			sessionHostsFromSyncedState(remoteMerged)["b.jsonl"] === "yanek-laptop" &&
			projectMapFromSyncedState(remoteMerged)["b.jsonl"] === "Scratch",
		"remote server: merge_synced_state exchanges and merges projects + session hosts across devices",
	);
	await syncServer.stop();
}

// ---- ACP slash commands & skills discovery, classification, async delivery, and `/` filtering
{
	const classified = classifyAcpCommands([
		{ name: "goal", description: "Run until done." },
		{ name: "compact", description: "Compact conversation." },
		{ name: "flap-vault", description: "Organize Obsidian notes using FLAP." },
		{ name: "obsidian-markdown", description: "Write Obsidian Flavored Markdown." },
		{ name: "flap-vault", description: "Duplicate entry should be dropped." },
		{ name: "   ", description: "Blank ignored." },
		{ name: "usage", description: "Show usage." },
	]);
	check(
		classified.length === 5 &&
			classified.find((c) => c.name === "goal")?.source === "extension" &&
			classified.find((c) => c.name === "compact")?.source === "extension" &&
			classified.find((c) => c.name === "usage")?.source === "extension" &&
			classified.find((c) => c.name === "flap-vault")?.source === "skill" &&
			classified.find((c) => c.name === "obsidian-markdown")?.source === "skill",
		"classifyAcpCommands: distinguishes built-in Agy commands from skills and deduplicates by name",
	);

	// Bare `/` lists every command & skill (no 8-item cutoff); `/skill` filters to skills even without skill: prefix.
	const many = [
		{ name: "reload", description: "Reload session.", source: "panel" },
		{ name: "handoff", description: "Clean handoff.", source: "panel" },
		{ name: "goal", description: "Run until done.", source: "extension" },
		...Array.from({ length: 12 }, (_, i) => ({
			name: `my-skill-${i}`,
			description: i === 7 ? "Compose baroque guitar music." : `Skill number ${i}`,
			source: "skill",
		})),
	];
	const simpleMatch = (q) => (text) => {
		const idx = text.toLowerCase().indexOf(q.toLowerCase());
		return idx === -1 ? null : { score: -idx - (text.length - q.length) * 0.01 };
	};
	const allOnBareSlash = filterCommandItems(many, "", simpleMatch(""));
	check(allOnBareSlash.length === many.length, "filterCommandItems: bare `/` lists all commands and skills without truncating at 8");
	const skillFiltered = filterCommandItems(many, "skill:", simpleMatch("skill:"));
	check(
		skillFiltered.length === 12 &&
			skillFiltered[0].label === "/my-skill-0" &&
			skillFiltered[0].insert === "/my-skill-0 " &&
			skillFiltered[0].badge === "skill",
		"filterCommandItems: `/skill:` filters to ACP skills via alias while inserting `/<name> `",
	);
	const descFiltered = filterCommandItems(many, "baroque", simpleMatch("baroque"));
	check(descFiltered.length === 1 && descFiltered[0].label === "/my-skill-7", "filterCommandItems: falls back to matching skill descriptions");

	// Mock ACP binary: emits available_commands_update asynchronously AFTER session/new, and DURING session/load replay.
	const fakeAcp = join(work, "fake-acp.mjs");
	writeFileSync(
		fakeAcp,
		`#!/usr/bin/env node
import readline from "readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
rl.on("line", (line) => {
	if (!line.trim()) return;
	const msg = JSON.parse(line);
	if (msg.method === "initialize") {
		send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } });
	} else if (msg.method === "session/new") {
		send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "acp-test-1", models: { availableModels: [{ modelId: "m1", name: "M1" }], currentModelId: "m1" } } });
		setTimeout(() => {
			send({
				jsonrpc: "2.0",
				method: "session/update",
				params: {
					sessionId: "acp-test-1",
					update: {
						sessionUpdate: "available_commands_update",
						availableCommands: [
							{ name: "plan", description: "Plan task." },
							{ name: "obsidian-markdown", description: "Obsidian markdown skill." },
						],
					},
				},
			});
		}, 25);
	} else if (msg.method === "session/load") {
		send({
			jsonrpc: "2.0",
			method: "session/update",
			params: {
				sessionId: msg.params.sessionId,
				update: {
					sessionUpdate: "available_commands_update",
					availableCommands: [
						{ name: "goal", description: "Goal command." },
						{ name: "flap-vault", description: "FLAP vault skill." },
					],
				},
			},
		});
		send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: msg.params.sessionId, models: { availableModels: [{ modelId: "m1", name: "M1" }], currentModelId: "m1" } } });
	}
});
`,
	);
	chmodSync(fakeAcp, 0o755);

	const acpNew = new AcpClient();
	const receivedEvents = [];
	acpNew.onEvent((e) => {
		if (e.type === "commands_updated") receivedEvents.push(e.commands);
	});
	await acpNew.start({ binary: fakeAcp, args: [], cwd: work, env: process.env, skipPermissions: false });
	// Wait briefly for the async post-session/new notification to arrive.
	await new Promise((r) => setTimeout(r, 80));
	const postNewCmds = await acpNew.getCommands();
	check(
		receivedEvents.length === 1 &&
			postNewCmds.length === 2 &&
			postNewCmds.some((c) => c.name === "obsidian-markdown" && c.source === "skill") &&
			postNewCmds.some((c) => c.name === "plan" && c.source === "extension"),
		"AcpClient: emits commands_updated when available_commands_update arrives after session/new",
	);
	await acpNew.stop();

	const acpLoad = new AcpClient();
	const loadEvents = [];
	acpLoad.onEvent((e) => {
		if (e.type === "commands_updated") loadEvents.push(e.commands);
	});
	await acpLoad.start({ binary: fakeAcp, args: [], cwd: work, env: process.env, sessionId: "acp-existing-1", skipPermissions: false });
	const postLoadCmds = await acpLoad.getCommands();
	check(
		loadEvents.length === 1 &&
			postLoadCmds.length === 2 &&
			postLoadCmds.some((c) => c.name === "flap-vault" && c.source === "skill"),
		"AcpClient: keeps available_commands_update emitted during session/load history replay",
	);
	await acpLoad.stop();
}

// ---- Modes & toggleable skill packs: discovery, backend scoping, sticky toggles, prompt/delta & Mobile API
{
	const modeVault = join(work, "mode-vault");
	mkdirSync(join(modeVault, ".agents/packs/tools/skills/daily-notes"), { recursive: true });
	mkdirSync(join(modeVault, ".agents/packs/research-tools/skills/formal-logic"), { recursive: true });
	mkdirSync(join(modeVault, ".agents/packs/research-tools/skills/citation-check"), { recursive: true });
	mkdirSync(join(modeVault, ".agents/packs/epistemic/rules"), { recursive: true });
	mkdirSync(join(modeVault, ".agents/packs/epistemic/skills/epistemic-hygiene"), { recursive: true });
	mkdirSync(join(modeVault, ".agents/packs/epistemic/skills/hypothesis-building"), { recursive: true });
	mkdirSync(join(modeVault, ".agents/packs/archive/skills/corpus-linguistics"), { recursive: true });

	writeFileSync(
		join(modeVault, ".agents/modes.json"),
		JSON.stringify({
			defaultMode: "functional",
			defaultPacks: ["epistemic"],
			packOrder: ["tools", "research-tools", "epistemic", "archive"],
			opinionatedStance: "Be rigorous and direct.",
		}),
	);
	writeFileSync(
		join(modeVault, ".agents/packs/tools/pack.json"),
		JSON.stringify({ label: "Utility & Media", kind: "functional", description: "Pure mechanical helpers." }),
	);
	writeFileSync(
		join(modeVault, ".agents/packs/tools/skills/daily-notes/SKILL.md"),
		`---\nname: daily-notes\ndescription: "Read and init daily notes."\n---\n# Daily Notes\n`,
	);
	writeFileSync(
		join(modeVault, ".agents/packs/research-tools/pack.json"),
		JSON.stringify({ label: "Research Tools", kind: "functional", skillBackends: { "citation-check": ["pi"] } }),
	);
	writeFileSync(
		join(modeVault, ".agents/packs/research-tools/skills/formal-logic/SKILL.md"),
		`---\nname: formal-logic\ndescription: "Z3 SMT solver."\n---\n`,
	);
	writeFileSync(
		join(modeVault, ".agents/packs/research-tools/skills/citation-check/SKILL.md"),
		`---\nname: citation-check\ndescription: "BibTeX & DOI check."\n---\n`,
	);
	writeFileSync(
		join(modeVault, ".agents/packs/epistemic/pack.json"),
		JSON.stringify({ label: "Epistemic", kind: "opinionated", description: "Anti-sycophancy and evidence discipline." }),
	);
	writeFileSync(
		join(modeVault, ".agents/packs/epistemic/rules/AGENTS.md"),
		`Always run Memory Firewall first.\n`,
	);
	writeFileSync(
		join(modeVault, ".agents/packs/epistemic/skills/epistemic-hygiene/SKILL.md"),
		`---\nname: epistemic-hygiene\ndescription: "Memory Firewall & CoVe."\n---\n`,
	);
	writeFileSync(
		join(modeVault, ".agents/packs/epistemic/skills/hypothesis-building/SKILL.md"),
		`---\nname: hypothesis-building\ndescription: "Falsifiable hypotheses."\n---\n`,
	);
	writeFileSync(
		join(modeVault, ".agents/packs/archive/pack.json"),
		JSON.stringify({ label: "Archived", kind: "functional", archived: true }),
	);
	writeFileSync(
		join(modeVault, ".agents/packs/archive/skills/corpus-linguistics/SKILL.md"),
		`---\nname: corpus-linguistics\ndescription: "Corpus analysis."\n---\n`,
	);

	const catalog = await loadPackCatalog(modeVault);
	check(
		catalog.packs.length === 4 &&
			catalog.packs[0].id === "tools" &&
			catalog.packs[2].id === "epistemic" &&
			catalog.packs[3].id === "archive" &&
			catalog.packs[3].archived === true,
		"modes: loadPackCatalog discovers packs in packOrder with archived sorted last",
	);

	// Precedence: project frontmatter overrides vault default.
	const seededDefault = seedTabModeState(catalog, null, null);
	check(
		seededDefault.mode === "functional" && seededDefault.enabledPacks.includes("epistemic"),
		"modes: seedTabModeState respects modes.json defaultMode and sticky defaultPacks",
	);
	const fm = parseProjectModeFrontmatter({ "agent-mode": "opinionated", "agent-packs": ["epistemic", "research-tools"] });
	const seededProject = seedTabModeState(catalog, null, fm);
	check(
		seededProject.mode === "opinionated" &&
			seededProject.enabledPacks.includes("epistemic") &&
			seededProject.enabledPacks.includes("research-tools"),
		"modes: project frontmatter (agent-mode / agent-packs) seeds new tabs",
	);

	// Functional mode keeps opinionated packs OFF even when sticky-checked, while allowing functional tool packs!
	const funcWithTools = togglePackInState(seededDefault, "research-tools", catalog, true);
	check(
		funcWithTools.mode === "functional" && funcWithTools.enabledPacks.includes("research-tools"),
		"modes: enabling a functional tool pack keeps tab in Functional mode",
	);
	const resolvedFuncPi = resolveModeRuntime(catalog, funcWithTools, "pi");
	const resolvedFuncAcp = resolveModeRuntime(catalog, funcWithTools, "acp");
	check(
		resolvedFuncPi.activeOpinionatedPacks.length === 0 &&
			!resolvedFuncPi.systemPromptSection.includes("Memory Firewall") &&
			resolvedFuncPi.activeSkills.map((s) => s.name).includes("citation-check") &&
			resolvedFuncPi.activeSkills.map((s) => s.name).includes("formal-logic"),
		"modes: Functional mode on Pi omits opinionated rules/skills while loading tool pack + Pi-only citation-check",
	);
	check(
		resolvedFuncAcp.activeOpinionatedPacks.length === 0 &&
			!resolvedFuncAcp.activeSkills.some((s) => s.name === "citation-check") &&
			resolvedFuncAcp.activeSkills.some((s) => s.name === "formal-logic") &&
			resolvedFuncAcp.systemPromptSection.includes("<active-pack-skills>"),
		"modes: Functional mode on Agy excludes Pi-only citation-check and exposes active tool skills progressively",
	);

	// Sticky switch to Opinionated restores epistemic; unchecking one skill leaves the other intact.
	let opState = setTabMode(funcWithTools, "opinionated", catalog, null);
	opState = toggleSkillInState(opState, "epistemic", "hypothesis-building", catalog, "pi", false);
	const resolvedOpPi = resolveModeRuntime(catalog, opState, "pi");
	const resolvedOpAcp = resolveModeRuntime(catalog, opState, "acp");
	check(
		resolvedOpPi.activeOpinionatedPacks.length === 1 &&
			resolvedOpPi.systemPromptSection.includes("Memory Firewall") &&
			resolvedOpPi.systemPromptSection.includes("Be rigorous and direct.") &&
			resolvedOpPi.activeSkills.some((s) => s.name === "epistemic-hygiene") &&
			!resolvedOpPi.activeSkills.some((s) => s.name === "hypothesis-building") &&
			!resolvedOpPi.systemPromptSection.includes("<active-pack-skills>"),
		"modes: Opinionated mode on Pi injects rules + stance + checked skills only (without redundant ACP skill list)",
	);
	const acpSlash = packSkillsAsSlashCommands(resolvedOpAcp);
	check(
		acpSlash.some((c) => c.name === "epistemic-hygiene" && c.source === "skill") &&
			!acpSlash.some((c) => c.name === "citation-check"),
		"modes: packSkillsAsSlashCommands exposes active pack skills for Agy `/` completion",
	);

	// Switching back to Functional keeps enabledPacks sticky; checking an opinionated pack auto-flips to Opinionated.
	const backToFunc = setTabMode(opState, "functional", catalog, null);
	check(
		backToFunc.mode === "functional" && backToFunc.enabledPacks.includes("epistemic"),
		"modes: switching Opinionated -> Functional preserves sticky checked packs",
	);
	const autoFlipped = togglePackInState(
		{ mode: "functional", enabledPacks: [], disabledSkills: {}, manualOverride: false },
		"epistemic",
		catalog,
		true,
	);
	check(
		autoFlipped.mode === "opinionated" && autoFlipped.enabledPacks.includes("epistemic"),
		"modes: enabling an opinionated pack while Functional auto-switches to Opinionated",
	);

	// Mid-session Agy delta block wraps and strips cleanly without leaking into transcript text.
	const delta = formatModeDeltaBlock(resolvedOpAcp);
	const wrapped = withContext("Check this claim", { project: "[[Projects/Test]]", projectMode: "initial", modeDelta: delta });
	const split = splitContext(wrapped);
	const extracted = extractProjectScope(wrapped);
	const reworded = rewordMessage(wrapped, "Edited claim");
	check(
		wrapped.includes("<agent-mode-update>") &&
			split.text === "Check this claim" &&
			extracted.present &&
			extracted.project === "[[Projects/Test]]" &&
			reworded.includes("<agent-mode-update>") &&
			splitContext(reworded).text === "Edited claim",
		"modes: <agent-mode-update> delta wraps cleanly and strips transparently in splitContext/extractProjectScope/rewordMessage",
	);

	// `/mode` command parser + calm pill formatting + SavedTab persistence.
	check(
		parseModeCommand("", catalog).kind === "open" &&
			parseModeCommand("functional", catalog).kind === "set_mode" &&
			parseModeCommand("+epistemic", catalog).kind === "toggle_pack" &&
			parseModeCommand("status", catalog).kind === "status" &&
			parseModeCommand("bogus", catalog).kind === "error",
		"modes: parseModeCommand handles open, mode switches, +/-pack toggles, status, and unknown input",
	);
	const pillFunc = describeModePill(resolveModeRuntime(catalog, { mode: "functional", enabledPacks: [], disabledSkills: {}, manualOverride: false }, "pi"), false);
	const pillOp = describeModePill(resolvedOpPi, true);
	check(
		!pillFunc.opinionated && pillFunc.label === "" && pillOp.opinionated && pillOp.label === "2·",
		"modes: describeModePill keeps Functional icon-only and shows compact count + pending dot when active",
	);
	const restoredTabs = savedTabsFrom({
		tabs: [{ sessionFile: "/tmp/s.jsonl", title: "T", backend: "pi", modeState: opState }],
		active: 0,
	});
	check(
		restoredTabs?.tabs[0]?.modeState?.mode === "opinionated" &&
			restoredTabs.tabs[0].modeState.disabledSkills.epistemic?.includes("hypothesis-building"),
		"modes: savedTabsFrom persists and restores per-tab modeState",
	);

	// Mobile remote API round-trip: list_packs + save_mode_defaults.
	let savedRemoteDefaults = null;
	const modeToken = generateServerToken();
	const modeServer = new PiRemoteServer({
		vaultName: () => "ModeVault",
		vaultPath: () => modeVault,
		enabledModelPatterns: async () => [],
		sessionDirectories: () => [],
		lastSessionFile: () => "",
		heldSessionFiles: () => [],
		isSessionHeld: () => false,
		buildSpawnOptions: async () => ({ binary: "pi", args: [], cwd: modeVault, env: process.env }),
		piCommand: async () => ({ binary: "pi", env: process.env, cwd: modeVault }),
		installedPackages: async () => [],
		trashSession: async () => {},
		swapVersion: async (s) => s,
		listPacks: async () => ({ catalog, defaults: savedRemoteDefaults }),
		saveModeDefaults: async (d) => {
			savedRemoteDefaults = d;
		},
	});
	const modePort = await modeServer.start({ port: 0, bindHost: "127.0.0.1", token: modeToken });
	const modeClient = new PiRemoteClient(() => ({ url: `ws://127.0.0.1:${modePort}`, token: modeToken }));
	const remotePacks = await modeClient.listPacks();
	await modeClient.saveModeDefaults({ mode: "opinionated", enabledPacks: ["epistemic"], disabledSkills: {} });
	const remotePacksAfter = await modeClient.listPacks();
	check(
		remotePacks.catalog?.packs.length === 4 &&
			remotePacksAfter.defaults?.mode === "opinionated" &&
			remotePacksAfter.defaults.enabledPacks.includes("epistemic"),
		"modes: remote server list_packs and save_mode_defaults round-trip for Obsidian Mobile parity",
	);
	await modeServer.stop();
}

// ---- Conversation briefs: continuation titles, model suggestion parsing, and mode delta replacement
{
	const fixedDate = new Date(2026, 11, 21, 20, 18);
	const contTitle = formatBriefContinuationTitle("2026-12-20 Vulkan frame pacing", fixedDate);
	check(
		contTitle === "Vulkan frame pacing · 2026-12-21 20:18" &&
			formatBriefContinuationTitle(contTitle, new Date(2026, 11, 22, 9, 5)) === "Vulkan frame pacing · 2026-12-22 09:05" &&
			stripContinuationTimestamp("Vulkan frame pacing · 2026-12-21 20:18") === "Vulkan frame pacing",
		"briefs: formatBriefContinuationTitle uses original title + datetime without stacking timestamps",
	);

	const continuePrompt =
		buildContinuePrompt({
			briefPath: "Conversations/2026-12-20 Vulkan frame pacing.md",
			title: "Vulkan frame pacing",
			goal: "Eliminate micro-stutter on swapchain present",
			project: "[[Projects/Vulkan]]",
			tags: ["vulkan"],
			body: "## Decisions\n\nTried FIFO vs Mailbox.",
		}) + "\n\nNow test present wait2 extension.";
	const info = extractBriefContinuationInfo(continuePrompt);
	check(
		info?.title === "Vulkan frame pacing" &&
			info?.goal === "Eliminate micro-stutter on swapchain present" &&
			info?.focus === "Now test present wait2 extension." &&
			extractBriefContinuationTitle(continuePrompt) === "Vulkan frame pacing",
		"briefs: extractBriefContinuationInfo parses title, goal, and user focus from continuation prompts",
	);

	const draft = inferBriefDraft({
		title: "Vulkan frame pacing · 2026-12-21 20:18",
		messages: [
			{ role: "user", content: continuePrompt },
			{ role: "assistant", content: [{ type: "text", text: "Tested VK_KHR_present_wait2; pacing stabilized." }] },
		],
		editedFiles: [],
	});
	check(
		draft.title === "Vulkan frame pacing" &&
			!draft.title.startsWith("Continue from") &&
			draft.goal === "Now test present wait2 extension.",
		"briefs: inferBriefDraft strips continuation timestamps and avoids 'Continue from...' boilerplate",
	);

	const briefDir = join(work, "brief-history");
	mkdirSync(briefDir);
	writeFileSync(
		join(briefDir, "cont.jsonl"),
		JSON.stringify({ type: "session", version: 3, id: "c1", timestamp: "2026-12-21T00:00:00Z", cwd: "/v" }) +
			"\n" +
			JSON.stringify({ type: "message", id: "u1", parentId: null, message: { role: "user", content: continuePrompt } }) +
			"\n",
	);
	const listedBriefHistory = await listSessions(briefDir);
	check(
		listedBriefHistory[0]?.title === "Vulkan frame pacing",
		"briefs: listSessions falls back to original brief title instead of 'Continue from...'",
	);

	const parsedPlain = parseBriefSuggestionResponse('{"title":"Brief: Skill scoping live sync","goal":"Ensure Send always applies active packs.","tags":["skills","#workbench"]}');
	const parsedFenced = parseBriefSuggestionResponse('Here is your JSON:\n```json\n{"title":"2026-12-21 Agy brief suggestions","goal":"Suggest scannable titles and goals in /brief.","tags":"brief, agy"}\n```');
	check(
		parsedPlain?.title === "Skill scoping live sync" &&
			parsedPlain.goal === "Ensure Send always applies active packs." &&
			parsedPlain.tags.includes("skills") &&
			parsedPlain.tags.includes("workbench") &&
			parsedFenced?.title === "Agy brief suggestions" &&
			parsedFenced.tags.length === 2,
		"briefs: parseBriefSuggestionResponse parses plain/fenced JSON and strips boilerplate prefixes",
	);

	const polishWithRename = buildPolishBriefPrompt("Conversations/2026-12-21 New session.md", { allowRename: true, datePrefix: "2026-12-21" });
	const polishKeepTitle = buildPolishBriefPrompt("Conversations/2026-12-21 Custom title.md", { allowRename: false, datePrefix: "2026-12-21" });
	check(
		polishWithRename.includes("Title (rename file)") &&
			polishWithRename.includes("Conversations/2026-12-21 <Title>.md") &&
			polishWithRename.includes("easily detectable 1-sentence `goal`") &&
			!polishKeepTitle.includes("Title (rename file)"),
		"briefs: buildPolishBriefPrompt instructs the active agent to pick a recognizable title/rename when untitled, and respects manual titles",
	);

	const agyArgs = buildAgySuggestArgs({ input: "User: hello" }, 35_000);
	const piArgs = buildPiSuggestArgs({ input: "User: hello", piModel: { provider: "anthropic", id: "claude" } });
	check(
		!agyArgs.includes("--effort") &&
			agyArgs.some((a) => a.startsWith("--print=")) &&
			!piArgs.includes("--no-extensions") &&
			piArgs.includes("--no-session"),
		"briefs: CLI arg builders omit incompatible --effort/--no-extensions flags and attach --print=<prompt>",
	);

	const agyOut = extractAgyPrintOutput('{"result":"{\\"title\\":\\"Test\\",\\"goal\\":\\"Goal\\"}","session_id":"abc-123"}');
	const piOut = extractPiJsonOutput(
		'{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"{\\"title\\":\\"Pi\\""}}\n' +
			'{"type":"message_end","message":{"role":"assistant","stopReason":"stop","content":[{"type":"text","text":"{\\"title\\":\\"Pi Title\\",\\"goal\\":\\"Pi Goal\\"}"}]}}',
	);
	check(
		agyOut.conversationId === "abc-123" &&
			parseBriefSuggestionResponse(agyOut.text)?.title === "Test" &&
			!piOut.error &&
			parseBriefSuggestionResponse(piOut.text)?.title === "Pi Title",
		"briefs: extractAgyPrintOutput and extractPiJsonOutput parse CLI responses and capture Agy cleanup ID",
	);

	const suggestDigest = buildBriefSuggestionInput({
		messages: [
			{ role: "user", content: continuePrompt },
			{ role: "assistant", content: [{ type: "text", text: "Switched to present wait2." }] },
		],
		editedFiles: ["src/swapchain.cpp"],
		project: "[[Projects/Vulkan]]",
	});
	check(
		suggestDigest.includes("Project: [[Projects/Vulkan]]") &&
			suggestDigest.includes('[Continued from brief "Vulkan frame pacing"]') &&
			suggestDigest.includes("Edited files: src/swapchain.cpp"),
		"briefs: buildBriefSuggestionInput builds compact high-signal digest for model title/goal suggestion",
	);

	// Mode delta explicitly declares replacement and supports pack-skill slash prompts when opted in.
	const emptyFuncDelta = formatModeDeltaBlock({
		mode: "functional",
		backend: "acp",
		activePacks: [],
		activeOpinionatedPacks: [],
		activeToolPacks: [],
		activeSkills: [],
		skillDirs: [],
		systemPromptSection: "",
		signature: "sig-func",
	});
	const slashRegular = withContext("/compact", { modeDelta: emptyFuncDelta });
	const slashPack = withContext("/daily-notes summarize today", { modeDelta: emptyFuncDelta, allowSlashModeDelta: true });
	check(
		emptyFuncDelta.includes("replaces any earlier <opinionated-mode> and <active-pack-skills>") &&
			emptyFuncDelta.includes("Active tool packs: none.") &&
			slashRegular === "/compact" &&
			slashPack.startsWith("<agent-mode-update>") &&
			splitContext(slashPack).text === "/daily-notes summarize today",
		"modes: formatModeDeltaBlock enforces full replacement and allows pack-skill slash deltas while keeping native slash commands intact",
	);

	// Remote suggest_brief HTTP API round-trip.
	const briefToken = generateServerToken();
	const briefServer = new PiRemoteServer({
		vaultName: () => "BriefVault",
		vaultPath: () => work,
		enabledModelPatterns: async () => [],
		sessionDirectories: () => [],
		lastSessionFile: () => "",
		heldSessionFiles: () => [],
		isSessionHeld: () => false,
		buildSpawnOptions: async () => ({ binary: "pi", args: [], cwd: work, env: process.env }),
		piCommand: async () => ({ binary: "pi", env: process.env, cwd: work }),
		installedPackages: async () => [],
		trashSession: async () => {},
		swapVersion: async (s) => s,
		suggestBrief: async ({ backend, input }) => ({
			title: `${backend.toUpperCase()} brief title`,
			goal: `Goal from ${input.slice(0, 20)}`,
			tags: ["remote", "brief"],
		}),
	});
	const briefPort = await briefServer.start({ port: 0, bindHost: "127.0.0.1", token: briefToken });
	const briefClient = new PiRemoteClient(() => ({ url: `ws://127.0.0.1:${briefPort}`, token: briefToken }));
	const remoteSuggestion = await briefClient.suggestBrief({ backend: "acp", input: "Conversation excerpt" });
	check(
		remoteSuggestion?.title === "ACP brief title" &&
			remoteSuggestion.goal.startsWith("Goal from Conversation") &&
			remoteSuggestion.tags.includes("remote"),
		"briefs: remote server suggest_brief round-trips model suggestions for Mobile/remote clients",
	);
	await briefServer.stop();
}

// ---- Composable project labels, domain mixed-layer skills, and background Project Memory ----
{
	// 1. Legacy compound group splits automatically into composable lowercase labels
	check(
		JSON.stringify(splitLegacyGroupToLabels("Gaming, Graphics & Linux")) === JSON.stringify(["gaming", "graphics", "linux"]) &&
			normalizeLabelSlug("  #AI & Agents  ") === "ai-agents",
		"labels: splitLegacyGroupToLabels decomposes compound groups into composable slugs",
	);

	const migratedCat = normalizeProjectCatalog({
		loaded: ["[[Projects/vodka]]"],
		groups: [{ name: "Gaming, Graphics & Linux", projects: ["[[Projects/vodka]]"] }],
	});
	const vodkaLabels = projectLabelsOf("[[Projects/vodka]]", migratedCat);
	check(
		JSON.stringify(vodkaLabels) === JSON.stringify(["gaming", "graphics", "linux"]) &&
			allKnownProjectLabels(migratedCat).includes("graphics"),
		"labels: normalizeProjectCatalog auto-migrates legacy groups into composable projectLabels",
	);

	// 2. Domain pack with BOTH functional and opinionated skills + automatic project inheritance
	const domainVault = join(work, "domain-vault");
	mkdirSync(join(domainVault, ".agents/skills/base-skill"), { recursive: true });
	writeFileSync(join(domainVault, ".agents/skills/base-skill/SKILL.md"), "---\nname: base-skill\ndescription: Always on baseline.\n---\n");
	mkdirSync(join(domainVault, ".agents/packs/systems-gpu/skills/sass-audit"), { recursive: true });
	writeFileSync(join(domainVault, ".agents/packs/systems-gpu/pack.json"), JSON.stringify({ label: "Systems & GPU", kind: "functional" }));
	writeFileSync(join(domainVault, ".agents/packs/systems-gpu/skills/sass-audit/SKILL.md"), "---\nname: sass-audit\ndescription: SASS audit.\n---\n");
	mkdirSync(join(domainVault, ".agents/packs/research/skills/fact-check"), { recursive: true });
	mkdirSync(join(domainVault, ".agents/packs/research/skills/literature-review"), { recursive: true });
	mkdirSync(join(domainVault, ".agents/packs/research/rules"), { recursive: true });
	writeFileSync(
		join(domainVault, ".agents/packs/research/pack.json"),
		JSON.stringify({
			label: "Academic & Research",
			kind: "domain",
			functionalSkills: ["fact-check"],
			opinionatedSkills: ["literature-review"],
		}),
	);
	writeFileSync(join(domainVault, ".agents/packs/research/skills/fact-check/SKILL.md"), "---\nname: fact-check\ndescription: Verify claims.\n---\n");
	writeFileSync(join(domainVault, ".agents/packs/research/skills/literature-review/SKILL.md"), "---\nname: literature-review\ndescription: Literature review.\n---\n");
	writeFileSync(join(domainVault, ".agents/packs/research/rules/AGENTS.md"), "Follow rigorous academic standards.");
	writeFileSync(
		join(domainVault, ".agents/modes.json"),
		JSON.stringify({
			defaultMode: "functional",
			packOrder: ["systems-gpu", "research"],
			labelSkills: {
				graphics: { functional: ["systems-gpu"], opinionated: [] },
				research: { functional: ["research"], opinionated: ["research"] },
			},
		}),
	);

	const domainCatalog = await loadPackCatalog(domainVault);
	check(
		domainCatalog.baselineSkills.length === 1 &&
			domainCatalog.baselineSkills[0].name === "base-skill" &&
			domainCatalog.packs.find((p) => p.id === "research")?.skills.find((s) => s.name === "fact-check")?.layer === "functional" &&
			domainCatalog.packs.find((p) => p.id === "research")?.skills.find((s) => s.name === "literature-review")?.layer === "opinionated",
		"domain packs: loadPackCatalog discovers baselineSkills and per-skill functional/opinionated layers",
	);

	// Project with composable labels ["graphics", "research"] inherits BOTH automatically;
	// Functional mode activates only functional skills; Opinionated mode adds THIS project's opinionated layer only.
	const projCat = normalizeProjectCatalog({
		projectLabels: {
			"[[Projects/GPU Paper]]": ["graphics", "research"],
			"[[Projects/GPU Only]]": ["graphics"],
		},
	});
	const paperResolved = resolveProjectTabModeState({
		catalog: domainCatalog,
		projectKey: "[[Projects/GPU Paper]]",
		projectCatalog: projCat,
	});
	const paperFuncRt = resolveModeRuntime(domainCatalog, paperResolved.state, "acp");
	const paperOpinState = setTabMode(paperResolved.state, "opinionated", domainCatalog, null, { skipFallback: true });
	const paperOpinRt = resolveModeRuntime(domainCatalog, paperOpinState, "acp");
	const gpuOnlyResolved = resolveProjectTabModeState({
		catalog: domainCatalog,
		projectKey: "[[Projects/GPU Only]]",
		projectCatalog: projCat,
	});
	const gpuOnlyOpinRt = resolveModeRuntime(
		domainCatalog,
		setTabMode(gpuOnlyResolved.state, "opinionated", domainCatalog, null, { skipFallback: true }),
		"acp",
	);
	check(
		paperFuncRt.activeSkills.map((s) => s.name).sort().join(",") === "fact-check,sass-audit" &&
			!paperFuncRt.systemPromptSection.includes("<opinionated-mode") &&
			paperOpinRt.activeSkills.map((s) => s.name).sort().join(",") === "fact-check,literature-review,sass-audit" &&
			paperOpinRt.systemPromptSection.includes("Follow rigorous academic standards.") &&
			gpuOnlyOpinRt.activeSkills.map((s) => s.name).join(",") === "sass-audit" &&
			!gpuOnlyOpinRt.systemPromptSection.includes("Follow rigorous academic standards."),
		"project skills: composable labels auto-compose functional & opinionated layers per project without cross-project leakage",
	);

	// Saving a tab override back to the project computes a clean delta
	const tweaked = toggleSkillInState(paperResolved.state, "research", "literature-review", domainCatalog, "acp", true);
	const override = computeProjectSkillOverride({
		catalog: domainCatalog,
		tabState: tweaked,
		projectKey: "[[Projects/GPU Paper]]",
		projectCatalog: projCat,
	});
	check(override?.mode === "opinionated", "project skills: computeProjectSkillOverride captures project-level mode/skill delta");

	// /mode +skillName toggles an individual skill directly
	const skillCmd = parseModeCommand("+fact-check", domainCatalog);
	check(
		skillCmd.kind === "toggle_skill" && skillCmd.packId === "research" && skillCmd.skillName === "fact-check" && skillCmd.enabled === true,
		"modes: /mode supports direct individual skill toggles",
	);

	// 3. Project Memory serialization, parsing, prompt context injection, and model update parsing
	const initialMem = createEmptyProjectMemory("[[Projects/Agent Workbench]]");
	const parsedUpd = parseProjectMemoryUpdateResponse(
		'```json\n{"conversationTitle":"Unified Navigator Redesign","tasks":[{"text":"Build Unified Navigator","status":"done"},{"text":"Wire idle memory sync","status":"in-progress","note":"Pi + Agy parity"}],"knowledge":["Memory lives in .agent-workbench/memory/"],"deadEnds":["Manual BriefModal flow"]}\n```',
	);
	const mergedMem = applyProjectMemoryUpdate(initialMem, parsedUpd, "acp:sess-9", 6, 1_700_000_000_000);
	const md = serializeProjectMemory(mergedMem);
	const reparsed = parseProjectMemory(md, "[[Projects/Agent Workbench]]");
	const summary = summarizeProjectMemory(reparsed);
	const ctxText = formatProjectMemoryContext(reparsed);
	const outgoing = withContext("Continue work", {
		project: "[[Projects/Agent Workbench]]",
		projectMode: "initial",
		projectMemory: ctxText,
	});
	check(
		projectMemorySlug("[[Projects/Agent Workbench]]") === "projects--agent-workbench" &&
			parsedUpd?.conversationTitle === "Unified Navigator Redesign" &&
			reparsed.tasks.length === 2 &&
			reparsed.tasks[0].status === "done" &&
			reparsed.tasks[1].status === "in-progress" &&
			reparsed.knowledge[0] === "Memory lives in .agent-workbench/memory/" &&
			reparsed.deadEnds[0] === "Manual BriefModal flow" &&
			reparsed.sessions["acp:sess-9"]?.messageCount === 6 &&
			summary.openTaskCount === 1 &&
			summary.doneTaskCount === 1 &&
			outgoing.includes("Project memory (auto-maintained tasks & knowledge):") &&
			outgoing.includes("Wire idle memory sync") &&
			splitContext(outgoing).text === "Continue work",
		"project memory: serialize/parse round-trip, task summary, and <obsidian-context> injection work cleanly",
	);

	const piMemArgs = buildPiMemoryArgs({ input: "turns", piModel: "google/gemini-2.5-flash" });
	const agyMemArgs = buildAgyMemoryArgs({ input: "turns", agyModel: "flash" });
	const memPrompt = buildProjectMemoryPromptInput({
		project: "[[Projects/Agent Workbench]]",
		currentMemory: reparsed,
		currentTitle: "Old title",
		titleLocked: false,
		newTurns: [{ role: "user", text: "Finished wiring idle sync" }],
	});
	check(
		piMemArgs.includes("--model") &&
			piMemArgs.includes("google/gemini-2.5-flash") &&
			agyMemArgs.includes("--model") &&
			agyMemArgs.includes("flash") &&
			memPrompt.includes("Finished wiring idle sync"),
		"project memory: Pi & Agy background runners pass configured briefing model and build incremental prompts",
	);

	// 4. Remote Project Memory API round-trip
	const memToken = generateServerToken();
	let serverMem = reparsed;
	const memServer = new PiRemoteServer({
		vaultName: () => "MemVault",
		vaultPath: () => work,
		enabledModelPatterns: async () => [],
		sessionDirectories: () => [],
		lastSessionFile: () => "",
		heldSessionFiles: () => [],
		isSessionHeld: () => false,
		buildSpawnOptions: async () => ({ binary: "pi", args: [], cwd: work, env: process.env }),
		piCommand: async () => ({ binary: "pi", env: process.env, cwd: work }),
		installedPackages: async () => [],
		trashSession: async () => {},
		swapVersion: async (s) => s,
		getProjectMemory: async () => serverMem,
		toggleProjectTask: async (_p, idx, next) => {
			serverMem = {
				...serverMem,
				tasks: serverMem.tasks.map((t, i) => (i === idx ? { ...t, status: next } : t)),
			};
			return serverMem;
		},
	});
	const memPort = await memServer.start({ port: 0, bindHost: "127.0.0.1", token: memToken });
	const memClient = new PiRemoteClient(() => ({ url: `ws://127.0.0.1:${memPort}`, token: memToken }));
	const fetchedMem = await memClient.getProjectMemory("[[Projects/Agent Workbench]]");
	const toggledMem = await memClient.toggleProjectTask("[[Projects/Agent Workbench]]", 1, "done");
	check(
		fetchedMem?.tasks.length === 2 && toggledMem?.tasks[1]?.status === "done",
		"project memory: remote get_project_memory and toggle_project_task round-trip cleanly",
	);
	await memServer.stop();

	// 5. Internal background helper session filtering
	check(
		isInternalSessionTitle("You are a concise background project-memory and conversation-title maintainer fo...") &&
			isInternalSessionTitle("You name and summarize a chat session for an Obsidian conversation brief index.") &&
			isInternalSessionTitle("You are answering a quick side question while the user's main session carries on.") &&
			!isInternalSessionTitle("Native64 Shader Recompilation Issue") &&
			!isInternalSessionTitle(""),
		"sessions: isInternalSessionTitle detects ephemeral background helper prompts and spares user titles",
	);
	const helperDir = join(work, "internal-helper-sessions");
	mkdirSync(helperDir);
	writeFileSync(
		join(helperDir, "helper.jsonl"),
		JSON.stringify({ type: "session", version: 3, id: "h1", timestamp: "2026-12-24T00:00:00Z", cwd: "/v" }) +
			"\n" +
			JSON.stringify({
				type: "message",
				id: "u1",
				parentId: null,
				message: {
					role: "user",
					content: "You are a concise background project-memory and conversation-title maintainer for Agent Workbench.",
				},
			}) +
			"\n",
	);
	writeFileSync(
		join(helperDir, "real.jsonl"),
		JSON.stringify({ type: "session", version: 3, id: "r1", timestamp: "2026-12-24T00:00:00Z", cwd: "/v" }) +
			"\n" +
			JSON.stringify({ type: "message", id: "u1", parentId: null, message: { role: "user", content: "Organize projects" } }) +
			"\n",
	);
	const filteredList = await listSessions(helperDir);
	check(
		filteredList.length === 1 && filteredList[0]?.title === "Organize projects",
		"sessions: listSessions excludes internal background helper sessions",
	);
	const acpFilterClient = new AcpClient();
	acpFilterClient.request = async () => ({
		sessions: [
			{ sessionId: "bg-mem", title: "You are a concise background project-memory and conversation-title maintainer fo...", updatedAt: "2026-12-24T00:35:00Z" },
			{ sessionId: "bg-brief", title: "You name and summarize a chat session for an Obsidian conversation brief index...", updatedAt: "2026-12-24T00:34:00Z" },
			{ sessionId: "real-1", title: "Organize projects and conversations", updatedAt: "2026-12-24T00:30:00Z" },
		],
	});
	const acpFiltered = await acpFilterClient.listSessions("/v");
	check(
		acpFiltered.length === 1 && acpFiltered[0]?.path === "acp:real-1",
		"sessions: AcpClient.listSessions excludes internal background Agy helper sessions",
	);

	// 6. Archived sessions synced state, project counts exclusion, and conversationDigest parsing
	let archA = createEmptySyncedState();
	archA = setSyncedSessionArchived(archA, "/vault/.pi/sessions/pi-1.jsonl", true, 1000, "desktop");
	archA = setSyncedSessionArchived(archA, "acp:tie-1", false, 2000, "desktop");
	let archB = normalizeSyncedState({
		archivedSessions: {
			"acp:tie-1": { value: true, updatedAt: 2000, device: "mobile" },
			"pi-1.jsonl": { value: false, updatedAt: 900, device: "mobile" },
			"acp:only-b": true,
		},
	});
	const archMerged = mergeSyncedStates(archA, archB);
	const archSet = archivedSessionsFromSyncedState(archMerged);
	check(
		archSet.has("pi-1.jsonl") &&
			archSet.has("acp:tie-1") &&
			archSet.has("acp:only-b") &&
			archMerged.updatedAt >= 2000,
		"syncedState: archivedSessions normalizes booleans, merges LWW, and breaks ties in favor of archived",
	);

	const fakeVaultApp = {
		vault: {
			getMarkdownFiles: () => [],
			getAbstractFileByPath: () => null,
		},
		metadataCache: {
			getFirstLinkpathDest: () => null,
			getFileCache: () => null,
		},
	};
	const countedProjects = listProjectOptions(fakeVaultApp, {
		conversationsFolder: "Conversations",
		sessionProjects: {
			"pi-1.jsonl": "[[Projects/Alpha]]",
			"pi-2.jsonl": "[[Projects/Alpha]]",
			"acp:only-b": "[[Projects/Alpha]]",
		},
		archivedSessions: archSet,
		briefs: [],
	});
	const alphaOpt = countedProjects.find((p) => sameProject(p.key, "[[Projects/Alpha]]"));
	check(
		alphaOpt?.count === 1,
		"projectScope: listProjectOptions excludes archived sessions from project counts",
		`count=${alphaOpt?.count}`,
	);

	const digestParsed = parseProjectMemoryUpdateResponse(
		JSON.stringify({
			conversationTitle: "Archive Pipeline Design",
			tasks: [{ text: "Build archive index", status: "done" }],
			knowledge: ["Raw transcripts stay on disk"],
			deadEnds: ["User-visible archive drawer"],
			conversationDigest: {
				summary: "Designed archive-only workflow feeding digests into .agent-workbench/conversations/.",
				decisions: ["Hide archived chats completely from Navigator UI"],
				topics: ["Archive", "Memory"],
				filesTouched: ["src/conversationIndex.ts", "src/main.ts"],
			},
		}),
	);
	const archivePrompt = buildProjectMemoryPromptInput({
		project: "[[Projects/Agent Workbench]]",
		currentMemory: reparsed,
		currentTitle: "Archive design",
		titleLocked: false,
		newTurns: [{ role: "user", text: "Let's archive it." }],
		archiving: true,
		existingDigest: { summary: "Old summary", topics: ["archive"] },
	});
	const legacyNoDigest = parseProjectMemoryUpdateResponse('{"conversationTitle":"No Digest Thread"}');
	check(
		digestParsed?.conversationDigest?.summary?.includes(".agent-workbench/conversations/") &&
			digestParsed.conversationDigest.topics?.includes("archive") &&
			digestParsed.conversationDigest.decisions?.[0]?.includes("Hide archived") &&
			archivePrompt.includes("Lifecycle: ARCHIVING") &&
			archivePrompt.includes("Old summary") &&
			legacyNoDigest?.conversationTitle === "No Digest Thread" &&
			legacyNoDigest.conversationDigest === undefined,
		"projectMemory: parses conversationDigest, includes ARCHIVING cue, and preserves backwards compatibility",
	);

	// 7. Conversation index CRUD, move, fallback digest, Pi/Agy transcript readers, search & pagination
	const convVault = join(work, "conv-vault");
	mkdirSync(convVault, { recursive: true });
	const piConvDir = join(work, "conv-pi-sessions");
	mkdirSync(piConvDir, { recursive: true });
	const piConvPath = join(piConvDir, "pi-arch-1.jsonl");
	writeFileSync(
		piConvPath,
		[
			JSON.stringify({ type: "session", version: 3, id: "p1", timestamp: "2026-12-24T00:00:00Z", cwd: convVault }),
			JSON.stringify({
				type: "message",
				id: "m1",
				message: {
					role: "user",
					timestamp: 1000,
					content: "<obsidian-context>\nProject scope: [[Projects/Alpha]]\n</obsidian-context>\n\nHow do we configure Vulkan üzüm shaders?",
				},
			}),
			JSON.stringify({
				type: "message",
				id: "m2",
				message: {
					role: "assistant",
					timestamp: 2000,
					content: [{ type: "text", text: "Enable VK_KHR_dynamic_rendering in src/vulkan.ts and run shader cache warmup." }],
				},
			}),
		].join("\n") + "\n",
	);
	const agyBrainDir = join(work, "conv-agy-brain");
	const agyLogsDir = join(agyBrainDir, "agy-arch-1", ".system_generated", "logs");
	mkdirSync(agyLogsDir, { recursive: true });
	writeFileSync(
		join(agyLogsDir, "transcript.jsonl"),
		[
			JSON.stringify({
				step_index: 0,
				type: "USER_INPUT",
				created_at: "2026-12-24T10:00:00Z",
				content:
					"<USER_REQUEST>\n<obsidian-context>\nProject scope: [[Projects/Alpha]]\n</obsidian-context>\n\nCheck Turkish folding for İstanbul\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nnow\n</ADDITIONAL_METADATA>\n<USER_SETTINGS_CHANGE>\nfoo\n</USER_SETTINGS_CHANGE>",
			}),
			JSON.stringify({
				step_index: 1,
				type: "PLANNER_RESPONSE",
				created_at: "2026-12-24T10:00:05Z",
				thinking: "internal secret thought should be ignored",
				content: "Normalized İstanbul and üzüm via normalizeSearchText.",
			}),
		].join("\n") + "\n",
	);
	const agyHelperLogs = join(agyBrainDir, "agy-helper", ".system_generated", "logs");
	mkdirSync(agyHelperLogs, { recursive: true });
	writeFileSync(
		join(agyHelperLogs, "transcript.jsonl"),
		JSON.stringify({
			step_index: 0,
			type: "USER_INPUT",
			content: "<USER_REQUEST>\nYou are a concise background project-memory and conversation-title maintainer for Agent Workbench.\n</USER_REQUEST>",
		}) + "\n",
	);

	const piTurns = await readSessionTranscriptTurns("pi-arch-1.jsonl", { sessionDirs: [piConvDir], brainDir: agyBrainDir });
	const agyTurns = await readSessionTranscriptTurns("acp:agy-arch-1", { sessionDirs: [piConvDir], brainDir: agyBrainDir });
	const helperTurns = await readAgyTranscriptTurns("acp:agy-helper", agyBrainDir);
	check(
		piTurns.length === 2 &&
			piTurns[0].text === "How do we configure Vulkan üzüm shaders?" &&
			agyTurns.length === 2 &&
			agyTurns[0].text === "Check Turkish folding for İstanbul" &&
			!agyTurns[1].text.includes("secret thought") &&
			helperTurns.length === 0,
		"conversationIndex: reads Pi & Agy transcripts cleanly and skips internal helper prompts",
	);

	const fallback = buildFallbackDigest(piTurns, "Vulkan setup");
	await upsertConversationIndexEntry(convVault, "[[Projects/Alpha]]", {
		sessionRef: "pi-arch-1.jsonl",
		sessionPath: piConvPath,
		backend: "pi",
		title: "Vulkan Shader Setup",
		status: "archived",
		updatedAt: 5000,
		archivedAt: 5000,
		messageCount: piTurns.length,
		digest: fallback,
	});
	await upsertConversationIndexEntry(convVault, "[[Projects/Alpha]]", {
		sessionRef: "acp:agy-arch-1",
		backend: "acp",
		title: "Turkish Accent Search",
		status: "active",
		updatedAt: 6000,
		messageCount: agyTurns.length,
		digest: { summary: "Verified folding logic", decisions: ["Fold ı/İ to i"], topics: ["search"] },
	});
	await moveConversationIndexEntry(convVault, "acp:agy-arch-1", "[[Projects/Alpha]]", "[[Projects/Beta]]");
	const alphaIdx = await readConversationIndex(convVault, "[[Projects/Alpha]]");
	const betaIdx = await readConversationIndex(convVault, "[[Projects/Beta]]");
	const allIdxs = await listAllConversationIndexes(convVault);
	const searchHits = await searchConversationEntries({
		query: "uzum dynamic_rendering",
		entries: Object.values(alphaIdx.entries),
		includeTranscripts: true,
		readTurns: (e) => readSessionTranscriptTurns(e.sessionPath ?? e.sessionRef, { sessionDirs: [piConvDir], brainDir: agyBrainDir }),
	});
	const foldedHits = await searchConversationEntries({
		query: "istanbul",
		entries: Object.values(betaIdx.entries),
		includeTranscripts: true,
		readTurns: (e) => readSessionTranscriptTurns(e.sessionPath ?? e.sessionRef, { sessionDirs: [piConvDir], brainDir: agyBrainDir }),
	});
	const paged = paginateTranscriptTurns(piTurns, 1, 1);
	check(
		Boolean(alphaIdx.entries["pi-arch-1.jsonl"]) &&
			!alphaIdx.entries["acp:agy-arch-1"] &&
			betaIdx.entries["acp:agy-arch-1"]?.project === "[[Projects/Beta]]" &&
			allIdxs.length === 2 &&
			fallback.filesTouched?.includes("src/vulkan.ts") &&
			searchHits.length === 1 &&
			searchHits[0].snippets.length >= 1 &&
			foldedHits.length === 1 &&
			paged.totalTurns === 2 &&
			paged.turns.length === 1 &&
			paged.turns[0].index === 1 &&
			paged.hasMore === false,
		"conversationIndex: CRUD, project move, fallback digest, Turkish-folded digest+transcript search, and pagination work",
	);

	// 8. System prompt hint + ObsidianControl + ObsidianMcpBridge per-tab caller routing
	const convSysPrompt = buildSystemPrompt("Notes", "");
	check(
		convSysPrompt.includes("obsidian_conversations") && !convSysPrompt.includes("the active note"),
		"buildSystemPrompt: mentions obsidian_conversations without re-introducing active-note injection",
	);

	const seenCalls = [];
	const mockControl = new ObsidianControl(
		fakeVaultApp,
		() => "",
		{ search: async () => ({ hits: [], related: [] }) },
		undefined,
		{
			query: async (req, caller) => {
				seenCalls.push({ req, caller });
				return { mode: req.mode, callerProject: caller?.project ?? null, callerTab: caller?.tabId ?? null };
			},
		},
	);
	const mockBridge = new ObsidianMcpBridge(
		mockControl,
		{ handle: async () => "{}" },
		() => ({ obsidianControl: true, browserControl: false }),
		(params) => ({
			tabId: params.get("tab") ?? undefined,
			project: params.get("tab") === "tab-42" ? "[[Projects/Alpha]]" : params.get("project"),
		}),
	);
	const stdioCfg = await mockBridge.stdioConfig({ obsidianControl: true, browserControl: false, tabId: "tab-42" });
	const mcpPort = Number(stdioCfg.args[2]);
	const mcpToken = stdioCfg.args[3];
	const mcpPath = stdioCfg.args[4];
	const mcpPost = async (method, params) => {
		const res = await fetch(`http://127.0.0.1:${mcpPort}${mcpPath}`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Authorization: `Bearer ${mcpToken}` },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
		});
		return await res.json();
	};
	const toolsResp = await mcpPost("tools/list", {});
	const callResp = await mcpPost("tools/call", { name: "obsidian_conversations", arguments: { mode: "list", status: "archived" } });
	mockBridge.stop();
	const parsedToolJson = JSON.parse(callResp?.result?.content?.[0]?.text ?? "{}");
	check(
		Array.isArray(toolsResp?.result?.tools) &&
			toolsResp.result.tools.some((t) => t.name === "obsidian_conversations") &&
			mcpPath.includes("tab=tab-42") &&
			parsedToolJson.callerProject === "[[Projects/Alpha]]" &&
			parsedToolJson.callerTab === "tab-42" &&
			seenCalls[0]?.req?.status === "archived",
		"mcpBridge: exposes obsidian_conversations and forwards per-tab caller context",
	);

	// 9. Remote archive_session & query_conversations round-trip
	const convToken = generateServerToken();
	let archivedViaRemote = null;
	const convServer = new PiRemoteServer({
		vaultName: () => "ConvVault",
		vaultPath: () => work,
		enabledModelPatterns: async () => [],
		sessionDirectories: () => [],
		lastSessionFile: () => "",
		heldSessionFiles: () => [],
		isSessionHeld: () => false,
		buildSpawnOptions: async () => ({ binary: "pi", args: [], cwd: work, env: process.env }),
		piCommand: async () => ({ binary: "pi", env: process.env, cwd: work }),
		installedPackages: async () => [],
		trashSession: async () => {},
		swapVersion: async (s) => s,
		archiveSession: async (opts) => {
			archivedViaRemote = opts;
			return { ok: true };
		},
		queryConversations: async (req, caller) => ({
			project: caller?.project ?? req.project ?? "all",
			active: [],
			archived: archivedViaRemote ? [{ id: archivedViaRemote.sessionFile, title: archivedViaRemote.title }] : [],
		}),
	});
	const convPort = await convServer.start({ port: 0, bindHost: "127.0.0.1", token: convToken });
	const convClient = new PiRemoteClient(() => ({ url: `ws://127.0.0.1:${convPort}`, token: convToken }));
	const archRes = await convClient.archiveSession({
		sessionFile: "acp:remote-1",
		projectKey: "[[Projects/Alpha]]",
		backend: "acp",
		title: "Remote Archive Test",
	});
	const queryRes = await convClient.queryConversations({ mode: "list", status: "archived" }, { project: "[[Projects/Alpha]]" });
	check(
		archRes?.ok === true &&
			archivedViaRemote?.sessionFile === "acp:remote-1" &&
			queryRes?.project === "[[Projects/Alpha]]" &&
			queryRes?.archived?.[0]?.title === "Remote Archive Test",
		"remote: archive_session and query_conversations round-trip cleanly",
	);
	await convServer.stop();

	// 10. Project scope selection: All (null) / No project (NO_PROJECT_SCOPE) / real project
	check(
		normalizeProjectScope(null) === null &&
			normalizeProjectScope("") === null &&
			normalizeProjectScope(NO_PROJECT_SCOPE) === NO_PROJECT_SCOPE &&
			isNoProjectScope(NO_PROJECT_SCOPE) &&
			!isNoProjectScope(null) &&
			normalizeProjectScope("Projects/Alpha") === "[[Projects/Alpha]]" &&
			activeRealProjectOfScope(null) === null &&
			activeRealProjectOfScope(NO_PROJECT_SCOPE) === null &&
			activeRealProjectOfScope("[[Projects/Alpha]]") === "[[Projects/Alpha]]" &&
			matchesProjectScope(null, null) &&
			matchesProjectScope("[[Projects/Alpha]]", null) &&
			matchesProjectScope(null, NO_PROJECT_SCOPE) &&
			!matchesProjectScope("[[Projects/Alpha]]", NO_PROJECT_SCOPE) &&
			matchesProjectScope("[[Projects/Alpha]]", "[[Projects/Alpha]]") &&
			!matchesProjectScope(null, "[[Projects/Alpha]]") &&
			!matchesProjectScope("[[Projects/Beta]]", "[[Projects/Alpha]]"),
		"projectScope: normalizeProjectScope, activeRealProjectOfScope, and matchesProjectScope handle All / No project / real projects",
	);

	// 11. Quote-safe normalizeProjectKey, Agnostic/Opinionated alias, and Skill Evolution (create, web search/install, proposals, MCP)
	check(
		normalizeProjectKey('"[[Projects/GTA VI]]"') === "[[Projects/GTA VI]]" &&
			normalizeProjectKey('[["Projects/GTA VI"]]') === "[[Projects/GTA VI]]" &&
			normalizeProjectKey('[["[[Projects/GTA VI]]"]]') === "[[Projects/GTA VI]]" &&
			normalizeProjectKey("'Projects/Life'") === "[[Projects/Life]]" &&
			normalizeEvolutionLayer("agnostic") === "functional" &&
			normalizeEvolutionLayer("opinionated") === "opinionated",
		"projectScope & skillEvolution: strip accidental quotes from project keys and normalize agnostic/opinionated layers",
	);

	const evoVault = join(work, "skill-evo-vault");
	mkdirSync(join(evoVault, ".agents"), { recursive: true });
	writeFileSync(join(evoVault, ".agents/modes.json"), JSON.stringify({ defaultMode: "functional", packOrder: ["archive"], labelSkills: {} }, null, 2));

	const createdAgnostic = await createOrUpdatePackSkill(evoVault, {
		packId: "software",
		skillName: "contract-check",
		description: "Verify API schemas mechanically.",
		layer: "functional",
		content: "# Contract Check\n\nRun schema diff.",
		assignToLabel: "software",
	});
	const createdOpin = await createOrUpdatePackSkill(evoVault, {
		packId: "software",
		skillName: "calm-taste",
		description: "Calm minimal UX choices.",
		layer: "opinionated",
		content: "# Calm Taste\n\nPrefer progressive disclosure.",
		assignToLabel: "software",
	});

	const mockFetcher = async (url) => {
		if (url.startsWith("https://skills.sh/api/search")) {
			return {
				ok: true,
				status: 200,
				json: async () => ({
					skills: [{ id: "acme/skills/godot-oracle", source: "acme/skills", skillId: "godot-oracle", name: "godot-oracle", installs: 4200 }],
				}),
				text: async () => "",
			};
		}
		if (url.includes("/git/trees/HEAD")) {
			return {
				ok: true,
				status: 200,
				json: async () => ({ tree: [{ path: "skills/godot/godot-oracle/SKILL.md", type: "blob" }] }),
				text: async () => "",
			};
		}
		return {
			ok: true,
			status: 200,
			json: async () => ({}),
			text: async () => "---\nname: godot-oracle\ndescription: Headless Godot CLI validator.\n---\n\n# Godot Oracle\nRun `godot --headless`.\n",
		};
	};

	const webHits = await searchInternetSkills("godot", { fetcher: mockFetcher });
	const installedWeb = await installInternetSkill(evoVault, {
		source: webHits[0].source,
		skillId: webHits[0].skillId,
		url: webHits[0].url,
		packId: "game-dev",
		assignToLabel: "game-dev",
		fetcher: mockFetcher,
	});
	const evoCatalog = await loadPackCatalog(evoVault);
	const swPack = evoCatalog.packs.find((p) => p.id === "software");
	const gdPack = evoCatalog.packs.find((p) => p.id === "game-dev");
	const agnosticCmd = parseModeCommand("agnostic", evoCatalog);
	const parsedWithSkills = parseProjectMemoryUpdateResponse(
		JSON.stringify({
			conversationTitle: "Godot Headless Check",
			tasks: [{ text: "Add headless check", status: "done" }],
			skillSuggestions: [
				{
					action: "search-web",
					skillName: "godot-shaders",
					packId: "game-dev",
					layer: "agnostic",
					rationale: "Recurring shader pipeline debugging in Godot.",
					targetScope: "label",
					targetLabel: "game-dev",
					searchQuery: "godot shaders",
				},
			],
		}),
	);
	const upserted = upsertSkillProposals(createEmptySkillEvolutionStore(), {
		project: "[[Projects/3D Tomb Game]]",
		labels: ["3d", "game-dev"],
		suggestions: parsedWithSkills?.skillSuggestions ?? [],
	});
	await writeSkillEvolutionStore(evoVault, upserted.store);
	const reloadedStore = await readSkillEvolutionStore(evoVault);

	check(
		createdAgnostic.layer === "functional" &&
			createdOpin.layer === "opinionated" &&
			swPack?.kind === "domain" &&
			swPack.skills.length === 2 &&
			webHits.length === 1 &&
			installedWeb.skillName === "godot-oracle" &&
			installedWeb.layer === "functional" &&
			gdPack?.skills.some((s) => s.name === "godot-oracle") &&
			agnosticCmd.kind === "set_mode" &&
			agnosticCmd.mode === "functional" &&
			parsedWithSkills?.skillSuggestions?.length === 1 &&
			reloadedStore.proposals.length === 1 &&
			reloadedStore.proposals[0].action === "search-web",
		"skillEvolution: local creation, web search/install, dual-layer pack updates, agnostic command, and proposal persistence work cleanly",
	);
}
