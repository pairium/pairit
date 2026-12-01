/**
 * LLM streaming on the Vercel AI SDK
 * One interface for OpenAI and Anthropic. The SDK runs the tool loop: each
 * tool's execute result goes back to the model, for up to MAX_STEPS steps.
 */

import { lookup as dnsLookup } from "node:dns/promises";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import {
	isLocalhostHostname,
	isPublicIp,
	validateLlmBaseUrl,
} from "@pairit/db/llm-endpoints";
import { type LanguageModel, stepCountIs, streamText, type ToolSet } from "ai";
import type { ResolvedLlmCredentials } from "./llm-credentials";

export type Trigger = "every_message" | "on_join" | { every: number };

export type ReplyCondition =
	| "always"
	| string
	| { type: "llm"; prompt: string };

export type AgentConfig = {
	id: string;
	model: string;
	/** Optional provider override for non-standard/gateway model IDs. */
	provider?: Provider;
	system: string;
	/** Lucide icon name or image path/URL */
	avatar?: string;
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

export type ChatMessage = {
	role: "user" | "assistant";
	content: string;
};

export type StreamDelta =
	| { type: "text_delta"; text: string }
	| { type: "done"; fullText: string };

export type Provider = "openai" | "anthropic";

export type StreamAgentOptions = {
	credentials?: ResolvedLlmCredentials;
	signal?: AbortSignal;
	tools?: ToolSet;
	/** Defaults to MAX_OUTPUT_TOKENS */
	maxOutputTokens?: number;
	/** Optional fetch override (used by tests). */
	fetch?: typeof fetch;
};

// Model calls per agent turn, counting each round of tool calls
const MAX_STEPS = 8;
const MAX_OUTPUT_TOKENS = 16_000;

export function inferProvider(model: string): Provider {
	if (model.startsWith("claude")) return "anthropic";
	return "openai";
}

export function resolveProvider(
	agent: Pick<AgentConfig, "model" | "provider">,
): Provider {
	if (agent.provider === "openai" || agent.provider === "anthropic") {
		return agent.provider;
	}
	return inferProvider(agent.model);
}

type DnsLookupAll = (
	hostname: string,
	options: { all: true },
) => Promise<Array<{ address: string; family: number }>>;

export type SafeLlmFetchOptions = {
	allowLocalHttp?: boolean;
	lookup?: DnsLookupAll;
	baseFetch?: typeof fetch;
};

/**
 * SSRF-guarded fetch wrapper for custom per-config LLM endpoints:
 * - re-validates the request scheme, credentials, and host allow/block rules
 * - resolves DNS pre-flight and requires every returned IP to be globally routable
 * - disables HTTP redirects (`redirect: "error"`)
 *
 * Note: Bun's `fetch` re-resolves DNS internally, so this provides pre-flight
 * static DNS + redirect defense-in-depth rather than socket-level IP pinning.
 */
export function createSafeLlmFetch(
	options: SafeLlmFetchOptions = {},
): typeof fetch {
	const allowLocalHttp =
		options.allowLocalHttp ?? process.env.NODE_ENV === "development";
	const lookup: DnsLookupAll =
		options.lookup ?? ((host, opts) => dnsLookup(host, opts));
	const baseFetch = options.baseFetch ?? globalThis.fetch;

	return (async (input: RequestInfo | URL, init?: RequestInit) => {
		const rawUrl =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: input.url;

		let parsed: URL;
		try {
			parsed = new URL(rawUrl);
		} catch {
			throw new Error(`Refused LLM request to invalid URL: "${rawUrl}".`);
		}

		if (parsed.username || parsed.password) {
			throw new Error(
				"Refused LLM request: URL must not include embedded credentials.",
			);
		}
		// Validate scheme and host allow/block rules.
		validateLlmBaseUrl(`${parsed.origin}${parsed.pathname}`, {
			allowLocalHttp,
		});

		const host = parsed.hostname.replace(/^\[|\]$/g, "");
		if (!(allowLocalHttp && isLocalhostHostname(host))) {
			const records = await lookup(host, { all: true });
			if (records.length === 0) {
				throw new Error(
					`Refused LLM request: DNS returned no records for "${host}".`,
				);
			}
			for (const record of records) {
				if (!isPublicIp(record.address)) {
					throw new Error(
						`Refused LLM request: "${host}" resolved to non-public IP ${record.address}.`,
					);
				}
			}
		}

		return baseFetch(input, { ...init, redirect: "error" });
	}) as typeof fetch;
}

function getApiKey(
	provider: Provider,
	model: string,
	credentials?: ResolvedLlmCredentials,
): string {
	const apiKey =
		provider === "anthropic"
			? credentials?.anthropicApiKey
			: credentials?.openaiApiKey;

	if (!apiKey) {
		throw new Error(
			`Missing ${provider} API key for experiment. Upload one with the config before using model ${model}`,
		);
	}

	return apiKey;
}

export function getModel(
	agent: Pick<AgentConfig, "model" | "provider">,
	credentials?: ResolvedLlmCredentials,
	options: { fetch?: typeof fetch; allowLocalHttp?: boolean } = {},
): Exclude<LanguageModel, string> {
	const provider = resolveProvider(agent);
	const apiKey = getApiKey(provider, agent.model, credentials);
	const allowLocalHttp =
		options.allowLocalHttp ?? process.env.NODE_ENV === "development";

	if (provider === "anthropic") {
		const endpoint = credentials?.anthropicEndpoint;
		const baseURL = endpoint?.baseUrl
			? validateLlmBaseUrl(endpoint.baseUrl, { allowLocalHttp })
			: undefined;
		const authMode = endpoint?.authMode ?? "x-api-key";
		const fetchFn =
			options.fetch ??
			(baseURL ? createSafeLlmFetch({ allowLocalHttp }) : undefined);

		return createAnthropic({
			...(baseURL && { baseURL }),
			...(authMode === "bearer" ? { authToken: apiKey } : { apiKey }),
			...(fetchFn && { fetch: fetchFn }),
		})(agent.model);
	}

	const endpoint = credentials?.openaiEndpoint;
	const baseURL = endpoint?.baseUrl
		? validateLlmBaseUrl(endpoint.baseUrl, { allowLocalHttp })
		: undefined;
	// Most OpenAI-compatible gateways implement Chat Completions (/v1/chat/completions),
	// whereas OpenAI's default endpoint uses the Responses API (/v1/responses).
	const apiMode = endpoint?.apiMode ?? (baseURL ? "chat" : "responses");
	const fetchFn =
		options.fetch ??
		(baseURL ? createSafeLlmFetch({ allowLocalHttp }) : undefined);

	const openai = createOpenAI({
		apiKey,
		...(baseURL && { baseURL }),
		...(fetchFn && { fetch: fetchFn }),
	});
	return apiMode === "chat"
		? openai.chat(agent.model)
		: openai.responses(agent.model);
}

// The SDK rejects an empty prompt. An on_join agent speaks before anyone
// has written, so it gets this instead.
const OPENING_MESSAGE: ChatMessage = {
	role: "user",
	content: "(The participant has joined the chat. Start the conversation.)",
};

export function promptMessages(history: ChatMessage[]): ChatMessage[] {
	return history.length > 0 ? history : [OPENING_MESSAGE];
}

export async function* streamAgentResponse(
	agent: AgentConfig,
	history: ChatMessage[],
	options: StreamAgentOptions = {},
): AsyncGenerator<StreamDelta> {
	const result = streamText({
		model: getModel(agent, options.credentials, { fetch: options.fetch }),
		system: agent.system,
		messages: promptMessages(history),
		tools: options.tools,
		stopWhen: stepCountIs(MAX_STEPS),
		maxOutputTokens: options.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
		abortSignal: options.signal,
		...(agent.reasoningEffort && {
			providerOptions: { openai: { reasoningEffort: agent.reasoningEffort } },
		}),
	});

	let fullText = "";
	// Text from separate steps (before and after tool calls) becomes paragraphs.
	let newStep = false;
	for await (const part of result.fullStream) {
		if (part.type === "start-step") {
			newStep = fullText.length > 0;
		} else if (part.type === "text-delta" && part.text) {
			const text = newStep ? `\n\n${part.text}` : part.text;
			newStep = false;
			fullText += text;
			yield { type: "text_delta", text };
		} else if (part.type === "error") {
			throw part.error;
		}
	}

	yield { type: "done", fullText };
}
