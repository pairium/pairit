import { describe, expect, test } from "bun:test";
import { isPublicIp, validateLlmBaseUrl } from "./llm-endpoints";

describe("validateLlmBaseUrl", () => {
	test("accepts standard HTTPS endpoints and strips trailing slashes", () => {
		expect(validateLlmBaseUrl("https://api.example.edu/v1/")).toBe(
			"https://api.example.edu/v1",
		);
		expect(validateLlmBaseUrl("https://gateway.uw.edu/claude/v1///")).toBe(
			"https://gateway.uw.edu/claude/v1",
		);
		expect(validateLlmBaseUrl("https://openrouter.ai/api/v1")).toBe(
			"https://openrouter.ai/api/v1",
		);
		expect(validateLlmBaseUrl("https://api.example.com/")).toBe(
			"https://api.example.com",
		);
	});

	test("rejects non-HTTPS, credentials, query strings, and fragments", () => {
		expect(() => validateLlmBaseUrl("http://api.example.edu/v1")).toThrow(
			/https:\/\//,
		);
		expect(() => validateLlmBaseUrl("ftp://api.example.edu/v1")).toThrow(
			/https:\/\//,
		);
		expect(() =>
			validateLlmBaseUrl("https://user:pass@api.example.edu/v1"),
		).toThrow(/credentials/);
		expect(() =>
			validateLlmBaseUrl("https://api.example.edu/v1?key=abc"),
		).toThrow(/query/);
		expect(() => validateLlmBaseUrl("https://api.example.edu/v1#frag")).toThrow(
			/fragment/,
		);
	});

	test("blocks loopback, private networks, metadata endpoints, and IPv4-mapped IPv6", () => {
		const blocked = [
			"https://localhost/v1",
			"https://localhost./v1",
			"https://sub.localhost/v1",
			"https://printer.local/v1",
			"https://mongodb/v1",
			"https://redis:6379/v1",
			"https://metadata.google.internal/computeMetadata/v1",
			"https://metadata.google.internal./v1",
			"https://127.0.0.1/v1",
			"https://127.0.0.2/v1",
			"https://169.254.169.254/latest/meta-data",
			"https://10.0.0.1/v1",
			"https://172.16.0.5/v1",
			"https://192.168.1.10/v1",
			"https://100.64.0.1/v1",
			"https://0.0.0.0/v1",
			"https://[::1]/v1",
			"https://[fc00::1]/v1",
			"https://[fe80::1]/v1",
			"https://[::ffff:169.254.169.254]/v1",
			"https://[::ffff:127.0.0.1]/v1",
			"https://[::ffff:10.0.0.1]/v1",
			"https://[::169.254.169.254]/v1",
			"https://[::ffff:0:169.254.169.254]/v1",
			"https://[2002:a9fe:a9fe::]/v1",
			"https://[2001::1]/v1",
			"https://[100::1]/v1",
			"https://[64:ff9b::169.254.169.254]/v1",
		];

		for (const url of blocked) {
			expect(() => validateLlmBaseUrl(url)).toThrow();
		}
	});

	test("allows local http://localhost only when allowLocalHttp is enabled", () => {
		expect(() => validateLlmBaseUrl("http://localhost:11434/v1")).toThrow();
		expect(
			validateLlmBaseUrl("http://localhost:11434/v1/", {
				allowLocalHttp: true,
			}),
		).toBe("http://localhost:11434/v1");
		expect(
			validateLlmBaseUrl("http://127.0.0.1:8080/v1", {
				allowLocalHttp: true,
			}),
		).toBe("http://127.0.0.1:8080/v1");
		// Still blocks non-localhost HTTP and metadata even with allowLocalHttp
		expect(() =>
			validateLlmBaseUrl("http://example.com/v1", { allowLocalHttp: true }),
		).toThrow();
		expect(() =>
			validateLlmBaseUrl("https://169.254.169.254/v1", {
				allowLocalHttp: true,
			}),
		).toThrow();
	});

	test("isPublicIp distinguishes public and private addresses", () => {
		expect(isPublicIp("8.8.8.8")).toBe(true);
		expect(isPublicIp("1.1.1.1")).toBe(true);
		expect(isPublicIp("2606:4700:4700::1111")).toBe(true);

		expect(isPublicIp("169.254.169.254")).toBe(false);
		expect(isPublicIp("127.0.0.1")).toBe(false);
		expect(isPublicIp("10.1.2.3")).toBe(false);
		expect(isPublicIp("172.31.255.255")).toBe(false);
		expect(isPublicIp("192.168.0.1")).toBe(false);
		expect(isPublicIp("::1")).toBe(false);
		expect(isPublicIp("fd00::1")).toBe(false);
		expect(isPublicIp("::ffff:169.254.169.254")).toBe(false);
		expect(isPublicIp("::ffff:a9fe:a9fe")).toBe(false);
	});
});
