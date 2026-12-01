import { describe, expect, test } from "bun:test";
import type { Workspace } from "./workspace";
import {
	buildWorkspaceTools,
	parsePatch,
	replaceOnce,
} from "./workspace-tools";

describe("parsePatch", () => {
	test("turns hunks into find/replace pairs", () => {
		const diff = [
			"@@ ## Goal",
			" ## Goal",
			"-TBD",
			"+Ship it.",
			"@@",
			" ## Timeline",
			"+Two weeks.",
		].join("\n");
		expect(parsePatch(diff)).toEqual([
			{ old: "## Goal\nTBD", new: "## Goal\nShip it." },
			{ old: "## Timeline", new: "## Timeline\nTwo weeks." },
		]);
	});

	test("accepts a diff without an @@ header and skips *** markers", () => {
		expect(parsePatch("-a\n+b\n*** End of File")).toEqual([
			{ old: "a", new: "b" },
		]);
	});

	test("refuses a hunk with nothing to place it by", () => {
		expect(() => parsePatch("@@\n+only added")).toThrow(
			"at least one context or removed line",
		);
	});
});

describe("replaceOnce", () => {
	test("replaces text that appears once", () => {
		expect(replaceOnce("a b c", "b", "B")).toBe("a B c");
	});

	test("refuses missing or repeated text with a next step", () => {
		expect(() => replaceOnce("a", "b", "c")).toThrow("view it again");
		expect(() => replaceOnce("x x", "x", "y")).toThrow(
			"matches 2 times. Add surrounding lines",
		);
	});

	test("replaces every match when asked", () => {
		expect(replaceOnce("x x", "x", "y", true)).toBe("y y");
	});
});

describe("buildWorkspaceTools", () => {
	const fakeWorkspace = {
		id: "ws-1",
		pageId: "p1",
		settings: { file: "notes.md", mode: "freeform" },
	} as unknown as Workspace;

	test("uses apply_patch on default OpenAI GPT-5.2 but falls back to JSON tools on custom endpoints", () => {
		const defaultTools = buildWorkspaceTools({
			workspace: fakeWorkspace,
			agentId: "a",
			model: "gpt-5.2",
			canEdit: true,
			sessionId: "s1",
			configId: "c1",
		});
		expect(Object.keys(defaultTools).sort()).toEqual([
			"apply_patch",
			"read_workspace",
		]);

		const customTools = buildWorkspaceTools({
			workspace: fakeWorkspace,
			agentId: "a",
			model: "gpt-5.2",
			useStandardTools: true,
			canEdit: true,
			sessionId: "s1",
			configId: "c1",
		});
		expect(Object.keys(customTools).sort()).toEqual([
			"edit_workspace",
			"read_workspace",
			"write_workspace",
		]);
	});

	test("uses text_editor on default Anthropic but falls back to JSON tools on custom Anthropic gateways", () => {
		const defaultTools = buildWorkspaceTools({
			workspace: fakeWorkspace,
			agentId: "a",
			model: "claude-sonnet-4",
			canEdit: true,
			sessionId: "s1",
			configId: "c1",
		});
		expect(Object.keys(defaultTools)).toEqual(["str_replace_based_edit_tool"]);

		const customTools = buildWorkspaceTools({
			workspace: fakeWorkspace,
			agentId: "a",
			model: "claude-sonnet-4",
			useStandardTools: true,
			canEdit: true,
			sessionId: "s1",
			configId: "c1",
		});
		expect(Object.keys(customTools).sort()).toEqual([
			"edit_workspace",
			"read_workspace",
			"write_workspace",
		]);
	});

	test("respects explicit provider override when choosing workspace tools", () => {
		const tools = buildWorkspaceTools({
			workspace: fakeWorkspace,
			agentId: "a",
			model: "claude-sonnet-4",
			provider: "openai",
			useStandardTools: true,
			canEdit: true,
			sessionId: "s1",
			configId: "c1",
		});
		expect(Object.keys(tools).sort()).toEqual([
			"edit_workspace",
			"read_workspace",
			"write_workspace",
		]);
	});
});
