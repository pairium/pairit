import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { Elysia } from "elysia";
import { ACTIVE_WINDOW_MS, STALE_SESSION_MS } from "../lib/activity";
import {
	type DataDeleteCollections,
	type DataDeleteCounts,
	type DataSummaryCollections,
	deleteStudyData,
	type StudyDataSummary,
	summarizeStudyData,
} from "../lib/data-delete";

// Same stand-in as media.test.ts / admin-activity.test.ts (bun shares module
// mocks across test files): x-test-user picks a user by id; x-test-role falls
// back for role-based tests; "admin" is an admin.
mock.module("../lib/auth-middleware", () => ({
	authMiddleware: (app: Elysia) =>
		app.derive(({ request }) => {
			const id =
				request.headers.get("x-test-user") ??
				request.headers.get("x-test-role");
			if (!id) return { user: null, session: null, isAdmin: false };
			return {
				user: { id, email: `${id}@example.com` },
				session: null,
				isAdmin: id === "admin",
			};
		}),
}));
mock.module("../lib/auth", () => ({ auth: {} }));

const { createDataRoutes } = await import("./data");

const owners = new Map<string, string | undefined>();
const deletedCalls: string[] = [];
const summaryCalls: string[] = [];
let shouldFailDelete = false;
let shouldFailSummary = false;

const mockCounts: DataDeleteCounts = {
	sessions: 12,
	events: 140,
	chatMessages: 35,
	groups: 6,
	workspaceDocuments: 6,
	workspaceUpdates: 82,
	timers: 4,
};

const mockSummary: StudyDataSummary = {
	counts: mockCounts,
	lastActivityAt: "2026-11-29T16:50:00.000Z",
	activeSessionCount: 2,
};

const routes = createDataRoutes({
	findConfigOwner: async (configId) => {
		if (!owners.has(configId)) return { found: false };
		return { found: true, owner: owners.get(configId) };
	},
	summarizeData: async (configId) => {
		summaryCalls.push(configId);
		if (shouldFailSummary) throw new Error("db unreachable");
		return { ...mockSummary, counts: { ...mockSummary.counts } };
	},
	deleteData: async (configId) => {
		deletedCalls.push(configId);
		if (shouldFailDelete) throw new Error("db unreachable");
		return { ...mockCounts };
	},
});

function callDelete(user: string | null, configId: string): Promise<Response> {
	const headers: Record<string, string> = {};
	if (user) headers["x-test-user"] = user;
	return routes.handle(
		new Request(`http://localhost/data/${encodeURIComponent(configId)}`, {
			method: "DELETE",
			headers,
		}),
	);
}

function callSummary(user: string | null, configId: string): Promise<Response> {
	const headers: Record<string, string> = {};
	if (user) headers["x-test-user"] = user;
	return routes.handle(
		new Request(
			`http://localhost/data/${encodeURIComponent(configId)}/summary`,
			{ method: "GET", headers },
		),
	);
}

beforeEach(() => {
	owners.clear();
	deletedCalls.length = 0;
	summaryCalls.length = 0;
	shouldFailDelete = false;
	shouldFailSummary = false;
	owners.set("study-a", "alice");
	owners.set("legacy-unowned", undefined);
});

describe("GET /data/:configId/summary", () => {
	test("unauthenticated request gets 401", async () => {
		const res = await callSummary(null, "study-a");
		expect(res.status).toBe(401);
		expect(summaryCalls).toEqual([]);
	});

	test("unknown config gets 404", async () => {
		const res = await callSummary("alice", "missing-study");
		expect(res.status).toBe(404);
		expect(summaryCalls).toEqual([]);
	});

	test("another researcher gets 403", async () => {
		const res = await callSummary("bob", "study-a");
		expect(res.status).toBe(403);
		expect(summaryCalls).toEqual([]);
	});

	test("admin who does not own the config gets 403", async () => {
		const res = await callSummary("admin", "study-a");
		expect(res.status).toBe(403);
		expect(summaryCalls).toEqual([]);
	});

	test("config without an owner gets 403", async () => {
		const res = await callSummary("alice", "legacy-unowned");
		expect(res.status).toBe(403);
		expect(summaryCalls).toEqual([]);
	});

	test("owner receives counts and recent activity summary", async () => {
		const res = await callSummary("alice", "study-a");
		expect(res.status).toBe(200);
		expect(summaryCalls).toEqual(["study-a"]);
		expect(await res.json()).toEqual({
			configId: "study-a",
			...mockSummary,
		});
	});

	test("returns 500 on internal database error", async () => {
		shouldFailSummary = true;
		const res = await callSummary("alice", "study-a");
		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({
			error: "internal",
			message: "Internal server error",
		});
	});
});

describe("DELETE /data/:configId", () => {
	test("unauthenticated request gets 401", async () => {
		const res = await callDelete(null, "study-a");
		expect(res.status).toBe(401);
		expect(deletedCalls).toEqual([]);
	});

	test("unknown config gets 404", async () => {
		const res = await callDelete("alice", "missing-study");
		expect(res.status).toBe(404);
		expect(deletedCalls).toEqual([]);
	});

	test("another researcher gets 403", async () => {
		const res = await callDelete("bob", "study-a");
		expect(res.status).toBe(403);
		expect(deletedCalls).toEqual([]);
	});

	test("admin who does not own the config gets 403", async () => {
		const res = await callDelete("admin", "study-a");
		expect(res.status).toBe(403);
		expect(deletedCalls).toEqual([]);
	});

	test("config without an owner gets 403", async () => {
		const res = await callDelete("alice", "legacy-unowned");
		expect(res.status).toBe(403);
		expect(deletedCalls).toEqual([]);
	});

	test("owner deletes study data and receives per-collection counts", async () => {
		const res = await callDelete("alice", "study-a");
		expect(res.status).toBe(200);
		expect(deletedCalls).toEqual(["study-a"]);
		expect(await res.json()).toEqual({
			configId: "study-a",
			deleted: mockCounts,
		});
	});

	test("returns 500 on internal database error", async () => {
		shouldFailDelete = true;
		const res = await callDelete("alice", "study-a");
		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({
			error: "internal",
			message: "Internal server error",
		});
	});
});

describe("summarizeStudyData", () => {
	test("counts all 7 collections, latest activity, and active sessions", async () => {
		const fixedNow = new Date("2026-11-29T17:00:00.000Z");
		const lastUpdated = new Date("2026-11-29T16:55:00.000Z");
		const sessionCountFilters: Record<string, unknown>[] = [];
		const otherFilters: Record<string, Record<string, unknown>[]> = {};

		const makeCountCol = (name: string, count: number) => async () => ({
			countDocuments: async (filter: Record<string, unknown>) => {
				otherFilters[name] = [...(otherFilters[name] ?? []), filter];
				return count;
			},
		});

		const collections: DataSummaryCollections = {
			sessions: async () => ({
				countDocuments: async (filter: Record<string, unknown>) => {
					sessionCountFilters.push(filter);
					return "endedAt" in filter ? 3 : 10;
				},
				findOne: async () => ({ updatedAt: lastUpdated }),
			}),
			events: makeCountCol("events", 200),
			chatMessages: makeCountCol("chat_messages", 45),
			groups: makeCountCol("groups", 5),
			workspaceDocuments: makeCountCol("workspace_documents", 5),
			workspaceUpdates: makeCountCol("workspace_updates", 90),
			timers: makeCountCol("timers", 3),
		};

		const summary = await summarizeStudyData(
			"study-xyz",
			collections,
			() => fixedNow,
		);

		expect(summary).toEqual({
			counts: {
				sessions: 10,
				events: 200,
				chatMessages: 45,
				groups: 5,
				workspaceDocuments: 5,
				workspaceUpdates: 90,
				timers: 3,
			},
			lastActivityAt: lastUpdated.toISOString(),
			activeSessionCount: 3,
		});

		expect(sessionCountFilters).toEqual([
			{ configId: "study-xyz" },
			{
				configId: "study-xyz",
				endedAt: null,
				updatedAt: { $gte: new Date(fixedNow.getTime() - ACTIVE_WINDOW_MS) },
				createdAt: { $gte: new Date(fixedNow.getTime() - STALE_SESSION_MS) },
			},
		]);
		expect(otherFilters).toEqual({
			events: [{ configId: "study-xyz" }],
			chat_messages: [{ configId: "study-xyz" }],
			groups: [{ configId: "study-xyz" }],
			workspace_documents: [{ configId: "study-xyz" }],
			workspace_updates: [{ configId: "study-xyz" }],
			timers: [{ configId: "study-xyz" }],
		});
	});

	test("returns null lastActivityAt when no sessions exist", async () => {
		const emptyCol = async () => ({ countDocuments: async () => 0 });
		const collections: DataSummaryCollections = {
			sessions: async () => ({
				countDocuments: async () => 0,
				findOne: async () => null,
			}),
			events: emptyCol,
			chatMessages: emptyCol,
			groups: emptyCol,
			workspaceDocuments: emptyCol,
			workspaceUpdates: emptyCol,
			timers: emptyCol,
		};

		const summary = await summarizeStudyData("empty-study", collections);
		expect(summary).toEqual({
			counts: {
				sessions: 0,
				events: 0,
				chatMessages: 0,
				groups: 0,
				workspaceDocuments: 0,
				workspaceUpdates: 0,
				timers: 0,
			},
			lastActivityAt: null,
			activeSessionCount: 0,
		});
	});
});

describe("deleteStudyData", () => {
	test("deletes matching configId documents from all 7 collections", async () => {
		const calls: Record<string, { configId: string }[]> = {};
		const makeCol = (name: string, deletedCount: number) => async () => ({
			deleteMany: async (filter: { configId: string }) => {
				calls[name] = [...(calls[name] ?? []), filter];
				return { deletedCount };
			},
		});

		const collections: DataDeleteCollections = {
			sessions: makeCol("sessions", 10),
			events: makeCol("events", 200),
			chatMessages: makeCol("chat_messages", 45),
			groups: makeCol("groups", 5),
			workspaceDocuments: makeCol("workspace_documents", 5),
			workspaceUpdates: makeCol("workspace_updates", 90),
			timers: makeCol("timers", 3),
		};

		const counts = await deleteStudyData("study-xyz", collections);
		expect(counts).toEqual({
			sessions: 10,
			events: 200,
			chatMessages: 45,
			groups: 5,
			workspaceDocuments: 5,
			workspaceUpdates: 90,
			timers: 3,
		});
		expect(calls).toEqual({
			sessions: [{ configId: "study-xyz" }],
			events: [{ configId: "study-xyz" }],
			chat_messages: [{ configId: "study-xyz" }],
			groups: [{ configId: "study-xyz" }],
			workspace_documents: [{ configId: "study-xyz" }],
			workspace_updates: [{ configId: "study-xyz" }],
			timers: [{ configId: "study-xyz" }],
		});
	});
});
