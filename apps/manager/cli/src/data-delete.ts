/**
 * Helpers for `pairit data delete <configId>`.
 */

export type DataDeleteCounts = {
	sessions: number;
	events: number;
	chatMessages: number;
	groups: number;
	workspaceDocuments: number;
	workspaceUpdates: number;
	timers: number;
};

export type DataSummaryResponse = {
	configId: string;
	counts: DataDeleteCounts;
	lastActivityAt: string | null;
	activeSessionCount: number;
};

export type DataDeleteResponse = {
	configId: string;
	deleted: DataDeleteCounts;
};

function formatCountLines(counts: DataDeleteCounts): string[] {
	return [
		`  sessions: ${counts.sessions}`,
		`  events: ${counts.events}`,
		`  chat messages: ${counts.chatMessages}`,
		`  groups: ${counts.groups}`,
		`  workspace documents: ${counts.workspaceDocuments}`,
		`  workspace updates: ${counts.workspaceUpdates}`,
		`  timers: ${counts.timers}`,
	];
}

export function dataDeleteWarning(
	configId: string,
	summary?: Omit<DataSummaryResponse, "configId">,
): string {
	const lines = [
		`This permanently deletes all participant data for ${configId}:`,
	];
	if (summary) {
		lines.push(...formatCountLines(summary.counts));
		if (summary.lastActivityAt) {
			lines.push(`  last session activity: ${summary.lastActivityAt}`);
		}
		if (summary.activeSessionCount > 0) {
			const noun =
				summary.activeSessionCount === 1 ? "active session" : "active sessions";
			lines.push(
				`⚠ WARNING: ${summary.activeSessionCount} ${noun} updated in the last 15 minutes (study may still be live).`,
			);
		}
	} else {
		lines.push(
			"(sessions, events, chat messages, groups, workspaces, and timers).",
		);
	}
	lines.push(`Export your data first with: pairit data export ${configId}`);
	lines.push(
		`The config itself is kept until you run: pairit config delete ${configId}`,
	);
	return lines.join("\n");
}

export function matchesDeleteConfirmation(
	input: string | null,
	configId: string,
): boolean {
	if (input === null) return false;
	return input.trim() === configId;
}

export function totalDeletedCount(deleted: DataDeleteCounts): number {
	return (
		deleted.sessions +
		deleted.events +
		deleted.chatMessages +
		deleted.groups +
		deleted.workspaceDocuments +
		deleted.workspaceUpdates +
		deleted.timers
	);
}

export function formatDataDeleteSummary(
	configId: string,
	deleted: DataDeleteCounts,
): string {
	const total = totalDeletedCount(deleted);
	if (total === 0) {
		return `✓ No participant data found for ${configId} (0 records deleted)`;
	}
	return [
		`✓ Deleted participant data for ${configId}`,
		...formatCountLines(deleted),
	].join("\n");
}
