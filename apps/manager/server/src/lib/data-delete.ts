/**
 * Summary and permanent deletion of all participant data for a config.
 * Leaves the config and its revision history intact.
 */
import { ACTIVE_WINDOW_MS, STALE_SESSION_MS } from "./activity";
import {
	getChatMessagesCollection,
	getEventsCollection,
	getGroupsCollection,
	getSessionsCollection,
	getTimersCollection,
	getWorkspaceDocumentsCollection,
	getWorkspaceUpdatesCollection,
} from "./db";

export type DataDeleteCounts = {
	sessions: number;
	events: number;
	chatMessages: number;
	groups: number;
	workspaceDocuments: number;
	workspaceUpdates: number;
	timers: number;
};

export type StudyDataSummary = {
	counts: DataDeleteCounts;
	lastActivityAt: string | null;
	activeSessionCount: number;
};

type DeletableCollection = {
	deleteMany(filter: { configId: string }): Promise<{ deletedCount: number }>;
};

type CountableCollection = {
	countDocuments(filter: Record<string, unknown>): Promise<number>;
};

type SummarySessionsCollection = CountableCollection & {
	findOne(
		filter: { configId: string },
		options: {
			sort: { updatedAt: -1 };
			projection: { updatedAt: 1; createdAt: 1 };
		},
	): Promise<{ updatedAt?: Date; createdAt?: Date } | null>;
};

export type DataDeleteCollections = {
	sessions: () => Promise<DeletableCollection>;
	events: () => Promise<DeletableCollection>;
	chatMessages: () => Promise<DeletableCollection>;
	groups: () => Promise<DeletableCollection>;
	workspaceDocuments: () => Promise<DeletableCollection>;
	workspaceUpdates: () => Promise<DeletableCollection>;
	timers: () => Promise<DeletableCollection>;
};

export type DataSummaryCollections = {
	sessions: () => Promise<SummarySessionsCollection>;
	events: () => Promise<CountableCollection>;
	chatMessages: () => Promise<CountableCollection>;
	groups: () => Promise<CountableCollection>;
	workspaceDocuments: () => Promise<CountableCollection>;
	workspaceUpdates: () => Promise<CountableCollection>;
	timers: () => Promise<CountableCollection>;
};

const defaultCollections: DataDeleteCollections = {
	sessions: getSessionsCollection,
	events: getEventsCollection,
	chatMessages: getChatMessagesCollection,
	groups: getGroupsCollection,
	workspaceDocuments: getWorkspaceDocumentsCollection,
	workspaceUpdates: getWorkspaceUpdatesCollection,
	timers: getTimersCollection,
};

const defaultSummaryCollections: DataSummaryCollections = {
	sessions: getSessionsCollection,
	events: getEventsCollection,
	chatMessages: getChatMessagesCollection,
	groups: getGroupsCollection,
	workspaceDocuments: getWorkspaceDocumentsCollection,
	workspaceUpdates: getWorkspaceUpdatesCollection,
	timers: getTimersCollection,
};

/**
 * Counts participant-generated documents scoped to `configId` across all
 * study data collections and reports recent session activity.
 */
export async function summarizeStudyData(
	configId: string,
	collections: DataSummaryCollections = defaultSummaryCollections,
	now: () => Date = () => new Date(),
): Promise<StudyDataSummary> {
	const [
		sessionsCol,
		eventsCol,
		chatMessagesCol,
		groupsCol,
		workspaceDocumentsCol,
		workspaceUpdatesCol,
		timersCol,
	] = await Promise.all([
		collections.sessions(),
		collections.events(),
		collections.chatMessages(),
		collections.groups(),
		collections.workspaceDocuments(),
		collections.workspaceUpdates(),
		collections.timers(),
	]);

	const filter = { configId };
	const nowMs = now().getTime();
	const [
		sessions,
		events,
		chatMessages,
		groups,
		workspaceDocuments,
		workspaceUpdates,
		timers,
		latestSession,
		activeSessionCount,
	] = await Promise.all([
		sessionsCol.countDocuments(filter),
		eventsCol.countDocuments(filter),
		chatMessagesCol.countDocuments(filter),
		groupsCol.countDocuments(filter),
		workspaceDocumentsCol.countDocuments(filter),
		workspaceUpdatesCol.countDocuments(filter),
		timersCol.countDocuments(filter),
		sessionsCol.findOne(filter, {
			sort: { updatedAt: -1 },
			projection: { updatedAt: 1, createdAt: 1 },
		}),
		sessionsCol.countDocuments({
			configId,
			endedAt: null,
			updatedAt: { $gte: new Date(nowMs - ACTIVE_WINDOW_MS) },
			createdAt: { $gte: new Date(nowMs - STALE_SESSION_MS) },
		}),
	]);

	const latestTimestamp =
		latestSession?.updatedAt instanceof Date
			? latestSession.updatedAt
			: latestSession?.createdAt instanceof Date
				? latestSession.createdAt
				: null;

	return {
		counts: {
			sessions,
			events,
			chatMessages,
			groups,
			workspaceDocuments,
			workspaceUpdates,
			timers,
		},
		lastActivityAt: latestTimestamp ? latestTimestamp.toISOString() : null,
		activeSessionCount,
	};
}

/**
 * Deletes every participant-generated document scoped to `configId` across all
 * study data collections and returns per-collection deletion counts.
 */
export async function deleteStudyData(
	configId: string,
	collections: DataDeleteCollections = defaultCollections,
): Promise<DataDeleteCounts> {
	const [
		sessionsCol,
		eventsCol,
		chatMessagesCol,
		groupsCol,
		workspaceDocumentsCol,
		workspaceUpdatesCol,
		timersCol,
	] = await Promise.all([
		collections.sessions(),
		collections.events(),
		collections.chatMessages(),
		collections.groups(),
		collections.workspaceDocuments(),
		collections.workspaceUpdates(),
		collections.timers(),
	]);

	const filter = { configId };
	const [
		sessions,
		events,
		chatMessages,
		groups,
		workspaceDocuments,
		workspaceUpdates,
		timers,
	] = await Promise.all([
		sessionsCol.deleteMany(filter),
		eventsCol.deleteMany(filter),
		chatMessagesCol.deleteMany(filter),
		groupsCol.deleteMany(filter),
		workspaceDocumentsCol.deleteMany(filter),
		workspaceUpdatesCol.deleteMany(filter),
		timersCol.deleteMany(filter),
	]);

	return {
		sessions: sessions.deletedCount,
		events: events.deletedCount,
		chatMessages: chatMessages.deletedCount,
		groups: groups.deletedCount,
		workspaceDocuments: workspaceDocuments.deletedCount,
		workspaceUpdates: workspaceUpdates.deletedCount,
		timers: timers.deletedCount,
	};
}
