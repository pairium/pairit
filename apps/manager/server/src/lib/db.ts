/**
 * MongoDB connection for manager server
 * Uses shared @pairit/db module for singleton connection
 */

import { connectDB } from "@pairit/db";
import type { Collection } from "mongodb";
import type {
	ChatMessageDocument,
	ConfigDocument,
	ConfigRevisionDocument,
	EventDocument,
	GroupDocument,
	SessionDocument,
	TimerDocument,
	WorkspaceDocumentDocument,
	WorkspaceUpdateDocument,
} from "../types";

export { connectDB } from "@pairit/db";

export async function getConfigsCollection(): Promise<
	Collection<ConfigDocument>
> {
	const database = await connectDB();
	return database.collection<ConfigDocument>("configs");
}

export async function getConfigRevisionsCollection(): Promise<
	Collection<ConfigRevisionDocument>
> {
	const database = await connectDB();
	return database.collection<ConfigRevisionDocument>("config_revisions");
}

/**
 * Indexes for config names and revisions. The lab server owns the unique
 * configs.configId index.
 */
export async function ensureConfigIndexes(): Promise<void> {
	const database = await connectDB();
	await database
		.collection("configs")
		.createIndex(
			{ owner: 1, name: 1 },
			{ unique: true, partialFilterExpression: { name: { $type: "string" } } },
		);
	await database
		.collection("config_revisions")
		.createIndex({ configId: 1, revision: 1 }, { unique: true });
}

export async function getSessionsCollection(): Promise<
	Collection<SessionDocument>
> {
	const database = await connectDB();
	return database.collection<SessionDocument>("sessions");
}

export async function getEventsCollection(): Promise<
	Collection<EventDocument>
> {
	const database = await connectDB();
	return database.collection<EventDocument>("events");
}

export async function getChatMessagesCollection(): Promise<
	Collection<ChatMessageDocument>
> {
	const database = await connectDB();
	return database.collection<ChatMessageDocument>("chat_messages");
}

export async function getGroupsCollection(): Promise<
	Collection<GroupDocument>
> {
	const database = await connectDB();
	return database.collection<GroupDocument>("groups");
}

export async function getWorkspaceDocumentsCollection(): Promise<
	Collection<WorkspaceDocumentDocument>
> {
	const database = await connectDB();
	return database.collection<WorkspaceDocumentDocument>("workspace_documents");
}

export async function getWorkspaceUpdatesCollection(): Promise<
	Collection<WorkspaceUpdateDocument>
> {
	const database = await connectDB();
	return database.collection<WorkspaceUpdateDocument>("workspace_updates");
}

export async function getTimersCollection(): Promise<
	Collection<TimerDocument>
> {
	const database = await connectDB();
	return database.collection<TimerDocument>("timers");
}
