# Pairit CLI

A lightweight command line utility for working with Pairit experiment configuration files and media assets. It exposes grouped commands:

- `login` — authenticate with Google OAuth (required for all hosted commands)
- `config lint` — run minimal validation (schema_version, initialPageId, pages)
- `config compile` — normalize a YAML config and emit sibling canonical JSON
- `config upload` — compile and upload a config through the manager service, optionally with per-experiment LLM provider keys
- `config list` — list configs stored via the manager service
- `config delete` — delete a stored config
- `media upload` — upload a binary asset to Cloud Storage via the manager service. It goes in your own folder (`<your user id>/<name>`) and returns a stable public URL. Anyone with the URL can read it
- `media list` — list your media objects (admins see everyone's)
- `media delete` — delete one of your media objects (admins can delete any)
- `data export` — export sessions, events, and chat messages for a config as CSV/JSON/JSONL
- `data audit` — check a test run before launch
- `data delete` — permanently delete all participant data for a config (keeps the config itself)
- `admin add-user` / `admin remove-user` / `admin list-users` — manage the manager allowlist (admin role required)
- `admin activity` — show studies with recent sessions, live group studies first (admin role required)

## Install
   
```bash
bun install
```

You can invoke the CLI directly using Bun:

```bash
bun run src/index.ts --help
```

### Link globally (optional)

```bash
cd apps/manager/cli
bun link
```

This makes `pairit` available globally from the `bin` field in package.json.

## Usage

```bash
pairit login                                       # Authenticate (required first)
# On a remote/headless server, open the printed URL locally and paste back the one-time code

pairit config lint path/to/config.yaml
pairit config compile path/to/config.yaml
pairit config upload configs/simple-survey-basic.yaml --name simple-survey-basic
pairit config upload configs/agent-study.yaml --name agent-study --openai-api-key sk-...
pairit config list
pairit config delete 2f3c4d5e...

pairit media upload assets/video.mp4 --content-type video/mp4
pairit media list --prefix onboarding/
pairit media delete onboarding/intro.mp4

pairit data export <configId>                      # Export as CSV to current dir
pairit data export <configId> --format json        # Export as JSON
pairit data export <configId> --format jsonl       # Export as JSONL
pairit data export <configId> --out ./exports      # Export to specific directory
pairit data delete <configId>                      # Permanently delete all participant data for a config
```

Media is public: anyone with an object's URL can read it, so do not upload sensitive files. `--private` is no longer supported. Uploads go under your own folder, so `media upload intro.mp4 --object onboarding/intro.mp4` stores `<your user id>/onboarding/intro.mp4`. `media list` and `media delete` work only on your own objects. Media uploaded before per-researcher folders keeps its URL, and only an admin can delete it. Allowed content types are image, audio, video, font, PDF, JSON, plain text, CSV, and WebVTT. Other files are stored as downloads (`application/octet-stream`). Files above 5 MiB use a signed upload, up to 500 MiB.

### Example

```bash
# Point at local manager (published CLI defaults to production)
export PAIRIT_API_URL=http://localhost:3002

bun run apps/manager/cli/src/index.ts config upload configs/simple-survey-basic.yaml --name simple-survey-basic
bun run apps/manager/cli/src/index.ts config upload configs/agent-study.yaml --name agent-study --openai-api-key sk-...
bun run apps/manager/cli/src/index.ts config list
bun run apps/manager/cli/src/index.ts config delete 2f3c4d5e... --force

bun run apps/manager/cli/src/index.ts media upload assets/logo.png
bun run apps/manager/cli/src/index.ts media list
bun run apps/manager/cli/src/index.ts media delete onboarding/logo.png --force
```

`config compile` writes `configs/simple-survey-basic.json` next to the source YAML. `config upload` creates or updates a config by name (`--name`, else the YAML `name:` field, else the file name). The server assigns the config id (`<name>-<10 random chars>`) on the first upload, and later uploads under the same name add revisions. `--config-id` updates an existing config by id. See `config history` for past revisions.

## Manager allowlist (admin)

Manager sign-ins are gated on a Mongo allowlist. Anyone who isn't on it lands on `/access-denied` after Google sign-in. Use these commands to manage who can sign in. The calling CLI user must be an admin.

```bash
pairit admin list-users                            # Show everyone on the allowlist
pairit admin add-user alice@example.com            # Add as researcher
pairit admin add-user bob@example.com --admin      # Add as admin (can manage the allowlist)
pairit admin remove-user alice@example.com         # Remove and revoke their sessions
pairit admin remove-user alice@example.com --force # Skip confirmation prompt
```

Notes:
- Bootstrap: `MANAGER_BOOTSTRAP_ADMIN_EMAIL` is seeded as admin on every manager boot. Set it before the first deploy or you'll have no admins.
- Day-1 migration: on first boot, existing config owners are backfilled as researchers (not the entire user collection, which is shared with lab participants).
- Self-removal is blocked.
- The rejection page contact is set by `MANAGER_ADMIN_CONTACT_EMAIL` (defaults to `harang@pairium.ai`).

## Activity (admin)

See what is running before you deploy production. Don't deploy while a group study is live.

```bash
pairit admin activity                  # studies with sessions in the last 24 h
pairit admin activity --since 7d       # look further back (30m, 2h, 7d, 1w)
pairit admin activity --json           # the raw report
pairit admin activity --fail-if-live   # exit 2 if a group study is live, for scripts
pairit --env staging admin activity    # staging
```

```
1 group study is live. Don't deploy production.
  omh-test (owner@example.com): 3 active (2 in a group, 1 solo), 1 waiting in matchmaking

  STUDY     OWNER              ACTIVE (GROUP/SOLO)  WAITING  TODAY  TOTAL  FLAGS
● omh-test  owner@example.com  3 (2/1)              1        5      127    group,chat,live-workspace,agents
  survey-a  r@example.com      1 (0/1)              0        9      40     html
```

- **Active**: sessions that have not finished, changed in the last 15 minutes, and started in the last 12 hours. **Group** sessions have been matched into a group; **solo** ones have not.
- Older sessions that still change are listed under "Not counted". This is usually a browser tab left open on a page whose `html` component saves on a timer.
- **Waiting**: active sessions on a page with a `matchmaking` component that have not been matched yet.
- **Today**: sessions started in the last 24 hours. **Total**: all sessions of the config.
- **Flags**: `group` (the config has a matchmaking pool or component), then the features it uses: `chat`, `live-workspace`, `html`, `agents`.
- A group study is **live** when it has any active session. Live group studies come first and are marked `●`.

`scripts/deploy.sh production` runs `admin activity --fail-if-live` and stops if a group study is live. The manager endpoint is `GET /admin/activity` (optional `since`, an ISO date).

## Per-experiment LLM credentials

If your config uses AI agents, attach provider credentials when uploading:

```bash
pairit config upload path/to/config.yaml --name my-exp --openai-api-key-env OPENAI_API_KEY
pairit config upload path/to/config.yaml --name my-exp --anthropic-api-key-env ANTHROPIC_API_KEY
pairit config upload path/to/config.yaml --name my-exp --anthropic-api-key-env GATEWAY_KEY --anthropic-base-url https://gateway.example.edu/v1 --anthropic-auth-mode bearer
pairit config upload path/to/config.yaml --name my-exp --openai-api-key-env GATEWAY_KEY --openai-base-url https://openrouter.ai/api/v1
```

Notes:
- Keys are stored per config, encrypted at rest by the manager server.
- Custom endpoints (`--openai-base-url`, `--openai-api-mode`, `--anthropic-base-url`, `--anthropic-auth-mode`) are stored per config alongside credentials and cleared with `--clear-openai-base-url` / `--clear-anthropic-base-url`.
- Re-uploading the same `configId` without a new key or endpoint keeps the previously stored values for that config.
- Custom OpenAI-compatible endpoints default to Chat Completions (`--openai-api-mode chat`); Anthropic-compatible endpoints default to `x-api-key` (`--anthropic-auth-mode x-api-key`) and support `--anthropic-auth-mode bearer`.
- That means billing continues on the experimenter's previously uploaded key, not on a shared platform key.
- If an agent uses `gpt-*` and the config has no OpenAI key, the run fails.
- If an agent uses `claude*` and the config has no Anthropic key, the run fails.
- There is no global platform-key fallback for experiment agent execution.

`data export` creates three files in the output directory:
- `{configId}-sessions.{format}` — session ID, user_state fields (flattened), timestamps, status
- `{configId}-events.{format}` — session ID, event type, component info, payload, timestamps
- `{configId}-chat-messages.{format}` — group ID, session ID, sender, content, timestamps

All hosted commands require the manager service to be reachable. By default the CLI talks to production (`https://pairit-api.pairium.ai`). Add `--env staging` to use staging; each environment keeps its own saved login.

```bash
pairit --env staging login
```

Override via shell environment variables when needed:

- `PAIRIT_ENV` — `production` (default) or `staging`, same as `--env`
- `PAIRIT_API_URL` — manager base URL. Use `http://localhost:3002` for local dev.
- `PAIRIT_LAB_URL` — lab base URL used to print the survey link after `config upload`
- `PAIRIT_CREDENTIALS_BACKEND` — `keychain` (default when available) or `file`
- `PAIRIT_MAX_INLINE_MEDIA_BYTES` — switch to signed-URL upload above this size (default 5 MiB)

```bash
PAIRIT_API_URL=http://localhost:3002 pairit config list
```

## Development

```bash
cd apps/manager/cli
bun run dev
bun run lint
```

`dev` runs in watch mode. `lint` type-checks the TypeScript sources.

