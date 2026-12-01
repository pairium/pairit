import { describe, expect, test } from "bun:test";
import {
	createSafeLlmFetch,
	getModel,
	inferProvider,
	resolveProvider,
	streamAgentResponse,
} from "./llm";

function mockAnthropicStreamResponse(): Response {
	const sse = [
		'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"model":"claude-sonnet-4","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1}}}\n\n',
		'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
		'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}\n\n',
		'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
		'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":1}}\n\n',
		'event: message_stop\ndata: {"type":"message_stop"}\n\n',
	].join("");
	return new Response(sse, {
		status: 200,
		headers: { "content-type": "text/event-stream" },
	});
}

function mockOpenAiChatStreamResponse(): Response {
	const sse = [
		'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"gpt-4o","choices":[{"index":0,"delta":{"role":"assistant","content":"Hello"},"finish_reason":null}]}\n\n',
		'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"gpt-4o","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
		"data: [DONE]\n\n",
	].join("");
	return new Response(sse, {
		status: 200,
		headers: { "content-type": "text/event-stream" },
	});
}

describe("resolveProvider", () => {
	test("infers anthropic for claude* and openai otherwise", () => {
		expect(inferProvider("claude-sonnet-4")).toBe("anthropic");
		expect(inferProvider("gpt-5")).toBe("openai");
		expect(resolveProvider({ model: "claude-sonnet-4" })).toBe("anthropic");
		expect(resolveProvider({ model: "gpt-5" })).toBe("openai");
	});

	test("respects explicit provider override for gateway model IDs", () => {
		expect(
			resolveProvider({
				model: "us.anthropic.claude-sonnet-4-20250514-v1:0",
				provider: "anthropic",
			}),
		).toBe("anthropic");
		expect(
			resolveProvider({
				model: "claude-sonnet-4",
				provider: "openai",
			}),
		).toBe("openai");
	});
});

describe("custom LLM endpoints in streamAgentResponse", () => {
	test("routes Anthropic custom base URL with x-api-key by default", async () => {
		let capturedUrl = "";
		let capturedHeaders: Headers | undefined;

		const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			capturedUrl = typeof input === "string" ? input : input.toString();
			capturedHeaders = new Headers(init?.headers);
			return mockAnthropicStreamResponse();
		}) as typeof fetch;

		const chunks: string[] = [];
		for await (const delta of streamAgentResponse(
			{ id: "a", model: "claude-sonnet-4", system: "Be brief." },
			[{ role: "user", content: "hi" }],
			{
				credentials: {
					anthropicApiKey: "uw-secret-key",
					anthropicEndpoint: { baseUrl: "https://purple.uw.edu/anthropic/v1/" },
				},
				fetch: mockFetch,
			},
		)) {
			if (delta.type === "text_delta") chunks.push(delta.text);
		}

		expect(chunks.join("")).toBe("Hi");
		expect(capturedUrl).toBe("https://purple.uw.edu/anthropic/v1/messages");
		expect(capturedHeaders?.get("x-api-key")).toBe("uw-secret-key");
		expect(capturedHeaders?.get("authorization")).toBeNull();
	});

	test("sends Authorization: Bearer when anthropic authMode is bearer", async () => {
		let capturedHeaders: Headers | undefined;

		const mockFetch = (async (
			_input: RequestInfo | URL,
			init?: RequestInit,
		) => {
			capturedHeaders = new Headers(init?.headers);
			return mockAnthropicStreamResponse();
		}) as typeof fetch;

		for await (const _delta of streamAgentResponse(
			{
				id: "a",
				model: "us.anthropic.claude-sonnet-4",
				provider: "anthropic",
				system: "Be brief.",
			},
			[{ role: "user", content: "hi" }],
			{
				credentials: {
					anthropicApiKey: "uw-bearer-token",
					anthropicEndpoint: {
						baseUrl: "https://purple.uw.edu/anthropic/v1",
						authMode: "bearer",
					},
				},
				fetch: mockFetch,
			},
		)) {
			// consume stream
		}

		expect(capturedHeaders?.get("authorization")).toBe(
			"Bearer uw-bearer-token",
		);
		expect(capturedHeaders?.get("x-api-key")).toBeNull();
	});

	test("defaults custom OpenAI-compatible base URLs to Chat Completions", async () => {
		let capturedUrl = "";
		let capturedHeaders: Headers | undefined;

		const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			capturedUrl = typeof input === "string" ? input : input.toString();
			capturedHeaders = new Headers(init?.headers);
			return mockOpenAiChatStreamResponse();
		}) as typeof fetch;

		const chunks: string[] = [];
		for await (const delta of streamAgentResponse(
			{
				id: "a",
				model: "anthropic/claude-sonnet-4",
				provider: "openai",
				system: "Be brief.",
			},
			[{ role: "user", content: "hi" }],
			{
				credentials: {
					openaiApiKey: "or-key",
					openaiEndpoint: { baseUrl: "https://openrouter.ai/api/v1" },
				},
				fetch: mockFetch,
			},
		)) {
			if (delta.type === "text_delta") chunks.push(delta.text);
		}

		expect(chunks.join("")).toBe("Hello");
		expect(capturedUrl).toBe("https://openrouter.ai/api/v1/chat/completions");
		expect(capturedHeaders?.get("authorization")).toBe("Bearer or-key");
	});

	test("keeps OpenAI default endpoint on Responses API when no baseUrl is set", () => {
		const model = getModel({ model: "gpt-5" }, { openaiApiKey: "sk-test" });
		expect(model.provider).toBe("openai.responses");

		const customDefaultChat = getModel(
			{ model: "gpt-5" },
			{
				openaiApiKey: "sk-test",
				openaiEndpoint: { baseUrl: "https://gateway.example.edu/v1" },
			},
		);
		expect(customDefaultChat.provider).toBe("openai.chat");

		const customResponses = getModel(
			{ model: "gpt-5" },
			{
				openaiApiKey: "sk-test",
				openaiEndpoint: {
					baseUrl: "https://gateway.example.edu/v1",
					apiMode: "responses",
				},
			},
		);
		expect(customResponses.provider).toBe("openai.responses");
	});
});

describe("createSafeLlmFetch SSRF guard", () => {
	test("blocks private/metadata DNS resolution and embedded URL credentials", async () => {
		let called = false;
		const safeFetch = createSafeLlmFetch({
			allowLocalHttp: false,
			lookup: async () => [{ address: "169.254.169.254", family: 4 }],
			baseFetch: (async () => {
				called = true;
				return new Response("ok");
			}) as unknown as typeof fetch,
		});

		await expect(
			safeFetch("https://private.example.com/v1/messages"),
		).rejects.toThrow(/non-public IP/);
		await expect(
			safeFetch("https://user:pass@private.example.com/v1/messages"),
		).rejects.toThrow(/credentials/);
		expect(called).toBe(false);
	});

	test("blocks mixed public+private DNS, empty DNS, and private IPv6 records", async () => {
		const neverFetch = (async () => {
			throw new Error("should not call fetch");
		}) as unknown as typeof fetch;

		const mixed = createSafeLlmFetch({
			allowLocalHttp: false,
			lookup: async () => [
				{ address: "104.18.1.1", family: 4 },
				{ address: "10.0.0.5", family: 4 },
			],
			baseFetch: neverFetch,
		});
		await expect(
			mixed("https://mixed.example.com/v1/messages"),
		).rejects.toThrow(/non-public IP/);

		const empty = createSafeLlmFetch({
			allowLocalHttp: false,
			lookup: async () => [],
			baseFetch: neverFetch,
		});
		await expect(
			empty("https://empty.example.com/v1/messages"),
		).rejects.toThrow(/no records/);

		for (const addr of ["::1", "fd00::1", "::ffff:169.254.169.254"]) {
			const v6 = createSafeLlmFetch({
				allowLocalHttp: false,
				lookup: async () => [{ address: addr, family: 6 }],
				baseFetch: neverFetch,
			});
			await expect(v6("https://v6.example.com/v1/messages")).rejects.toThrow(
				/non-public IP/,
			);
		}
	});

	test("allows local HTTP only when allowLocalHttp is true and supports URL/Request inputs", async () => {
		const seenUrls: string[] = [];
		const okFetch = (async (input: RequestInfo | URL) => {
			seenUrls.push(
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url,
			);
			return new Response("ok");
		}) as unknown as typeof fetch;

		const devFetch = createSafeLlmFetch({
			allowLocalHttp: true,
			lookup: async () => [{ address: "104.18.1.1", family: 4 }],
			baseFetch: okFetch,
		});
		await devFetch(new URL("http://localhost:11434/v1/chat/completions"));
		await devFetch(new Request("https://gateway.example.edu/v1/messages"));
		expect(seenUrls).toEqual([
			"http://localhost:11434/v1/chat/completions",
			"https://gateway.example.edu/v1/messages",
		]);

		const prodFetch = createSafeLlmFetch({
			allowLocalHttp: false,
			lookup: async () => [{ address: "127.0.0.1", family: 4 }],
			baseFetch: okFetch,
		});
		await expect(
			prodFetch("http://localhost:11434/v1/chat/completions"),
		).rejects.toThrow(/https:\/\//);
	});

	test("allows public DNS resolution and disables redirects", async () => {
		let capturedInit: RequestInit | undefined;
		const safeFetch = createSafeLlmFetch({
			allowLocalHttp: false,
			lookup: async () => [{ address: "104.18.1.1", family: 4 }],
			baseFetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
				capturedInit = init;
				return new Response("ok");
			}) as typeof fetch,
		});

		const res = await safeFetch("https://gateway.example.edu/v1/messages", {
			method: "POST",
		});
		expect(res.status).toBe(200);
		expect(capturedInit?.redirect).toBe("error");
	});
});
