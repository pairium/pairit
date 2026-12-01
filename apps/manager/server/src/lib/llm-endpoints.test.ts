import { describe, expect, test } from "bun:test";
import {
	llmEndpointConflict,
	llmEndpointUpdateFields,
	newConfigLlmEndpoints,
	planLlmEndpointChanges,
} from "./llm-endpoints";

describe("manager LLM endpoint updates", () => {
	test("updates only the fields sent without clobbering sibling fields", () => {
		const changes = planLlmEndpointChanges(
			{ anthropic: { authMode: "bearer" } },
			[],
		);
		const { $set, $unset } = llmEndpointUpdateFields(changes);
		expect($set).toEqual({ "llmEndpoints.anthropic.authMode": "bearer" });
		expect($unset).toEqual({});
	});

	test("normalizes valid base URLs and plans dotted updates for both providers", () => {
		const changes = planLlmEndpointChanges(
			{
				openai: { baseUrl: "https://openrouter.ai/api/v1/", apiMode: "chat" },
				anthropic: {
					baseUrl: "https://purple.uw.edu/anthropic/v1///",
					authMode: "bearer",
				},
			},
			[],
		);
		const { $set, $unset } = llmEndpointUpdateFields(changes);
		expect($set).toEqual({
			"llmEndpoints.openai.baseUrl": "https://openrouter.ai/api/v1",
			"llmEndpoints.openai.apiMode": "chat",
			"llmEndpoints.anthropic.baseUrl": "https://purple.uw.edu/anthropic/v1",
			"llmEndpoints.anthropic.authMode": "bearer",
		});
		expect($unset).toEqual({});
		expect(newConfigLlmEndpoints(changes)).toEqual({
			openai: { baseUrl: "https://openrouter.ai/api/v1", apiMode: "chat" },
			anthropic: {
				baseUrl: "https://purple.uw.edu/anthropic/v1",
				authMode: "bearer",
			},
		});
	});

	test("clears an entire provider endpoint when requested", () => {
		const changes = planLlmEndpointChanges(undefined, ["anthropic"]);
		const { $set, $unset } = llmEndpointUpdateFields(changes);
		expect($set).toEqual({});
		expect($unset).toEqual({ "llmEndpoints.anthropic": "" });
	});

	test("detects set-and-clear conflicts per provider", () => {
		expect(
			llmEndpointConflict({ anthropic: { baseUrl: "https://gw.uw.edu/v1" } }, [
				"anthropic",
			]),
		).toBe("anthropic");
		expect(
			llmEndpointConflict({ anthropic: { authMode: "bearer" } }, ["anthropic"]),
		).toBe("anthropic");
		expect(
			llmEndpointConflict({ openai: { baseUrl: "https://gw.uw.edu/v1" } }, [
				"anthropic",
			]),
		).toBeNull();
	});

	test("rejects unsafe SSRF base URLs", () => {
		expect(() =>
			planLlmEndpointChanges(
				{ anthropic: { baseUrl: "http://169.254.169.254/latest" } },
				[],
			),
		).toThrow();
		expect(() =>
			planLlmEndpointChanges(
				{ openai: { baseUrl: "https://metadata.google.internal/v1" } },
				[],
			),
		).toThrow();
		expect(() =>
			planLlmEndpointChanges({ openai: { baseUrl: "   " } }, []),
		).toThrow(/empty/);
	});
});
