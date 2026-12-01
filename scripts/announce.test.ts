import { describe, expect, test } from "bun:test";
import {
	advanceLastAnnouncedMarker,
	buildAnnouncementEmail,
	parseResearcherEmails,
	parseUnannouncedReleases,
	stripMarkdownToPlainText,
} from "./announce";

const SAMPLE_CHANGELOG = `# Changelog

## Unreleased

### Platform

- Draft feature not released yet.

### CLI

- Nothing yet.

## Platform 2026.12.01

[Release notes](https://github.com/pairium/pairit/releases/tag/platform-v2026.12.01)

- \`layout: split\` columns now scroll independently.
- Added an [IRB guide](guides/irb-and-data-privacy.md) and **custom** endpoints.

## CLI 0.3.15

[Release notes](https://github.com/pairium/pairit/releases/tag/cli-v0.3.15)

- Added \`--anthropic-base-url\` on \`pairit config upload\`.

<!-- last-announced: Platform 2026.11.29 -->

## Platform 2026.11.29

- Older already-announced feature.
`;

describe("scripts/announce", () => {
	test("stripMarkdownToPlainText removes backticks/emphasis and expands relative doc links", () => {
		expect(
			stripMarkdownToPlainText(
				"Added `scope: participant` and **bold** text; see [IRB guide](guides/irb-and-data-privacy.md).",
			),
		).toBe(
			"Added scope: participant and bold text; see IRB guide (https://docs.pairium.ai/pairit/guides/irb-and-data-privacy/).",
		);
	});

	test("parseUnannouncedReleases sweeps only released sections above the marker", () => {
		const releases = parseUnannouncedReleases(SAMPLE_CHANGELOG);
		expect(releases.map((r) => r.heading)).toEqual([
			"Platform 2026.12.01",
			"CLI 0.3.15",
		]);
		expect(releases[0]?.bullets).toEqual([
			"layout: split columns now scroll independently.",
			"Added an IRB guide (https://docs.pairium.ai/pairit/guides/irb-and-data-privacy/) and custom endpoints.",
		]);
		expect(releases[1]?.bullets).toEqual([
			"Added --anthropic-base-url on pairit config upload.",
		]);
	});

	test("parseResearcherEmails excludes admins and excluded addresses", () => {
		const output = [
			"harang@pairium.ai | admin | addedBy=migration",
			"test-researcher@example.edu | researcher | addedBy=migration",
			"alice@example.edu | researcher | addedBy=harang@pairium.ai",
			"bob@example.edu | researcher | addedBy=harang@pairium.ai",
		].join("\n");

		expect(parseResearcherEmails(output, ["test-researcher@example.edu"])).toEqual([
			"alice@example.edu",
			"bob@example.edu",
		]);
	});

	test("buildAnnouncementEmail includes CLI upgrade line only when CLI releases are present", () => {
		const releases = parseUnannouncedReleases(SAMPLE_CHANGELOG);
		const withCli = buildAnnouncementEmail(releases);
		expect(withCli.body).toContain("npm install -g pairit");
		expect(withCli.body).not.toContain("`");
		expect(withCli.body).toContain("https://docs.pairium.ai/pairit/changelog/");

		const platformOnly = buildAnnouncementEmail([releases[0]!]);
		expect(platformOnly.body).toContain("nothing to upgrade");
		expect(platformOnly.body).not.toContain("npm install -g pairit");
	});

	test("advanceLastAnnouncedMarker moves the marker above the newest release", () => {
		const { updated, latestHeading } =
			advanceLastAnnouncedMarker(SAMPLE_CHANGELOG);
		expect(latestHeading).toBe("Platform 2026.12.01");
		expect(parseUnannouncedReleases(updated)).toEqual([]);
		expect(updated).toContain(
			"<!-- last-announced: Platform 2026.12.01 -->\n\n## Platform 2026.12.01",
		);
		expect(updated).not.toContain("last-announced: Platform 2026.11.29");
	});
});
