/**
 * Validation and SSRF guards for custom per-config LLM endpoint URLs.
 *
 * Shared by manager-server (at upload time) and lab-server (before every
 * outbound LLM request) so both layers enforce the exact same rules.
 */

import { isIP } from "node:net";

export type ValidateLlmBaseUrlOptions = {
	/**
	 * Allow `http://localhost`, `http://127.0.0.1`, and `http://[::1]` for
	 * local development/testing (e.g., Ollama or a local mock gateway).
	 * Defaults to `false` (strict HTTPS + public hosts only).
	 */
	allowLocalHttp?: boolean;
};

const BLOCKED_HOSTNAMES = new Set([
	"localhost",
	"metadata",
	"metadata.google.internal",
	"metadata.goog",
	"instance-data",
]);

const BLOCKED_HOSTNAME_SUFFIXES = [".localhost", ".local", ".internal"];

function normalizeHostname(raw: string): string {
	return raw
		.replace(/^\[|\]$/g, "")
		.toLowerCase()
		.replace(/\.+$/, "");
}

export function isLocalhostHostname(raw: string): boolean {
	const host = normalizeHostname(raw);
	return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function parseIpv4(ip: string): [number, number, number, number] | null {
	const parts = ip.split(".");
	if (parts.length !== 4) return null;
	const octets: number[] = [];
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const n = Number(part);
		if (n < 0 || n > 255) return null;
		octets.push(n);
	}
	return octets as [number, number, number, number];
}

function isPublicIpv4(ip: string): boolean {
	const octets = parseIpv4(ip);
	if (!octets) return false;
	const [a, b, c] = octets;

	// 0.0.0.0/8 (current network)
	if (a === 0) return false;
	// 10.0.0.0/8 (RFC 1918 private)
	if (a === 10) return false;
	// 100.64.0.0/10 (shared address space / CGNAT)
	if (a === 100 && b >= 64 && b <= 127) return false;
	// 127.0.0.0/8 (loopback)
	if (a === 127) return false;
	// 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
	if (a === 169 && b === 254) return false;
	// 172.16.0.0/12 (RFC 1918 private)
	if (a === 172 && b >= 16 && b <= 31) return false;
	// 192.0.0.0/24 (IETF protocol assignments)
	if (a === 192 && b === 0 && c === 0) return false;
	// 192.0.2.0/24 (TEST-NET-1)
	if (a === 192 && b === 0 && c === 2) return false;
	// 192.168.0.0/16 (RFC 1918 private)
	if (a === 192 && b === 168) return false;
	// 198.18.0.0/15 (benchmarking)
	if (a === 198 && (b === 18 || b === 19)) return false;
	// 198.51.100.0/24 (TEST-NET-2), 203.0.113.0/24 (TEST-NET-3)
	if (a === 198 && b === 51 && c === 100) return false;
	if (a === 203 && b === 0 && c === 113) return false;
	// 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved / broadcast)
	if (a >= 224) return false;

	return true;
}

/** Expand an IPv6 literal (with optional :: compression or embedded IPv4) into 8 16-bit groups. */
function expandIpv6(raw: string): number[] | null {
	const stripped = raw.split("%")[0]?.toLowerCase() ?? "";
	if (!stripped) return null;

	// Replace embedded dotted IPv4 tail (e.g. ::ffff:169.254.169.254) with two hex groups
	let normalized = stripped;
	const lastColon = normalized.lastIndexOf(":");
	if (lastColon !== -1 && normalized.slice(lastColon + 1).includes(".")) {
		const ipv4 = parseIpv4(normalized.slice(lastColon + 1));
		if (!ipv4) return null;
		const hi = ((ipv4[0] << 8) | ipv4[1]).toString(16);
		const lo = ((ipv4[2] << 8) | ipv4[3]).toString(16);
		normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
	}

	const halves = normalized.split("::");
	if (halves.length > 2) return null;

	const left = halves[0] ? halves[0].split(":") : [];
	const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
	const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
	if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;

	const parts = [
		...left,
		...Array.from({ length: missing }, () => "0"),
		...right,
	];
	if (parts.length !== 8) return null;

	const groups: number[] = [];
	for (const part of parts) {
		if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
		groups.push(Number.parseInt(part, 16));
	}
	return groups;
}

function isPublicIpv6(ip: string): boolean {
	const groups = expandIpv6(ip);
	if (!groups) return false;
	const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
	];

	// IPv4-mapped IPv6 (::ffff:0:0/96): delegate to the IPv4 check so dual-stack
	// DNS resolvers returning mapped public IPv4 addresses still work while private
	// mapped addresses (e.g. ::ffff:169.254.169.254) are blocked.
	if (
		g0 === 0 &&
		g1 === 0 &&
		g2 === 0 &&
		g3 === 0 &&
		g4 === 0 &&
		g5 === 0xffff
	) {
		const embedded = `${(g6 >> 8) & 0xff}.${g6 & 0xff}.${(g7 >> 8) & 0xff}.${g7 & 0xff}`;
		return isPublicIpv4(embedded);
	}

	// Only allow IANA Global Unicast (2000::/3). This automatically blocks
	// ::/96 (unspecified, ::1, IPv4-compatible), ::ffff:0:0:0/96, 64:ff9b::/96,
	// 100::/64, fc00::/7, fe80::/10, fec0::/10, ff00::/8, and reserved prefixes.
	if ((g0 & 0xe000) !== 0x2000) return false;

	// Reject special-purpose sub-blocks inside 2000::/3:
	// 2001:0000::/32 (Teredo), 2001:0002::/48 (benchmarking),
	// 2001:0010::/28 (ORCHID), 2001:0020::/28 (ORCHIDv2),
	// 2001:0db8::/32 (documentation), 2002::/16 (6to4 tunneling)
	if (g0 === 0x2001) {
		if (g1 === 0x0000) return false;
		if (g1 === 0x0002 && g2 === 0x0000) return false;
		if ((g1 & 0xfff0) === 0x0010 || (g1 & 0xfff0) === 0x0020) return false;
		if (g1 === 0x0db8) return false;
	}
	if (g0 === 0x2002) return false;

	return true;
}

/** Returns true when `ip` is a globally routable public IPv4 or IPv6 address. */
export function isPublicIp(ip: string): boolean {
	const cleaned = ip.replace(/^\[|\]$/g, "");
	const family = isIP(cleaned);
	if (family === 4) return isPublicIpv4(cleaned);
	if (family === 6) return isPublicIpv6(cleaned);
	return false;
}

/**
 * Validate and normalize a custom LLM provider base URL.
 * Returns the normalized URL (trailing slashes stripped), or throws an Error
 * with a researcher-friendly message when invalid or unsafe.
 */
export function validateLlmBaseUrl(
	raw: string,
	options: ValidateLlmBaseUrlOptions = {},
): string {
	const trimmed = raw.trim();
	if (!trimmed) {
		throw new Error("Base URL cannot be empty.");
	}

	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new Error(`Invalid base URL: "${trimmed}".`);
	}

	if (parsed.username || parsed.password) {
		throw new Error(
			"Base URL must not include embedded credentials (user:pass@).",
		);
	}
	if (parsed.search || parsed.hash) {
		throw new Error("Base URL must not include a query string or fragment.");
	}

	const host = normalizeHostname(parsed.hostname);
	if (!host) {
		throw new Error("Base URL must include a host.");
	}

	const localAllowed = Boolean(options.allowLocalHttp);
	const isLocal = isLocalhostHostname(host);

	if (parsed.protocol === "http:") {
		if (!localAllowed || !isLocal) {
			throw new Error("Base URL must use https://.");
		}
	} else if (parsed.protocol !== "https:") {
		throw new Error("Base URL must use https://.");
	}

	if (!(localAllowed && isLocal)) {
		if (
			BLOCKED_HOSTNAMES.has(host) ||
			BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => host.endsWith(suffix))
		) {
			throw new Error(`Base URL host "${host}" is not allowed.`);
		}

		const ipVersion = isIP(host);
		if (ipVersion === 0 && !host.includes(".")) {
			throw new Error(
				`Base URL host "${host}" must be a fully qualified domain.`,
			);
		}
		if (ipVersion !== 0 && !isPublicIp(host)) {
			throw new Error(`Base URL IP "${host}" must be a public address.`);
		}
	}

	// Preserve origin + normalized path without trailing slashes so SDKs that
	// append `/messages`, `/chat/completions`, or `/responses` never produce `//`.
	const normalizedPath = parsed.pathname.replace(/\/+$/, "");
	return `${parsed.origin}${normalizedPath}`;
}
