import type { LlmProvider } from "@pairit/db/llm-credentials";
import {
	type ValidateLlmBaseUrlOptions,
	validateLlmBaseUrl,
} from "@pairit/db/llm-endpoints";
import type {
	AnthropicAuthMode,
	AnthropicEndpointConfig,
	ConfigLlmEndpoints,
	OpenAiApiMode,
	OpenAiEndpointConfig,
} from "@pairit/db/types";
import { LLM_PROVIDERS } from "./llm-credentials";

export type LlmEndpointInput = {
	openai?: {
		baseUrl?: string;
		apiMode?: OpenAiApiMode;
	};
	anthropic?: {
		baseUrl?: string;
		authMode?: AnthropicAuthMode;
	};
};

export type LlmEndpointChanges = {
	openai?: OpenAiEndpointConfig;
	anthropic?: AnthropicEndpointConfig;
	clear: LlmProvider[];
};

function hasProviderUpdates(
	input: LlmEndpointInput | null | undefined,
	provider: LlmProvider,
): boolean {
	if (provider === "openai") {
		return (
			input?.openai?.baseUrl !== undefined ||
			input?.openai?.apiMode !== undefined
		);
	}
	return (
		input?.anthropic?.baseUrl !== undefined ||
		input?.anthropic?.authMode !== undefined
	);
}

/** A provider the upload both sets and clears, if any. */
export function llmEndpointConflict(
	input: LlmEndpointInput | null | undefined,
	clear: readonly LlmProvider[] | null | undefined,
): LlmProvider | null {
	return (
		LLM_PROVIDERS.find(
			(p) => hasProviderUpdates(input, p) && clear?.includes(p),
		) ?? null
	);
}

/**
 * Validate and plan per-provider endpoint updates. Throws on an invalid or
 * unsafe base URL so the route can return a 400 error.
 */
export function planLlmEndpointChanges(
	input: LlmEndpointInput | null | undefined,
	clear: readonly LlmProvider[] | null | undefined,
	options: ValidateLlmBaseUrlOptions = {},
): LlmEndpointChanges {
	const changes: LlmEndpointChanges = { clear: [] };

	if (hasProviderUpdates(input, "openai")) {
		const next: OpenAiEndpointConfig = {};
		if (input?.openai?.baseUrl !== undefined) {
			next.baseUrl = validateLlmBaseUrl(input.openai.baseUrl, options);
		}
		if (input?.openai?.apiMode !== undefined) {
			next.apiMode = input.openai.apiMode;
		}
		changes.openai = next;
	} else if (clear?.includes("openai")) {
		changes.clear.push("openai");
	}

	if (hasProviderUpdates(input, "anthropic")) {
		const next: AnthropicEndpointConfig = {};
		if (input?.anthropic?.baseUrl !== undefined) {
			next.baseUrl = validateLlmBaseUrl(input.anthropic.baseUrl, options);
		}
		if (input?.anthropic?.authMode !== undefined) {
			next.authMode = input.anthropic.authMode;
		}
		changes.anthropic = next;
	} else if (clear?.includes("anthropic")) {
		changes.clear.push("anthropic");
	}

	return changes;
}

/**
 * Mongo `$set` / `$unset` fields for updating an existing config doc.
 * Uses dotted field paths on `$set` so updating e.g. `authMode` preserves an
 * already-stored `baseUrl` (and vice versa).
 */
export function llmEndpointUpdateFields(changes: LlmEndpointChanges): {
	$set: Record<string, string>;
	$unset: Record<string, "">;
} {
	const $set: Record<string, string> = {};
	if (changes.openai?.baseUrl !== undefined) {
		$set["llmEndpoints.openai.baseUrl"] = changes.openai.baseUrl;
	}
	if (changes.openai?.apiMode !== undefined) {
		$set["llmEndpoints.openai.apiMode"] = changes.openai.apiMode;
	}
	if (changes.anthropic?.baseUrl !== undefined) {
		$set["llmEndpoints.anthropic.baseUrl"] = changes.anthropic.baseUrl;
	}
	if (changes.anthropic?.authMode !== undefined) {
		$set["llmEndpoints.anthropic.authMode"] = changes.anthropic.authMode;
	}

	const $unset: Record<string, ""> = {};
	for (const provider of changes.clear) {
		$unset[`llmEndpoints.${provider}`] = "";
	}
	return { $set, $unset };
}

/** Endpoints for a brand-new config doc, or undefined when none are set. */
export function newConfigLlmEndpoints(
	changes: LlmEndpointChanges,
): ConfigLlmEndpoints | undefined {
	const endpoints: ConfigLlmEndpoints = {};
	if (changes.openai) endpoints.openai = changes.openai;
	if (changes.anthropic) endpoints.anthropic = changes.anthropic;
	return Object.keys(endpoints).length > 0 ? endpoints : undefined;
}

export function formatConfiguredEndpoints(
	endpoints?: ConfigLlmEndpoints | null,
): ConfigLlmEndpoints {
	return {
		...(endpoints?.openai && { openai: endpoints.openai }),
		...(endpoints?.anthropic && { anthropic: endpoints.anthropic }),
	};
}
