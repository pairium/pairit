import { describe, expect, test } from "bun:test";
import {
	dataDeleteWarning,
	formatDataDeleteSummary,
	matchesDeleteConfirmation,
	totalDeletedCount,
} from "./data-delete";

describe("data-delete CLI helpers", () => {
	test("confirmation requires exact configId match (trimmed) and rejects null/empty", () => {
		expect(
			matchesDeleteConfirmation("my-study-abc123", "my-study-abc123"),
		).toBe(true);
		expect(
			matchesDeleteConfirmation("  my-study-abc123\n", "my-study-abc123"),
		).toBe(true);
		expect(matchesDeleteConfirmation("y", "my-study-abc123")).toBe(false);
		expect(matchesDeleteConfirmation("yes", "my-study-abc123")).toBe(false);
		expect(
			matchesDeleteConfirmation("MY-STUDY-ABC123", "my-study-abc123"),
		).toBe(false);
		expect(matchesDeleteConfirmation("", "my-study-abc123")).toBe(false);
		expect(matchesDeleteConfirmation(null, "my-study-abc123")).toBe(false);
	});

	test("warning mentions export and config delete", () => {
		const text = dataDeleteWarning("study-123");
		expect(text).toContain("pairit data export study-123");
		expect(text).toContain("pairit config delete study-123");
		expect(text).toContain("permanently deletes");
	});

	test("warning includes counts, last activity, and live-session warning when summary is given", () => {
		const text = dataDeleteWarning("study-123", {
			counts: {
				sessions: 14,
				events: 210,
				chatMessages: 30,
				groups: 7,
				workspaceDocuments: 7,
				workspaceUpdates: 95,
				timers: 2,
			},
			lastActivityAt: "2026-11-29T16:58:00.000Z",
			activeSessionCount: 3,
		});
		expect(text).toContain("sessions: 14");
		expect(text).toContain("events: 210");
		expect(text).toContain("last session activity: 2026-11-29T16:58:00.000Z");
		expect(text).toContain(
			"⚠ WARNING: 3 active sessions updated in the last 15 minutes",
		);
		expect(text).toContain("pairit data export study-123");
	});

	test("warning omits live-session alert when no sessions are active", () => {
		const text = dataDeleteWarning("study-123", {
			counts: {
				sessions: 14,
				events: 210,
				chatMessages: 0,
				groups: 0,
				workspaceDocuments: 0,
				workspaceUpdates: 0,
				timers: 0,
			},
			lastActivityAt: "2026-11-20T12:00:00.000Z",
			activeSessionCount: 0,
		});
		expect(text).toContain("last session activity: 2026-11-20T12:00:00.000Z");
		expect(text).not.toContain("⚠ WARNING:");
	});

	test("summary prints zero-record message when nothing existed", () => {
		const empty = {
			sessions: 0,
			events: 0,
			chatMessages: 0,
			groups: 0,
			workspaceDocuments: 0,
			workspaceUpdates: 0,
			timers: 0,
		};
		expect(totalDeletedCount(empty)).toBe(0);
		expect(formatDataDeleteSummary("study-123", empty)).toBe(
			"✓ No participant data found for study-123 (0 records deleted)",
		);
	});

	test("summary lists all 7 collection counts", () => {
		const counts = {
			sessions: 25,
			events: 400,
			chatMessages: 120,
			groups: 12,
			workspaceDocuments: 12,
			workspaceUpdates: 310,
			timers: 0,
		};
		expect(totalDeletedCount(counts)).toBe(879);
		const out = formatDataDeleteSummary("study-123", counts);
		expect(out).toContain("✓ Deleted participant data for study-123");
		expect(out).toContain("sessions: 25");
		expect(out).toContain("events: 400");
		expect(out).toContain("chat messages: 120");
		expect(out).toContain("groups: 12");
		expect(out).toContain("workspace documents: 12");
		expect(out).toContain("workspace updates: 310");
		expect(out).toContain("timers: 0");
	});
});
