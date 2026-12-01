#!/usr/bin/env bun
/**
 * Build a plain-text researcher announcement email from unannounced releases
 * in docs/docs/changelog.md and open it as a pre-filled Apple Mail draft with
 * all non-admin researchers in BCC.
 *
 * Usage:
 *   bun run scripts/announce.ts                # open Apple Mail draft
 *   bun run scripts/announce.ts --dry-run      # print BCC, subject, and body only
 *   bun run scripts/announce.ts --mark-sent    # move <!-- last-announced --> after sending
 *
 * Options:
 *   --from <email>       Sender address (default: harang@pairium.ai)
 *   --subject <text>     Custom subject line
 *   --exclude <email>    Extra email to omit from BCC (repeatable)
 *   --include-self       Include harangju@gmail.com in BCC
 *   --env <env>          Pairit CLI env for list-users (default: production)
 */

import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const DEFAULT_CHANGELOG_PATH = path.join(REPO_ROOT, "docs/docs/changelog.md");
const DOCS_BASE_URL = "https://docs.pairium.ai/pairit/";
const DEFAULT_FROM = "harang@pairium.ai";
const DEFAULT_SELF_EMAIL = "harangju@gmail.com";

export type ReleaseSection = {
	heading: string;
	kind: "platform" | "cli";
	bullets: string[];
};

const MARKER_RE = /^<!--\s*last-announced:\s*.+?\s*-->$/m;
const RELEASE_HEADING_RE = /^##\s+((Platform|CLI)\s+.+)$/;

/** Convert a markdown bullet into clean plain text suitable for Apple Mail / Gmail. */
export function stripMarkdownToPlainText(line: string): string {
	return (
		line
			// Markdown links: [label](url) -> label (full url)
			.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, href: string) => {
				if (/^https?:\/\//.test(href)) {
					return `${label} (${href})`;
				}
				const cleanPath = href
					.replace(/^\.\//, "")
					.replace(/\.md(#.*)?$/, "/$1")
					.replace(/\/+$/, "/");
				return `${label} (${DOCS_BASE_URL}${cleanPath})`;
			})
			// Inline code backticks
			.replace(/`([^`]+)`/g, "$1")
			// Bold and italic
			.replace(/\*\*([^*]+)\*\*/g, "$1")
			.replace(/(^|[\s(])\*([^*]+)\*(?=[\s).,;:!?]|$)/g, "$1$2")
			.replace(/\s+/g, " ")
			.trim()
	);
}

/** Parse all released Platform/CLI sections above `<!-- last-announced: ... -->`. */
export function parseUnannouncedReleases(markdown: string): ReleaseSection[] {
	const markerMatch = MARKER_RE.exec(markdown);
	const slice = markerMatch ? markdown.slice(0, markerMatch.index) : markdown;

	const sections: ReleaseSection[] = [];
	let current: ReleaseSection | null = null;
	let inUnreleased = false;

	for (const rawLine of slice.split("\n")) {
		const line = rawLine.trim();
		if (line.startsWith("## ")) {
			if (line === "## Unreleased") {
				inUnreleased = true;
				current = null;
				continue;
			}
			inUnreleased = false;
			const match = RELEASE_HEADING_RE.exec(line);
			if (match?.[1] && match[2]) {
				current = {
					heading: match[1].trim(),
					kind: match[2].toLowerCase() === "cli" ? "cli" : "platform",
					bullets: [],
				};
				sections.push(current);
			} else {
				current = null;
			}
			continue;
		}
		if (inUnreleased || !current) continue;
		if (line.startsWith("- ")) {
			const cleaned = stripMarkdownToPlainText(line.slice(2));
			if (cleaned) current.bullets.push(cleaned);
		}
	}

	return sections;
}

/** Move `<!-- last-announced: ... -->` directly above the newest released heading. */
export function advanceLastAnnouncedMarker(markdown: string): {
	updated: string;
	latestHeading: string;
} {
	const sections = parseUnannouncedReleases(markdown);
	const latest = sections[0];
	if (!latest) {
		throw new Error("No unannounced releases found above the marker.");
	}

	// Remove existing marker (and collapse any duplicate blank line left behind)
	const withoutOld = markdown.replace(
		/\n*<!--\s*last-announced:\s*.+?\s*-->\n*/g,
		"\n\n",
	);

	const target = `## ${latest.heading}`;
	const idx = withoutOld.indexOf(target);
	if (idx === -1) {
		throw new Error(`Could not locate heading "${target}" in changelog.`);
	}

	const marker = `<!-- last-announced: ${latest.heading} -->`;
	const updated = `${withoutOld.slice(0, idx)}${marker}\n\n${withoutOld.slice(idx)}`;
	return { updated, latestHeading: latest.heading };
}

/** Parse emails from `pairit admin list-users` output, excluding admins and excluded addresses. */
export function parseResearcherEmails(
	output: string,
	exclude: Iterable<string> = [],
): string[] {
	const excluded = new Set(
		Array.from(exclude, (e) => e.trim().toLowerCase()).filter(Boolean),
	);
	const emails: string[] = [];

	for (const rawLine of output.split("\n")) {
		const line = rawLine.trim();
		if (!line || !line.includes("|")) continue;
		const parts = line.split("|").map((p) => p.trim());
		const email = parts[0];
		const role = parts[1];
		if (!email || !email.includes("@")) continue;
		if (role === "admin") continue;
		if (excluded.has(email.toLowerCase())) continue;
		emails.push(email);
	}

	return [...new Set(emails)];
}

/** Build a concise plain-text subject and email body from unannounced releases. */
export function buildAnnouncementEmail(
	releases: ReleaseSection[],
	customSubject?: string,
): { subject: string; body: string } {
	const hasCli = releases.some((r) => r.kind === "cli");
	const bullets = releases.flatMap((r) => r.bullets);
	const latest = releases[0]?.heading ?? "latest";

	const subject =
		customSubject?.trim() || `Pairit updates (${latest})`;

	const intro = hasCli
		? "Quick update on new features now live on Pairit (run npm install -g pairit for the latest CLI):"
		: "Quick update on new features now live on Pairit (nothing to upgrade):";

	const lines = [
		"Hi everyone,",
		"",
		intro,
		"",
		...bullets.map((b) => `- ${b}`),
		"",
		`Full release notes: ${DOCS_BASE_URL}changelog/`,
		"",
		"Please let me know if you run into issues or need anything for your studies.",
		"",
		"Best,",
		"Harang",
	];

	return { subject, body: lines.join("\n") };
}

function fetchResearcherEmails(envName: string, exclude: string[]): string[] {
	const proc = spawnSync(
		"bun",
		[
			"run",
			path.join(REPO_ROOT, "apps/manager/cli/src/index.ts"),
			"--env",
			envName,
			"admin",
			"list-users",
		],
		{ encoding: "utf8" },
	);
	if (proc.status !== 0) {
		throw new Error(
			`Failed to list users (${proc.status}): ${proc.stderr || proc.stdout}`,
		);
	}
	return parseResearcherEmails(proc.stdout, exclude);
}

function openAppleMailDraft(
	sender: string,
	subject: string,
	body: string,
	bcc: string[],
): void {
	if (process.platform !== "darwin") {
		throw new Error("Opening Apple Mail drafts is only supported on macOS.");
	}
	const script = [
		"on run argv",
		"  set senderAddr to item 1 of argv",
		"  set msgSubject to item 2 of argv",
		"  set msgBody to item 3 of argv",
		'  tell application "Mail"',
		"    set newMessage to make new outgoing message with properties {sender:senderAddr, subject:msgSubject, content:msgBody, visible:true}",
		"    tell newMessage",
		"      repeat with i from 4 to count of argv",
		"        make new bcc recipient at end of bcc recipients with properties {address:(item i of argv)}",
		"      end repeat",
		"    end tell",
		"    activate",
		"  end tell",
		"end run",
	].join("\n");

	const proc = spawnSync(
		"osascript",
		["-e", script, "--", sender, subject, body, ...bcc],
		{ encoding: "utf8" },
	);
	if (proc.status !== 0) {
		throw new Error(
			`osascript failed (${proc.status}): ${proc.stderr || proc.stdout}`,
		);
	}
}

function parseArgs(argv: string[]) {
	let dryRun = false;
	let markSent = false;
	let includeSelf = false;
	let from = DEFAULT_FROM;
	let subject: string | undefined;
	let envName = "production";
	const exclude: string[] = [];

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--dry-run") dryRun = true;
		else if (arg === "--mark-sent") markSent = true;
		else if (arg === "--include-self") includeSelf = true;
		else if (arg === "--from" && argv[i + 1]) from = argv[++i] as string;
		else if (arg === "--subject" && argv[i + 1]) subject = argv[++i];
		else if (arg === "--env" && argv[i + 1]) envName = argv[++i] as string;
		else if (arg === "--exclude" && argv[i + 1]) exclude.push(argv[++i] as string);
		else if (arg === "-h" || arg === "--help") {
			console.log(
				"Usage: bun run scripts/announce.ts [--dry-run] [--mark-sent] [--from email] [--subject text] [--exclude email] [--include-self] [--env production|staging]",
			);
			process.exit(0);
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}

	if (!includeSelf) exclude.push(DEFAULT_SELF_EMAIL);
	return { dryRun, markSent, from, subject, envName, exclude };
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	const markdown = await readFile(DEFAULT_CHANGELOG_PATH, "utf8");

	if (args.markSent) {
		const { updated, latestHeading } = advanceLastAnnouncedMarker(markdown);
		await writeFile(DEFAULT_CHANGELOG_PATH, updated, "utf8");
		console.log(
			`✓ Moved <!-- last-announced: ${latestHeading} --> in docs/docs/changelog.md`,
		);
		return;
	}

	const releases = parseUnannouncedReleases(markdown);
	if (releases.length === 0) {
		console.log("Nothing new to announce (no releases above last-announced marker).");
		return;
	}

	const bcc = fetchResearcherEmails(args.envName, args.exclude);
	if (bcc.length === 0) {
		throw new Error("No researcher recipients found.");
	}

	const { subject, body } = buildAnnouncementEmail(releases, args.subject);

	console.log(`Releases (${releases.length}): ${releases.map((r) => r.heading).join(", ")}`);
	console.log(`From: ${args.from}`);
	console.log(`BCC (${bcc.length}): ${bcc.join(", ")}`);
	console.log(`Subject: ${subject}`);
	console.log("---");
	console.log(body);
	console.log("---");

	if (args.dryRun) {
		console.log("(dry-run: did not open Apple Mail)");
		return;
	}

	openAppleMailDraft(args.from, subject, body, bcc);
	console.log("✓ Opened Apple Mail draft with all recipients in BCC.");
	console.log("After you send it, run: bun run scripts/announce.ts --mark-sent");
}

if (import.meta.main) {
	main().catch((err) => {
		console.error(err instanceof Error ? err.message : err);
		process.exit(1);
	});
}
