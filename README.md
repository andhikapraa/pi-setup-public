# pi-setup

A portable [Pi](https://pi.dev) setup: oh-my-pi style compaction and commands, coding workflow skills, subagent
definitions, and a curated set of Pi packages, with opt-in extras ("exts") for niche tools.
Pi itself is installed the normal way; this repo installs everything on top of it as a Pi
package, so each machine builds its own native dependencies (macOS arm64 and Linux x64 are tested).

## Install

```bash
curl -fsSL https://pi.dev/install.sh | sh     # or: npm i -g --ignore-scripts @earendil-works/pi-coding-agent
git clone https://github.com/andhikapraa/pi-setup-public ~/.pi/setup
cd ~/.pi/setup && git checkout "$(git describe --tags --abbrev=0)"   # latest release; skip to track main
./setup.sh
```

On a release tag, setup installs the package pinned to that tag, so `pi update` leaves it alone
and your setup changes only when you choose. Without the checkout line you follow `main` and get
every change on the next `pi update`.

In a terminal, setup lists the exts and asks which to enable. To choose without the prompt:

```bash
~/.pi/setup/setup.sh --ext frontend,fallow     # or --ext all, --ext none
```

Earlier versions installed `context-mode` as core. It is now the `context-mode` ext: rerun with
`--ext context-mode,...` to keep it, or `pi remove npm:context-mode` to drop it.

Rerun with a different `--ext` list to add or remove exts; setup remembers the last choice in
`~/.pi/agent/pi-setup.json`. `setup.sh` is safe to rerun. It backs up anything it changes to
`~/.pi/agent/backups/pi-setup-<time>/`, keeps existing config files, and merges settings
instead of replacing them.

**Updating.** On a release, rerunning `setup.sh` tells you when a newer one exists. Upgrade with:

```bash
cd ~/.pi/setup && git fetch --tags && git checkout <new-tag> && ./setup.sh
```

Following `main`: `cd ~/.pi/setup && git pull && ./setup.sh` (or `pi update --extensions` when
only skills or extensions changed). Release notes: [Releases](https://github.com/andhikapraa/pi-setup-public/releases).

## Use with other coding agents

The core skills in `skills/` follow the [Agent Skills](https://agentskills.io) format, so Claude
Code, Codex, Cursor, Antigravity, OpenCode, Gemini CLI, GitHub Copilot, and other Agent Skills
clients can use them without Pi. Install them with the [skills](https://github.com/vercel-labs/skills)
CLI (Node.js required), from your project folder:

```bash
npx skills add andhikapraa/pi-setup-public                          # pick skills and agents interactively
npx skills add andhikapraa/pi-setup-public -a claude-code            # all core skills for Claude Code
npx skills add andhikapraa/pi-setup-public -a codex -a cursor        # several agents at once
npx skills add andhikapraa/pi-setup-public --skill review --skill qa # only some skills
npx skills add andhikapraa/pi-setup-public --list                    # see what's available
```

Add `-g` to install for your user instead of the project. Or copy the folders by hand: each
`skills/<name>/` directory goes into your agent's skills folder, for example `.claude/skills/`
(Claude Code) or `.agents/skills/` (Codex, Cursor, OpenCode, Antigravity, and most others).

Skills that mention a tool you don't have fall back to what your agent offers: a question tool or
a plain question, its own subagents or inline work, its web search instead of Exa. Skills that
need an outside tool say so in their `compatibility` field and in the table under Core below.
`do` uses subagents only when your agent has them; the `scout`, `worker`, and `reviewer`
definitions in `agents/` are for Pi.

The extensions and the skills under `ext/` are written for Pi and are not installed this way.
For `impeccable`, use its own installer outside Pi: `npx skills add pbakaus/impeccable`.

## Core

**Extensions** (`extensions/`):

| Extension | What it does |
|---|---|
| `omp-compaction` | OMP-style `/compact [soft\|remote\|snapcompact] [focus]`, `/handoff [focus]`, `/shake [elide\|images\|thinking]`, and OMP's automatic compaction order. Ported from oh-my-pi 18.1.16 (MIT); see its `UPSTREAM.json`. |
| `btw` | `/btw <question>`: side questions that reuse the main prompt cache and never enter the transcript. Bare `/btw` browses saved ones. |
| `ask-question` | `ask_question` tool: one question with up to three options plus a custom answer. Works in the terminal and in RPC clients such as T3 Code. Adapted from @henryqw/pi-ask-question (MIT), which only ran in the terminal. |
| `retry` | `/retry` resumes a failed or aborted turn; `/regen` reruns the last prompt (asks first if the turn changed files). |
| `git-ai` | Records Pi edits in [git-ai](https://usegitai.com) checkpoints when git-ai is installed. |
| `keyring-env` | Loads keys that tools read from env vars (pi-exa's `EXA_API_KEY`, the firecrawl ext's `FIRECRAWL_API_KEY`, the dokploy ext's `DOKPLOY_INSTANCES`) from the OS keyring into Pi's own process, so they work however Pi is launched. |
| `agents-md` | Adds this setup's `AGENTS.md` (working rules: keep changes small, questions are read-only, ask before external or destructive actions, no secrets in files) to every session. Your own `~/.pi/agent/AGENTS.md` and project `AGENTS.md` files load after it and win where they differ. Disable it with `pi config` if you'd rather not have it. |
| `mcp-adapter-rpc` | Loads pi-mcp-adapter so its project-server approval prompt can't block Pi's startup in RPC mode. Without this, Pi exits with code 0 in projects whose `.mcp.json` has unapproved servers. |

**Skills** (`skills/`): `review`, `qa`, `smart-explore`, `learn-codebase`, `make-plan`,
`prototype`, `file-pr`, `babysit-pr`, `web-research`, `browser-automation`, `writing-for-agents`,
`domain-modeling`, `no-ai-slop`, the planning set (`wayfinder`, `program`, `do`, `project-init`,
`teach`), `explain-visually` for one-concept-per-step walkthroughs, and `html-communication` / `postplan-read` for shareable [Postplan](https://www.npmjs.com/package/postplan) HTML
(anonymous uploads through `npx postplan`, no account needed).

Most skills need nothing beyond Pi and the core packages. These need an outside tool or key,
which setup does not install:

| Skill | Needs | Without it |
|---|---|---|
| `browser-automation` | [agent-browser](https://agent-browser.dev) (`brew install agent-browser` or `npm i -g agent-browser`); [chrome-use](https://github.com/leeguooooo/chrome-use) only for CAPTCHA or your real Chrome session | No browser work |
| `qa`, and `web-perf` (frontend ext) | `browser-automation` and its tools above | `qa` can't drive the app; `web-perf` still runs Lighthouse if the project has it |
| `file-pr`, `babysit-pr` | [GitHub CLI](https://cli.github.com) (`gh`), signed in with `gh auth login` | Can't read or open PRs |
| `web-research` | An Exa API key (see Credentials); uses Context7 and the `firecrawl` ext too when present | Falls back to Context7 and direct reads |

Skills that use an ext (for example `prototype` uses `impeccable` from `frontend`) say so and
work without it.

**Subagents** (`agents/`): `scout` (read-only recon), `worker` (one approved ticket, edits only its
target), and `reviewer` (read-only review) for pi-subagents. The `do` skill dispatches them; they
never spawn further subagents. `config/subagent-config.json` caps a parallel run at 8 tasks, 3 at a
time, and is written only if you have no subagent config yet.

**Packages** (`packages.txt`, pinned): pi-exa, context7, pi-subagents,
pi-mcp-adapter.

## Exts

Each `ext/<name>/` can hold skills, extensions, and a pinned `packages.txt`.

| Ext | What it adds | Needs |
|---|---|---|
| `axon` | [AxonHub](https://github.com/looplj/axonhub) model provider and `/axon-*` commands | Your own AxonHub server and member key |
| `hindsight` | [Hindsight](https://github.com/andhikapraa/pi-hindsight) long-term memory across sessions | A Hindsight server |
| `omp-ui` | [oh-my-pi](https://github.com/can1357/oh-my-pi) style UI: powerline input bar with context gauge, a usage row under each reply (time, tokens, cache, tokens/s), and a `/skill:name` menu anywhere in the prompt. Replaces Pi's default input box | |
| `context-mode` | [context-mode](https://github.com/mksglu/context-mode): `ctx_*` tools that run commands and fetches in a sandbox and return only a summary, a searchable index of large outputs, and a guard that keeps raw `curl`/HTTP output out of the conversation. Adds a short routing note to each turn and keeps one local database per project in `~/.context-mode`. Needs Node.js >= 24.15. Elastic License 2.0 | |
| `frontend` | `impeccable`, `design-taste-frontend` (art direction for landing pages and app screens), `ui-ux-pro-max` (searchable palettes, fonts, styles, and stack rules), Vercel React skills, `web-perf`, and impeccable's post-edit UI check | Python 3 for `ui-ux-pro-max` |
| `3d` | `3dviz-pro-max`: 3D scenes, explainers, and interactive models with Three.js and optional Blender | Python 3; Blender and Playwright optional |
| `cloudflare` | `wrangler` | |
| `google` | `gcloud`, Google developer docs lookup, Google skill finder | |
| `mobile` | `android-cli`, `android-rooted-avd`, `ios-device-qa` | Android SDK / Xcode |
| `video` | `watch`: analyze YouTube or local videos | yt-dlp, ffmpeg |
| `dokploy` | Dokploy infrastructure through the `dokploy` CLI (run via `npx dokploy-kit` if not installed) | A Dokploy instance and API key (see Ext configuration) |
| `fallow` | Fallow codebase analysis for TS/JS (pi-fallow) | |
| `firecrawl` | Firecrawl scraping, crawling, and research-paper search | A Firecrawl API key |
| `trello` | Trello through the trelly CLI and MCP server | |
| `adhd` | [i-have-adhd](https://github.com/ayghri/i-have-adhd): shorter, more scannable replies | |

## Credentials

Nothing secret is stored in this repo or written by `setup.sh`.

- Model providers: run `pi`, then `/login`.
- Exa (web search, core): store the key in the OS keyring; `keyring-env` loads it into Pi. A key
  saved with pi-exa's `/exa-login` or an exported `EXA_API_KEY` also works.
- Axon and Hindsight read their keys from the OS keyring.

```bash
# macOS (login keychain)
security add-generic-password -s exa-api -a "$USER" -w          # Exa API key
security add-generic-password -s omp-axon-api -a "$USER" -w     # Axon member key
security add-generic-password -s hindsight -a "$USER" -w        # Hindsight API key
# Linux (libsecret)
secret-tool store --label "Exa" service exa-api
secret-tool store --label "Axon" service omp-axon account global:default
secret-tool store --label "Hindsight" service hindsight
```

### Ext configuration

- **firecrawl:** store your Firecrawl API key in the keyring item `firecrawl-api-key`;
  `keyring-env` exposes it to Pi as `FIRECRAWL_API_KEY`. macOS:
  `security add-generic-password -s firecrawl-api-key -a "$USER" -w`; Linux:
  `secret-tool store --label "Firecrawl" service firecrawl-api-key`.
- **aihub:** the machine key lives in the keyring item `omp-aihub` (setup prints the command). The
  admin tools (`aihub_keys`, `aihub_create_key`, `aihub_create_project_key`, usage, health) also
  need the LiteLLM master key: add `"masterKeyResolver"` to `~/.pi/agent/aihub-config.json`, e.g.
  `"!security find-generic-password -s litellm-master-key -w"` on macOS or
  `"!secret-tool lookup service litellm-master-key account <user>"` on Linux. Keep it to the
  machines you manage keys from. A new key is stored in the Keychain (and copied to the clipboard)
  on macOS, and in the keyring on Linux; its value is never shown to the model.
- **dokploy:** create a key in Dokploy under Settings → API Keys, then store your instances as one
  JSON array in the keyring item `dokploy-instances`; `keyring-env` exposes it to Pi as
  `DOKPLOY_INSTANCES`. The first entry is the default; name others with `--instance NAME`. For
  `baseUrl`, use your Dokploy URL ending in `/api`.

  ```bash
  # macOS: -w with no value prompts for it; paste the JSON
  security add-generic-password -s dokploy-instances -a "$USER" -w
  # Linux
  secret-tool store --label "Dokploy" service dokploy-instances
  # value: [{"name":"main","baseUrl":"https://dokploy.example.com/api","apiKey":"..."}]
  ```

  Like every key `keyring-env` loads, it is visible to commands Pi runs. Use a key scoped to what
  you want the agent to manage.

- **axon:** setup asks for your AxonHub base URL (or reads `AXON_BASE_URL`). Change it later
  with `/axon-config`. Until a URL is set, the extension only offers `/axon-config`.
- **hindsight:** setup asks for the server URL and an optional global bank, and writes
  `~/.hindsight/config`. See the [pi-hindsight README](https://github.com/andhikapraa/pi-hindsight)
  for the other options.

## omp-compaction's renderer

`/compact snapcompact` draws history onto images with OMP's native renderer. The package's
`postinstall` downloads `@oh-my-pi/pi-natives-<platform>@18.1.16` from npm (sha512-pinned) into
`extensions/omp-compaction/native/`. It's available for macOS arm64 and Linux x64; elsewhere, or
offline, snapcompact reports itself unavailable and the other compaction methods still work.

## Layout

```
extensions/   Core Pi extensions (TypeScript, loaded via jiti)
skills/       Core skills
agents/       pi-subagents agent definitions
ext/          Opt-in exts: skills/, extensions/, packages.txt, ABOUT
config/       Non-secret extension configs copied on first install
packages.txt  Pinned core Pi packages
scripts/      Install helpers
```

Want your own variant? Fork it and set `PI_SETUP_SOURCE=git:github.com/<you>/<fork>` when running `setup.sh`.

## License

MIT for this repository's own code (`LICENSE`). Vendored skills and extensions keep their
upstream licenses; see `THIRD_PARTY.md`.
