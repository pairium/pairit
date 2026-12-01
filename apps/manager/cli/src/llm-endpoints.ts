import type { LlmProvider } from "./llm-keys.js";

export type AnthropicAuthMode = "x-api-key" | "bearer";
export type OpenAiApiMode = "chat" | "responses";

export type LlmEndpointOptions = {
	openaiBaseUrl?: string;
	openaiApiMode?: string;
	clearOpenaiBaseUrl?: boolean;
	anthropicBaseUrl?: string;
	anthropicAuthMode?: string;
	clearAnthropicBaseUrl?: boolean;
};

export type LlmEndpointsPayload = {
	openai?: {
		baseUrl?: string;
		apiMode?: OpenAiApiMode;
	};
	anthropic?: {
		baseUrl?: string;
		authMode?: AnthropicAuthMode;
	};
};

export type ResolvedLlmEndpoints = {
	llmEndpoints: LlmEndpointsPayload;
	clearLlmEndpoints: LlmProvider[];
};

function isLocalhost(hostname: string): boolean {
	const host = hostname
		.replace(/^\[|\]$/g, "")
		.toLowerCase()
		.replace(/\.+$/, "");
	return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function parseBaseUrlFlag(raw: string, flag: string): string {
	const trimmed = raw.trim();
	if (!trimmed) {
		throw new Error(`--${flag} cannot be empty.`);
	}
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new Error(`--${flag} is not a valid URL: "${trimmed}".`);
	}
	if (parsed.username || parsed.password) {
		throw new Error(
			`--${flag} must not include embedded credentials (user:pass@).`,
		);
	}
	if (parsed.search || parsed.hash) {
		throw new Error(`--${flag} must not include a query string or fragment.`);
	}
	const isLocalHttp =
		parsed.protocol === "http:" && isLocalhost(parsed.hostname);
	if (parsed.protocol !== "https:" && !isLocalHttp) {
		throw new Error(`--${flag} must use https://.`);
	}
	const normalizedPath = parsed.pathname.replace(/\/+$/, "");
	return `${parsed.origin}${normalizedPath}`;
}

export function resolveLlmEndpoints(
	options: LlmEndpointOptions,
): ResolvedLlmEndpoints {
	const llmEndpoints: LlmEndpointsPayload = {};
	const clearLlmEndpoints: LlmProvider[] = [];

	const hasOpenAiUpdate =
		options.openaiBaseUrl !== undefined || options.openaiApiMode !== undefined;
	if (hasOpenAiUpdate && options.clearOpenaiBaseUrl) {
		throw new Error(
			"--clear-openai-base-url can't be combined with --openai-base-url or --openai-api-mode.",
		);
	}
	if (hasOpenAiUpdate) {
		const openai: NonNullable<LlmEndpointsPayload["openai"]> = {};
		if (options.openaiBaseUrl !== undefined) {
			openai.baseUrl = parseBaseUrlFlag(
				options.openaiBaseUrl,
				"openai-base-url",
			);
		}
		if (options.openaiApiMode !== undefined) {
			const mode = options.openaiApiMode.trim();
			if (mode !== "chat" && mode !== "responses") {
				throw new Error(
					`--openai-api-mode must be "chat" or "responses" (got "${options.openaiApiMode}").`,
				);
			}
			openai.apiMode = mode;
		}
		llmEndpoints.openai = openai;
	} else if (options.clearOpenaiBaseUrl) {
		clearLlmEndpoints.push("openai");
	}

	const hasAnthropicUpdate =
		options.anthropicBaseUrl !== undefined ||
		options.anthropicAuthMode !== undefined;
	if (hasAnthropicUpdate && options.clearAnthropicBaseUrl) {
		throw new Error(
			"--clear-anthropic-base-url can't be combined with --anthropic-base-url or --anthropic-auth-mode.",
		);
	}
	if (hasAnthropicUpdate) {
		const anthropic: NonNullable<LlmEndpointsPayload["anthropic"]> = {};
		if (options.anthropicBaseUrl !== undefined) {
			anthropic.baseUrl = parseBaseUrlFlag(
				options.anthropicBaseUrl,
				"anthropic-base-url",
			);
		}
		if (options.anthropicAuthMode !== undefined) {
			const mode = options.anthropicAuthMode.trim();
			if (mode !== "x-api-key" && mode !== "bearer") {
				throw new Error(
					`--anthropic-auth-mode must be "x-api-key" or "bearer" (got "${options.anthropicAuthMode}").`,
				);
			}
			anthropic.authMode = mode;
		}
		llmEndpoints.anthropic = anthropic;
	} else if (options.clearAnthropicBaseUrl) {
		clearLlmEndpoints.push("anthropic");
	}

	return { llmEndpoints, clearLlmEndpoints };
}

/** Compact display summary of configured custom endpoints for `config list`. */
export function formatLlmEndpointsSummary(
	endpoints?: LlmEndpointsPayload | null,
): string {
	if (!endpoints) return "";
	const parts: string[] = [];
	if (endpoints.openai) {
		const target = endpoints.openai.baseUrl ?? "default";
		const mode =
			endpoints.openai.apiMode ??
			(endpoints.openai.baseUrl ? "chat" : "responses");
		parts.push(`openai=${target}(${mode})`);
	}
	if (endpoints.anthropic) {
		const target = endpoints.anthropic.baseUrl ?? "default";
		const mode = endpoints.anthropic.authMode ?? "x-api-key";
		parts.push(`anthropic=${target}(${mode})`);
	}
	return parts.join(", ");
}
