/**
 * Data export and deletion routes for manager server
 * GET    /data/:configId/sessions - Export sessions for a config
 * GET    /data/:configId/events - Export events for a config
 * GET    /data/:configId/chat-messages - Export chat messages for a config
 * GET    /data/:configId/groups - Export groups for a config
 * GET    /data/:configId/survey-responses - Export survey responses for a config
 * GET    /data/:configId/workspace-documents - Export final workspaces and who wrote what
 * GET    /data/:configId/workspace-updates - Export every workspace change
 * GET    /data/:configId/summary - Per-collection record counts and recent activity
 * DELETE /data/:configId - Permanently delete all participant data for a config
 */
import { Elysia, t } from "elysia";
import { authMiddleware } from "../lib/auth-middleware";
import { mapWithConcurrency } from "../lib/concurrency";
import {
	type Cursor,
	CursorError,
	cursorFilter,
	encodeCursor,
	parseCursor,
	parseLimit,
} from "../lib/cursor";
import {
	type DataDeleteCounts,
	deleteStudyData,
	type StudyDataSummary,
	summarizeStudyData,
} from "../lib/data-delete";
import {
	getChatMessagesCollection,
	getConfigsCollection,
	getEventsCollection,
	getGroupsCollection,
	getSessionsCollection,
	getWorkspaceDocumentsCollection,
	getWorkspaceUpdatesCollection,
} from "../lib/db";
import { toSessionExport } from "../lib/session-export";
import { rebuildWorkspace } from "../lib/workspace-authorship";

// Parallel update-log reads + Y.Doc rebuilds per workspace-documents page
const WORKSPACE_REBUILD_CONCURRENCY = 8;

const paginationQuerySchema = t.Object({
	since: t.Optional(t.String()),
	limit: t.Optional(t.String()),
});

type PaginationQuery = { since?: string; limit?: string };

function parsePagination(
	query: PaginationQuery,
): { cursor: Cursor | null; limit: number } | CursorError {
	try {
		return {
			cursor: parseCursor(query.since),
			limit: parseLimit(query.limit),
		};
	} catch (err) {
		if (err instanceof CursorError) return err;
		throw err;
	}
}

export type DataDeleteHandlerDeps = {
	findConfigOwner: (
		configId: string,
	) => Promise<{ found: false } | { found: true; owner: string | undefined }>;
	summarizeData: (configId: string) => Promise<StudyDataSummary>;
	deleteData: (configId: string) => Promise<DataDeleteCounts>;
};

const defaultDeleteDeps: DataDeleteHandlerDeps = {
	findConfigOwner: async (configId) => {
		const configsCollection = await getConfigsCollection();
		const config = await configsCollection.findOne({ configId });
		if (!config) return { found: false };
		return { found: true, owner: config.owner };
	},
	summarizeData: (configId) => summarizeStudyData(configId),
	deleteData: (configId) => deleteStudyData(configId),
};

export function createDataRoutes(
	deleteDeps: DataDeleteHandlerDeps = defaultDeleteDeps,
) {
	return new Elysia({ prefix: "/data" })
		.use(authMiddleware)
		.get(
			"/:configId/summary",
			async ({ params: { configId }, set, user }) => {
				if (!user) {
					set.status = 401;
					return { error: "unauthorized", message: "Not authenticated" };
				}

				try {
					const config = await deleteDeps.findConfigOwner(configId);
					if (!config.found) {
						set.status = 404;
						return { error: "not_found", message: "Config not found" };
					}
					if (config.owner !== user.id) {
						set.status = 403;
						return {
							error: "forbidden",
							message: "Not authorized to inspect this config's data",
						};
					}

					const summary = await deleteDeps.summarizeData(configId);
					return { configId, ...summary };
				} catch (err) {
					console.error("data summary error", err);
					set.status = 500;
					return {
						error: "internal",
						message: "Internal server error",
					};
				}
			},
			{
				params: t.Object({ configId: t.String({ minLength: 1 }) }),
			},
		)
		.delete(
			"/:configId",
			async ({ params: { configId }, set, user }) => {
				if (!user) {
					set.status = 401;
					return { error: "unauthorized", message: "Not authenticated" };
				}

				try {
					const config = await deleteDeps.findConfigOwner(configId);
					if (!config.found) {
						set.status = 404;
						return { error: "not_found", message: "Config not found" };
					}
					if (config.owner !== user.id) {
						set.status = 403;
						return {
							error: "forbidden",
							message: "Not authorized to delete this config's data",
						};
					}

					const deleted = await deleteDeps.deleteData(configId);
					return { configId, deleted };
				} catch (err) {
					console.error("data delete error", err);
					set.status = 500;
					return {
						error: "internal",
						message: "Internal server error",
					};
				}
			},
			{
				params: t.Object({ configId: t.String({ minLength: 1 }) }),
			},
		)
		.get(
			"/:configId/sessions",
			async ({ params: { configId }, query, set, user }) => {
				if (!user) {
					set.status = 401;
					return { error: "unauthorized", message: "Not authenticated" };
				}

				const configsCollection = await getConfigsCollection();
				const config = await configsCollection.findOne({ configId });
				if (!config) {
					set.status = 404;
					return { error: "not_found", message: "Config not found" };
				}
				if (config.owner !== user.id) {
					set.status = 403;
					return {
						error: "forbidden",
						message: "Not authorized to export this config's data",
					};
				}

				const pag = parsePagination(query);
				if (pag instanceof CursorError) {
					set.status = 400;
					return { error: "bad_request", message: pag.message };
				}
				const { cursor, limit } = pag;

				const sessionsCollection = await getSessionsCollection();
				const filter = cursor
					? { configId, ...cursorFilter("createdAt", cursor) }
					: { configId };
				const sessions = await sessionsCollection
					.find(filter)
					.sort({ createdAt: 1, _id: 1 })
					.limit(limit)
					.toArray();

				const exportData = sessions.map(toSessionExport);

				const last = sessions.at(-1);
				const nextCursor =
					sessions.length === limit && last?.createdAt && last._id
						? encodeCursor(last.createdAt, last._id)
						: null;

				return { sessions: exportData, nextCursor };
			},
			{
				params: t.Object({ configId: t.String() }),
				query: paginationQuerySchema,
			},
		)
		.get(
			"/:configId/events",
			async ({ params: { configId }, query, set, user }) => {
				if (!user) {
					set.status = 401;
					return { error: "unauthorized", message: "Not authenticated" };
				}

				const configsCollection = await getConfigsCollection();
				const config = await configsCollection.findOne({ configId });
				if (!config) {
					set.status = 404;
					return { error: "not_found", message: "Config not found" };
				}
				if (config.owner !== user.id) {
					set.status = 403;
					return {
						error: "forbidden",
						message: "Not authorized to export this config's data",
					};
				}

				const pag = parsePagination(query);
				if (pag instanceof CursorError) {
					set.status = 400;
					return { error: "bad_request", message: pag.message };
				}
				const { cursor, limit } = pag;

				const eventsCollection = await getEventsCollection();
				const filter = cursor
					? { configId, ...cursorFilter("createdAt", cursor) }
					: { configId };
				const events = await eventsCollection
					.find(filter)
					.sort({ createdAt: 1, _id: 1 })
					.limit(limit)
					.toArray();

				const exportData = events.map((event) => ({
					sessionId: event.sessionId,
					type: event.type,
					pageId: event.pageId,
					componentType: event.componentType,
					componentId: event.componentId,
					data: event.data ?? {},
					timestamp: event.timestamp,
					createdAt: event.createdAt?.toISOString() ?? null,
				}));

				const last = events.at(-1);
				const nextCursor =
					events.length === limit && last?.createdAt && last._id
						? encodeCursor(last.createdAt, last._id)
						: null;

				return { events: exportData, nextCursor };
			},
			{
				params: t.Object({ configId: t.String() }),
				query: paginationQuerySchema,
			},
		)
		.get(
			"/:configId/chat-messages",
			async ({ params: { configId }, query, set, user }) => {
				if (!user) {
					set.status = 401;
					return { error: "unauthorized", message: "Not authenticated" };
				}

				const configsCollection = await getConfigsCollection();
				const config = await configsCollection.findOne({ configId });
				if (!config) {
					set.status = 404;
					return { error: "not_found", message: "Config not found" };
				}
				if (config.owner !== user.id) {
					set.status = 403;
					return {
						error: "forbidden",
						message: "Not authorized to export this config's data",
					};
				}

				const pag = parsePagination(query);
				if (pag instanceof CursorError) {
					set.status = 400;
					return { error: "bad_request", message: pag.message };
				}
				const { cursor, limit } = pag;

				const chatCollection = await getChatMessagesCollection();
				const filter = cursor
					? { configId, ...cursorFilter("createdAt", cursor) }
					: { configId };
				const messages = await chatCollection
					.find(filter)
					.sort({ createdAt: 1, _id: 1 })
					.limit(limit)
					.toArray();

				const exportData = messages.map((msg) => ({
					messageId: msg._id?.toString() ?? null,
					groupId: msg.groupId,
					senderId: msg.senderId,
					senderType: msg.senderType,
					content: msg.content,
					createdAt: msg.createdAt?.toISOString() ?? null,
				}));

				const last = messages.at(-1);
				const nextCursor =
					messages.length === limit && last?.createdAt && last._id
						? encodeCursor(last.createdAt, last._id)
						: null;

				return { messages: exportData, nextCursor };
			},
			{
				params: t.Object({ configId: t.String() }),
				query: paginationQuerySchema,
			},
		)
		.get(
			"/:configId/groups",
			async ({ params: { configId }, query, set, user }) => {
				if (!user) {
					set.status = 401;
					return { error: "unauthorized", message: "Not authenticated" };
				}

				const configsCollection = await getConfigsCollection();
				const config = await configsCollection.findOne({ configId });
				if (!config) {
					set.status = 404;
					return { error: "not_found", message: "Config not found" };
				}
				if (config.owner !== user.id) {
					set.status = 403;
					return {
						error: "forbidden",
						message: "Not authorized to export this config's data",
					};
				}

				const pag = parsePagination(query);
				if (pag instanceof CursorError) {
					set.status = 400;
					return { error: "bad_request", message: pag.message };
				}
				const { cursor, limit } = pag;

				const groupsCollection = await getGroupsCollection();
				const filter = cursor
					? { configId, ...cursorFilter("matchedAt", cursor) }
					: { configId };
				const groups = await groupsCollection
					.find(filter)
					.sort({ matchedAt: 1, _id: 1 })
					.limit(limit)
					.toArray();

				// Explode memberSessionIds → one row per (group, session)
				const exportData = groups.flatMap((group) =>
					group.memberSessionIds.map((sessionId) => ({
						groupId: group.groupId,
						sessionId,
						poolId: group.poolId,
						treatment: group.treatment,
						matchedAt: group.matchedAt?.toISOString() ?? null,
						status: group.status,
					})),
				);

				const last = groups.at(-1);
				const nextCursor =
					groups.length === limit && last?.matchedAt && last._id
						? encodeCursor(last.matchedAt, last._id)
						: null;

				return { groups: exportData, nextCursor };
			},
			{
				params: t.Object({ configId: t.String() }),
				query: paginationQuerySchema,
			},
		)
		.get(
			"/:configId/survey-responses",
			async ({ params: { configId }, query, set, user }) => {
				if (!user) {
					set.status = 401;
					return { error: "unauthorized", message: "Not authenticated" };
				}

				const configsCollection = await getConfigsCollection();
				const config = await configsCollection.findOne({ configId });
				if (!config) {
					set.status = 404;
					return { error: "not_found", message: "Config not found" };
				}
				if (config.owner !== user.id) {
					set.status = 403;
					return {
						error: "forbidden",
						message: "Not authorized to export this config's data",
					};
				}

				const pag = parsePagination(query);
				if (pag instanceof CursorError) {
					set.status = 400;
					return { error: "bad_request", message: pag.message };
				}
				const { cursor, limit } = pag;

				const baseOr = [
					{ componentType: "survey" },
					{ componentType: "paged_survey", "data.status": "completed" },
				];
				const filter = cursor
					? {
							configId,
							$and: [{ $or: baseOr }, cursorFilter("createdAt", cursor)],
						}
					: { configId, $or: baseOr };

				const eventsCollection = await getEventsCollection();
				const events = await eventsCollection
					.find(filter)
					.sort({ createdAt: 1, _id: 1 })
					.limit(limit)
					.toArray();

				const exportData = events.map((event) => ({
					sessionId: event.sessionId,
					pageId: event.pageId,
					componentId: event.componentId,
					timestamp: event.timestamp,
					data: event.data ?? {},
				}));

				const last = events.at(-1);
				const nextCursor =
					events.length === limit && last?.createdAt && last._id
						? encodeCursor(last.createdAt, last._id)
						: null;

				return { surveyResponses: exportData, nextCursor };
			},
			{
				params: t.Object({ configId: t.String() }),
				query: paginationQuerySchema,
			},
		)
		.get(
			"/:configId/workspace-documents",
			async ({ params: { configId }, query, set, user }) => {
				if (!user) {
					set.status = 401;
					return { error: "unauthorized", message: "Not authenticated" };
				}

				const configsCollection = await getConfigsCollection();
				const config = await configsCollection.findOne({ configId });
				if (!config) {
					set.status = 404;
					return { error: "not_found", message: "Config not found" };
				}
				if (config.owner !== user.id) {
					set.status = 403;
					return {
						error: "forbidden",
						message: "Not authorized to export this config's data",
					};
				}

				const pag = parsePagination(query);
				if (pag instanceof CursorError) {
					set.status = 400;
					return { error: "bad_request", message: pag.message };
				}
				const { cursor, limit } = pag;

				const wsCollection = await getWorkspaceDocumentsCollection();
				const filter = cursor
					? { configId, ...cursorFilter("updatedAt", cursor) }
					: { configId };
				const documents = await wsCollection
					.find(filter)
					.sort({ updatedAt: 1, _id: 1 })
					.limit(limit)
					.toArray();

				// The update log is the record; rebuild each doc from it. Docs saved
				// before the log existed keep their plain copy and no authorship.
				const updatesCollection = await getWorkspaceUpdatesCollection();
				// A page can hold thousands of docs: rebuild a few at a time.
				const exportData = await mapWithConcurrency(
					documents,
					WORKSPACE_REBUILD_CONCURRENCY,
					async (doc) => {
						const updates = await updatesCollection
							.find({ groupId: doc.groupId })
							.sort({ createdAt: 1, _id: 1 })
							.toArray();
						const rebuilt =
							updates.length > 0
								? rebuildWorkspace(
										updates.map((u) => ({
											origin: u.origin,
											update: u.update.buffer,
										})),
									)
								: null;
						const freeform = doc.mode === "freeform";
						return {
							groupId: doc.groupId,
							mode: doc.mode,
							content: freeform
								? (rebuilt?.content ?? doc.content ?? null)
								: null,
							fields: freeform ? null : (rebuilt?.fields ?? doc.fields ?? null),
							authorship: freeform ? (rebuilt?.authorship ?? null) : null,
							fieldAuthors: freeform ? null : (rebuilt?.fieldAuthors ?? null),
							updateCount: updates.length,
							updatedBy: doc.updatedBy,
							createdAt: doc.createdAt?.toISOString() ?? null,
							updatedAt: doc.updatedAt?.toISOString() ?? null,
						};
					},
				);

				const last = documents.at(-1);
				const nextCursor =
					documents.length === limit && last?.updatedAt && last._id
						? encodeCursor(last.updatedAt, last._id)
						: null;

				return { workspaceDocuments: exportData, nextCursor };
			},
			{
				params: t.Object({ configId: t.String() }),
				query: paginationQuerySchema,
			},
		)
		.get(
			"/:configId/workspace-updates",
			async ({ params: { configId }, query, set, user }) => {
				if (!user) {
					set.status = 401;
					return { error: "unauthorized", message: "Not authenticated" };
				}

				const configsCollection = await getConfigsCollection();
				const config = await configsCollection.findOne({ configId });
				if (!config) {
					set.status = 404;
					return { error: "not_found", message: "Config not found" };
				}
				if (config.owner !== user.id) {
					set.status = 403;
					return {
						error: "forbidden",
						message: "Not authorized to export this config's data",
					};
				}

				const pag = parsePagination(query);
				if (pag instanceof CursorError) {
					set.status = 400;
					return { error: "bad_request", message: pag.message };
				}
				const { cursor, limit } = pag;

				const updatesCollection = await getWorkspaceUpdatesCollection();
				const filter = cursor
					? { configId, ...cursorFilter("createdAt", cursor) }
					: { configId };
				const updates = await updatesCollection
					.find(filter)
					.sort({ createdAt: 1, _id: 1 })
					.limit(limit)
					.toArray();

				const exportData = updates.map((u) => ({
					groupId: u.groupId,
					origin: u.origin,
					createdAt: u.createdAt.toISOString(),
					update: Buffer.from(u.update.buffer).toString("base64"),
				}));

				const last = updates.at(-1);
				const nextCursor =
					updates.length === limit && last?.createdAt && last._id
						? encodeCursor(last.createdAt, last._id)
						: null;

				return { workspaceUpdates: exportData, nextCursor };
			},
			{
				params: t.Object({ configId: t.String() }),
				query: paginationQuerySchema,
			},
		);
}

export const dataRoutes = createDataRoutes();
