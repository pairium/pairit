import { describe, expect, test } from "bun:test";
import { lintAgents } from "./agent-lint";

describe("lintAgents", () => {
	test("accepts agents without provider or with openai/anthropic", () => {
		expect(
			lintAgents({
				agents: [
					{ id: "a", model: "gpt-5", system: "Hi" },
					{
						id: "b",
						model: "us.anthropic.claude-sonnet-4",
						provider: "anthropic",
						system: "Hi",
					},
					{
						id: "c",
						model: "anthropic/claude-sonnet-4",
						provider: "openai",
						system: "Hi",
					},
				],
			}),
		).toEqual([]);
	});

	test("rejects unknown agent provider values", () => {
		expect(
			lintAgents({
				agents: [{ id: "coach", model: "gemini-2.5", provider: "google" }],
			}),
		).toEqual(['agent "coach".provider must be "openai" or "anthropic"']);
	});
});
