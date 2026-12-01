export type ConfigWithAgents = {
	agents?: unknown[];
};

const VALID_PROVIDERS = new Set(["openai", "anthropic"]);

/** Validate optional `provider` overrides on top-level `agents`. */
export function lintAgents(config: ConfigWithAgents): string[] {
	const errors: string[] = [];
	if (!Array.isArray(config.agents)) return errors;

	config.agents.forEach((raw, index) => {
		if (!raw || typeof raw !== "object") return;
		const agent = raw as { id?: unknown; provider?: unknown };
		if (
			agent.provider !== undefined &&
			(typeof agent.provider !== "string" ||
				!VALID_PROVIDERS.has(agent.provider))
		) {
			const label =
				typeof agent.id === "string" && agent.id
					? `agent "${agent.id}"`
					: `agents[${index}]`;
			errors.push(`${label}.provider must be "openai" or "anthropic"`);
		}
	});

	return errors;
}
