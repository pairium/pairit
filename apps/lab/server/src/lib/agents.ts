/**
 * Agent configuration resolution
 * Reads agents from the config a session started on, or from local files
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { toAvatarString } from "./chat-avatar";
import { getSessionsCollection } from "./db";
import type { AgentConfig, ReplyCondition, Trigger } from "./llm";

type RawAgent = {
	id?: string;
	model?: string;
	provider?: unknown;
	system?: string;
	avatar?: unknown;
	sendFirstMessage?: boolean;
	trigger?: Trigger | Trigger[];
	replyCondition?: ReplyCondition | ReplyCondition[];
	guardrails?: boolean;
	reasoningEffort?: "none" | "minimal" | "low" | "medium" | "high" | "xhigh";
	tools?: Array<{
		name: string;
		description: string;
		parameters?: Record<string, unknown>;
	}>;
	prompts?: Array<{ when?: string; system: string }>;
};

function isValidAgent(raw: unknown): raw is RawAgent {
	if (!raw || typeof raw !== "object") return false;
	const obj = raw as Record<string, unknown>;
	return (
		typeof obj.id === "string" &&
		typeof obj.model === "string" &&
		typeof obj.system === "string"
	);
}

function toAgentConfig(raw: RawAgent): AgentConfig {
	const provider =
		raw.provider === "openai" || raw.provider === "anthropic"
			? raw.provider
			: undefined;
	return {
		id: raw.id ?? "",
		model: raw.model ?? "",
		provider,
		system: raw.system ?? "",
		avatar: toAvatarString(raw.avatar),
		sendFirstMessage: raw.sendFirstMessage,
		trigger: raw.trigger,
		replyCondition: raw.replyCondition,
		guardrails: raw.guardrails,
		reasoningEffort: raw.reasoningEffort,
		tools: raw.tools,
		prompts: raw.prompts,
	};
}

/**
 * Agents defined in a compiled config. Pure: callers pass the config the
 * session started on so agents and pages come from the same revision.
 */
export function getAgentsFromConfig(config: unknown): AgentConfig[] {
	if (!config || typeof config !== "object") return [];
	const agents = (config as { agents?: unknown }).agents;
	if (!Array.isArray(agents)) return [];
	return agents.filter(isValidAgent).map(toAgentConfig);
}

type PageShape = {
	id: string;
	components?: Array<{ type: string; props?: Record<string, unknown> }>;
};

/** A page of a compiled config, from `pages` or legacy `nodes`. */
export function findPageInConfig(
	config: unknown,
	pageId: string,
): PageShape | undefined {
	if (!config || typeof config !== "object") return undefined;
	const { pages, nodes } = config as {
		pages?: Record<string, PageShape>;
		nodes?: PageShape[];
	};
	return (
		pages?.[pageId] ??
		(Array.isArray(nodes) ? nodes.find((n) => n.id === pageId) : undefined)
	);
}

type PageAgentContext = {
	groupId: string;
	sessionId: string;
	sessionState?: Record<string, unknown>;
};

function chatComponentGroupId(
	props: Record<string, unknown> | undefined,
	pageId: string,
	context: PageAgentContext,
): string {
	const explicitGroupId =
		typeof props?.groupId === "string" && props.groupId
			? props.groupId
			: undefined;
	if (props?.scope === "participant") {
		return `${context.sessionId}:${explicitGroupId ?? pageId}`;
	}
	const chatGroupId = context.sessionState?.chat_group_id;
	if (typeof chatGroupId === "string" && chatGroupId) {
		return chatGroupId;
	}
	return `${context.sessionId}:${explicitGroupId ?? pageId}`;
}

function workspaceComponentGroupId(
	props: Record<string, unknown> | undefined,
	pageId: string,
	context: PageAgentContext,
): string {
	const chatGroupId = context.sessionState?.chat_group_id;
	if (
		props?.scope === "group" &&
		typeof chatGroupId === "string" &&
		chatGroupId
	) {
		return chatGroupId;
	}
	return `${context.sessionId}:${pageId}`;
}

/**
 * Agent ids referenced by chat and live-workspace components on a page, each
 * once: an agent listed on both the chat and the workspace replies once.
 *
 * When a page has multiple chat components (e.g. a shared group chat alongside
 * a `scope: "participant"` private AI chat) and `context` is provided, only
 * components whose resolved group matches `context.groupId` are included.
 */
export function getPageAgentIdsFromConfig(
	config: unknown,
	pageId: string,
	context?: PageAgentContext,
): string[] {
	const page = findPageInConfig(config, pageId);
	if (!page) return [];

	const components = page.components ?? [];
	const chatCount = components.filter((c) => c.type === "chat").length;
	const filterByGroup = Boolean(context && chatCount > 1);

	const agentIds = new Set<string>();
	for (const c of components) {
		if (
			(c.type !== "chat" && c.type !== "live-workspace") ||
			!Array.isArray(c.props?.agents)
		) {
			continue;
		}
		if (filterByGroup && context) {
			const resolved =
				c.type === "chat"
					? chatComponentGroupId(c.props, pageId, context)
					: workspaceComponentGroupId(c.props, pageId, context);
			if (resolved !== context.groupId) continue;
		}
		for (const id of c.props.agents) agentIds.add(id);
	}
	return [...agentIds];
}

async function readLocalConfig(configId: string): Promise<unknown> {
	try {
		// Configs are in the lab app's public folder, not the server's cwd
		const configPath = path.join(
			process.cwd(),
			"..",
			"app",
			"public",
			"configs",
			`${configId}.json`,
		);
		return JSON.parse(await readFile(configPath, "utf8"));
	} catch {
		return null;
	}
}

/**
 * Session context for running agents. `config` is the config the session
 * started on (stored on the session document), not the live `configs` doc, so
 * a mid-session re-upload cannot change which agents run. Configs that were
 * never in Mongo fall back to the lab app's local config file.
 */
export async function getSessionConfig(sessionId: string): Promise<{
	configId: string;
	currentPageId: string;
	sessionState: Record<string, unknown> | undefined;
	config: unknown;
} | null> {
	const collection = await getSessionsCollection();
	const session = await collection.findOne(
		{ id: sessionId },
		{
			projection: {
				configId: 1,
				currentPageId: 1,
				session_state: 1,
				config: 1,
			},
		},
	);

	if (!session) return null;

	const stored: unknown = session.config;
	const config =
		stored && typeof stored === "object"
			? stored
			: await readLocalConfig(session.configId);

	return {
		configId: session.configId,
		currentPageId: session.currentPageId,
		sessionState: session.session_state as Record<string, unknown> | undefined,
		config,
	};
}
