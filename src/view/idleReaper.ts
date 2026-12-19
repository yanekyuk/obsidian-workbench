export interface IdleTabCandidate {
	index: number;
	isActive: boolean;
	canAutoUnload: boolean;
	lastActiveAt: number;
}

export interface IdleReapOptions {
	/** Maximum number of idle background tabs to keep warm (-1 = unlimited, 0 = unload all idle background tabs). */
	maxIdleBackground: number;
	/** Unload idle background tabs untouched for at least this many ms (0 = disabled). */
	idleTtlMs: number;
	/** Current epoch timestamp in ms. */
	now: number;
}

/**
 * Picks indices of idle background tabs that should be put to sleep to bound memory and child-process count.
 * Active tabs and busy/asking/subagent-running tabs (`canAutoUnload === false`) are never selected.
 */
export function pickIdleTabsToUnload(tabs: readonly IdleTabCandidate[], opts: IdleReapOptions): number[] {
	const eligible = tabs
		.filter((tab) => !tab.isActive && tab.canAutoUnload)
		.sort((a, b) => b.lastActiveAt - a.lastActiveAt);

	const toUnload: number[] = [];
	for (let i = 0; i < eligible.length; i++) {
		const tab = eligible[i];
		const overCap = opts.maxIdleBackground >= 0 && i >= opts.maxIdleBackground;
		const expired = opts.idleTtlMs > 0 && opts.now - tab.lastActiveAt >= opts.idleTtlMs;
		if (overCap || expired) toUnload.push(tab.index);
	}
	return toUnload;
}
