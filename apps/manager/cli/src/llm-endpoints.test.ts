import { describe, expect, test } from "bun:test";
import {
	formatLlmEndpointsSummary,
	resolveLlmEndpoints,
} from "./llm-endpoints";

describe("resolveLlmEndpoints", () => {
	test("returns empty payload when no endpoint flags are given", () => {
		expect(resolveLlmEndpoints({})).toEqual({
			llmEndpoints: {},
			clearLlmEndpoints: [],
		});
	});

	test("normalizes URLs and validates auth/api modes", () => {
		expect(
			resolveLlmEndpoints({
				anthropicBaseUrl: "https://purple.uw.edu/anthropic/v1/",
				anthropicAuthMode: "bearer",
				openaiBaseUrl: "https://openrouter.ai/api/v1///",
				openaiApiMode: "chat",
			}),
		).toEqual({
			llmEndpoints: {
				anthropic: {
					baseUrl: "https://purple.uw.edu/anthropic/v1",
					authMode: "bearer",
				},
				openai: {
					baseUrl: "https://openrouter.ai/api/v1",
					apiMode: "chat",
				},
			},
			clearLlmEndpoints: [],
		});
	});

	test("allows clearing one provider while setting the other", () => {
		expect(
			resolveLlmEndpoints({
				anthropicBaseUrl: "https://gw.uw.edu/v1",
				clearOpenaiBaseUrl: true,
			}),
		).toEqual({
			llmEndpoints: { anthropic: { baseUrl: "https://gw.uw.edu/v1" } },
			clearLlmEndpoints: ["openai"],
		});
	});

	test("rejects conflicting set + clear, invalid modes, and non-HTTPS remote URLs", () => {
		expect(() =>
			resolveLlmEndpoints({
				anthropicBaseUrl: "https://gw.uw.edu/v1",
				clearAnthropicBaseUrl: true,
			}),
		).toThrow(/can't be combined/);

		expect(() =>
			resolveLlmEndpoints({
				anthropicAuthMode: "bearer",
				clearAnthropicBaseUrl: true,
			}),
		).toThrow(/can't be combined/);

		expect(() => resolveLlmEndpoints({ anthropicAuthMode: "token" })).toThrow(
			/x-api-key/,
		);

		expect(() => resolveLlmEndpoints({ openaiApiMode: "completions" })).toThrow(
			/chat/,
		);

		expect(() =>
			resolveLlmEndpoints({ openaiBaseUrl: "http://example.com/v1" }),
		).toThrow(/https:\/\//);

		expect(
			resolveLlmEndpoints({ openaiBaseUrl: "http://localhost:11434/v1/" }),
		).toEqual({
			llmEndpoints: { openai: { baseUrl: "http://localhost:11434/v1" } },
			clearLlmEndpoints: [],
		});
	});
});

describe("formatLlmEndpointsSummary", () => {
	test("formats configured endpoints with effective modes", () => {
		expect(formatLlmEndpointsSummary(undefined)).toBe("");
		expect(formatLlmEndpointsSummary({})).toBe("");
		expect(
			formatLlmEndpointsSummary({
				openai: { baseUrl: "https://openrouter.ai/api/v1" },
				anthropic: {
					baseUrl: "https://purple.uw.edu/anthropic/v1",
					authMode: "bearer",
				},
			}),
		).toBe(
			"openai=https://openrouter.ai/api/v1(chat), anthropic=https://purple.uw.edu/anthropic/v1(bearer)",
		);
	});
});
