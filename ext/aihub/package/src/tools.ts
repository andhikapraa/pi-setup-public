import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";
import {
  type ActivityGroup,
  type ActivityResponse,
  AiHubHttpError,
  api,
  copyToClipboard,
  formatActivity,
  formatHealth,
  formatKey,
  type HealthResponse,
  KEYRING,
  type KeySummary,
  masterKey,
  personalKey,
  PROJECT_KEY_PREFIX,
  PROJECT_SLUG_PATTERN,
  summarizeKey,
  writeKeychain,
} from "./admin.ts";

type Ctx = Parameters<Parameters<ExtensionAPI["registerCommand"]>[1]["handler"]>[1];

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const text = (t: string, details: unknown = undefined) => ({ content: [{ type: "text" as const, text: t }], details });

/** Ask before admin writes when a UI exists; headless runs rely on Pi's own tool approval. */
async function confirmWrite(ctx: { hasUI?: boolean; ui?: { confirm(title: string, message: string): Promise<boolean> } } | undefined, title: string, message: string): Promise<boolean> {
  if (!ctx?.hasUI || !ctx.ui) return true;
  return ctx.ui.confirm(title, message);
}

interface KeyListResponse { keys?: Array<Record<string, unknown> | string> }

async function listKeys(rootUrl: string, signal?: AbortSignal): Promise<KeySummary[]> {
  const data = await api<KeyListResponse>(rootUrl, await masterKey(), "GET", "/key/list", {
    query: { return_full_object: "true", size: "100" },
    signal,
  });
  // summarizeKey copies named fields only; the raw `api_key` and `token` never reach the model.
  return (data.keys ?? []).filter((k): k is Record<string, unknown> => typeof k === "object" && k !== null).map(summarizeKey);
}

/** Resolve a key by alias to its 64-char hash, which LiteLLM accepts in place of the secret. */
async function tokenHashForAlias(rootUrl: string, alias: string, signal?: AbortSignal): Promise<string> {
  const matches = (await listKeys(rootUrl, signal)).filter((k) => k.alias === alias);
  if (matches.length === 0) throw new Error(`No AI Hub key with alias "${alias}"`);
  if (matches.length > 1) throw new Error(`${matches.length} AI Hub keys share the alias "${alias}"; rename one first`);
  if (!matches[0].tokenHash) throw new Error(`AI Hub did not return an id for "${alias}"`);
  return matches[0].tokenHash;
}

const DURATION = /^\d+[smhd]$|^\d+mo$/;
const KeyLimits = {
  models: Type.Optional(Type.Array(Type.String(), { description: "Allowed model aliases. Omit or [] for all models." })),
  maxBudget: Type.Optional(Type.Number({ minimum: 0, description: "Budget in USD." })),
  budgetDuration: Type.Optional(Type.String({ description: "Budget reset period, e.g. 1d, 7d, 30d." })),
  rpmLimit: Type.Optional(Type.Integer({ minimum: 1 })),
  tpmLimit: Type.Optional(Type.Integer({ minimum: 1 })),
};

function limitsBody(p: { models?: string[]; maxBudget?: number; budgetDuration?: string; rpmLimit?: number; tpmLimit?: number }) {
  if (p.budgetDuration && !DURATION.test(p.budgetDuration)) throw new Error(`budgetDuration "${p.budgetDuration}" must look like 1d, 7d, 30d or 1mo`);
  return {
    ...(p.models !== undefined ? { models: p.models } : {}),
    ...(p.maxBudget !== undefined ? { max_budget: p.maxBudget } : {}),
    ...(p.budgetDuration !== undefined ? { budget_duration: p.budgetDuration } : {}),
    ...(p.rpmLimit !== undefined ? { rpm_limit: p.rpmLimit } : {}),
    ...(p.tpmLimit !== undefined ? { tpm_limit: p.tpmLimit } : {}),
  };
}

function describeLimits(body: ReturnType<typeof limitsBody>): string {
  const parts = [
    body.models ? `models: ${body.models.length ? body.models.join(", ") : "all"}` : "",
    body.max_budget !== undefined ? `budget $${body.max_budget}${body.budget_duration ? `/${body.budget_duration}` : ""}` : "",
    body.rpm_limit ? `rpm ${body.rpm_limit}` : "",
    body.tpm_limit ? `tpm ${body.tpm_limit}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "all models, no limits";
}

/** Write .pi/aihub-config.json in the project so that key is used for this project only. */
function writeProjectConfig(cwd: string, service: string): string {
  const dir = path.join(cwd, ".pi");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "aihub-config.json");
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify({ keychainService: service }, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
  return file;
}

export function registerAiHubTools(pi: ExtensionAPI, rootUrl: string): void {
  const usage = async (signal?: AbortSignal, cwd?: string) => {
    const data = await api<{ info?: Record<string, unknown> }>(rootUrl, await personalKey(cwd), "GET", "/key/info", { signal });
    return summarizeKey(data.info ?? {});
  };

  pi.registerTool({
    name: "aihub_usage",
    label: "AI Hub Usage",
    description: "Read spend, budget and limits of the AI Hub key this Pi session uses. Needs no admin rights.",
    annotations: { readOnlyHint: true, openWorldHint: true },
    parameters: Type.Object({}),
    async execute(_id, _params, signal, _onUpdate, ctx) {
      const key = await usage(signal, (ctx as { cwd?: string } | undefined)?.cwd);
      return text(formatKey(key), key);
    },
  });

  const ActivityParams = Type.Object({
    days: Type.Optional(Type.Integer({ minimum: 1, maximum: 90, description: "Look back this many days, including today. Default 7." })),
    groupBy: Type.Optional(Type.Union([Type.Literal("models"), Type.Literal("api_keys"), Type.Literal("providers")], { description: "Default models." })),
  });
  const activity = async (p: Static<typeof ActivityParams>, signal?: AbortSignal) => {
    const days = p.days ?? 7;
    const groupBy: ActivityGroup = p.groupBy ?? "models";
    const data = await api<ActivityResponse>(rootUrl, await masterKey(), "GET", "/user/daily/activity", {
      query: { start_date: daysAgo(days - 1), end_date: today(), page_size: "100" },
      signal,
    });
    const aliases = new Map<string, string>();
    if (groupBy === "api_keys") for (const k of await listKeys(rootUrl, signal)) if (k.tokenHash && k.alias) aliases.set(k.tokenHash, k.alias);
    return formatActivity(data, groupBy, aliases);
  };

  pi.registerTool({
    name: "aihub_activity",
    label: "AI Hub Activity",
    description: "Daily AI Hub usage across all keys: requests, failures, tokens, cost and latency, grouped by model, key or provider. Uses the LiteLLM master key.",
    annotations: { readOnlyHint: true, openWorldHint: true },
    parameters: ActivityParams,
    async execute(_id, params, signal) {
      return text(await activity(params as Static<typeof ActivityParams>, signal));
    },
  });

  const health = async (signal?: AbortSignal) =>
    // /health makes a live call to every deployment; 23 deployments took ~27s on 2026-12-08.
    formatHealth(await api<HealthResponse>(rootUrl, await masterKey(), "GET", "/health", { signal, timeoutMs: 120_000 }));

  pi.registerTool({
    name: "aihub_health",
    label: "AI Hub Health",
    description: "Check every AI Hub deployment (each model on mac-mini and contabo) with a live test call. Uses the LiteLLM master key and takes up to a minute.",
    annotations: { readOnlyHint: true, openWorldHint: true },
    parameters: Type.Object({}),
    async execute(_id, _params, signal) {
      return text(await health(signal));
    },
  });

  const KeysParams = Type.Object({ alias: Type.Optional(Type.String({ description: "Show only this key." })) });
  pi.registerTool({
    name: "aihub_keys",
    label: "AI Hub Keys",
    description: "List AI Hub keys with spend, budget, allowed models and limits. Never returns key values. Uses the LiteLLM master key.",
    annotations: { readOnlyHint: true, openWorldHint: true },
    parameters: KeysParams,
    async execute(_id, params, signal) {
      const p = params as Static<typeof KeysParams>;
      const keys = (await listKeys(rootUrl, signal)).filter((k) => !p.alias || k.alias === p.alias);
      if (keys.length === 0) return text(p.alias ? `No key with alias "${p.alias}".` : "No keys.");
      // Hash prefix only: enough to tell keys apart, useless as a credential.
      const safe = keys.map(({ tokenHash, ...rest }) => ({ ...rest, id: tokenHash?.slice(0, 8) ?? null }));
      return text(keys.map(formatKey).join("\n\n"), safe);
    },
  });

  const CreateParams = Type.Object({
    alias: Type.String({ minLength: 1, description: "Unique name, e.g. project:kemenhut-ifns." }),
    keychainService: Type.Optional(Type.String({ description: "Also store the key under this service in the macOS Keychain or the Linux keyring." })),
    ...KeyLimits,
  });
  const createKey = async (p: Static<typeof CreateParams>, ctx: Ctx | undefined, signal?: AbortSignal) => {
    const body = { key_alias: p.alias, ...limitsBody(p), metadata: { created_by: "pi-aihub-ext" } };
    if ((await listKeys(rootUrl, signal)).some((k) => k.alias === p.alias)) throw new Error(`A key with alias "${p.alias}" already exists`);
    if (!await confirmWrite(ctx, "Create AI Hub key?", `${p.alias}: ${describeLimits(body)}`)) return { created: false, message: "Cancelled." };
    const created = await api<{ key?: string; token?: string }>(rootUrl, await masterKey(), "POST", "/key/generate", { body, signal });
    if (!created.key) throw new Error("AI Hub created the key but returned no value");
    let stored: string | null = null;
    if (p.keychainService) { await writeKeychain(p.keychainService, created.key); stored = p.keychainService; }
    // macOS only: a Linux clipboard manager would keep the key in its history.
    let copied = false;
    try { await copyToClipboard(created.key); copied = true; } catch { /* reported below */ }
    if (!stored && !copied) {
      // The value is unrecoverable once this call returns, so never lose it silently.
      const fallback = `omp-aihub-key-${p.alias.replace(/[^a-z0-9-]+/gi, "-")}`;
      try { await writeKeychain(fallback, created.key); stored = fallback; } catch {
        return { created: true, message: `Key ${p.alias} was created but could not be delivered (no clipboard or ${KEYRING} here). Block it with aihub_update_key blocked=true and create it again where a ${KEYRING} works.` };
      }
    }
    const where = [copied ? "copied to the clipboard" : "", stored ? `stored in ${KEYRING} service ${stored}` : ""].filter(Boolean).join(" and ");
    return { created: true, message: `Key ${p.alias} created (${describeLimits(body)}) and ${where}. The value is shown only once; AI Hub keeps a hash.` };
  };

  pi.registerTool({
    name: "aihub_create_key",
    label: "Create AI Hub Key",
    description: "Create an AI Hub key, optionally limited to some models with a USD budget and rate limits. The value is never returned: on macOS it goes to the clipboard (and the Keychain when keychainService is given); on Linux to the keyring under keychainService, else omp-aihub-key-<alias>. Uses the LiteLLM master key.",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    parameters: CreateParams,
    async execute(_id, params, signal, _onUpdate, ctx) {
      const result = await createKey(params as Static<typeof CreateParams>, ctx as Ctx | undefined, signal);
      return text(result.message, { created: result.created });
    },
  });

  const ProjectParams = Type.Object({
    slug: Type.String({ pattern: PROJECT_SLUG_PATTERN.source, description: "Project slug, e.g. kemenhut-ifns. Key alias becomes project:<slug>." }),
    ...KeyLimits,
  });
  pi.registerTool({
    name: "aihub_create_project_key",
    label: "Create AI Hub Project Key",
    description: "Create an AI Hub key named project:<slug>, store it in the macOS Keychain or Linux keyring, and write .pi/aihub-config.json in the current project so Pi uses it there. Uses the LiteLLM master key.",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    parameters: ProjectParams,
    async execute(_id, params, signal, _onUpdate, ctx) {
      const p = params as Static<typeof ProjectParams>;
      const service = `${PROJECT_KEY_PREFIX}${p.slug}`;
      const result = await createKey({ ...p, alias: `project:${p.slug}`, keychainService: service }, ctx as Ctx | undefined, signal);
      if (!result.created) return text(result.message, { created: false });
      const cwd = (ctx as { cwd?: string } | undefined)?.cwd ?? process.cwd();
      const file = writeProjectConfig(cwd, service);
      return text(`${result.message} Project config written to ${file}; reload Pi in this project to use it.`, { created: true, keychainService: service, projectConfig: file });
    },
  });

  const UpdateParams = Type.Object({
    alias: Type.String({ minLength: 1 }),
    blocked: Type.Optional(Type.Boolean({ description: "true blocks the key, false unblocks it." })),
    ...KeyLimits,
  });
  pi.registerTool({
    name: "aihub_update_key",
    label: "Update AI Hub Key",
    description: "Change allowed models, USD budget, rate limits of an AI Hub key, or block/unblock it. Uses the LiteLLM master key.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    parameters: UpdateParams,
    async execute(_id, params, signal, _onUpdate, ctx) {
      const p = params as Static<typeof UpdateParams>;
      const limits = limitsBody(p);
      if (Object.keys(limits).length === 0 && p.blocked === undefined) throw new Error("Nothing to change");
      const hash = await tokenHashForAlias(rootUrl, p.alias, signal);
      const change = [describeLimits(limits), p.blocked === undefined ? "" : p.blocked ? "BLOCK" : "unblock"].filter((s) => s && s !== "all models, no limits").join(", ");
      if (!await confirmWrite(ctx as Ctx | undefined, "Update AI Hub key?", `${p.alias}: ${change || describeLimits(limits)}`)) return text("Cancelled.");
      const key = await masterKey();
      if (Object.keys(limits).length) await api(rootUrl, key, "POST", "/key/update", { body: { key: hash, ...limits }, signal });
      if (p.blocked !== undefined) await api(rootUrl, key, "POST", p.blocked ? "/key/block" : "/key/unblock", { body: { key: hash }, signal });
      const info = await api<{ info?: Record<string, unknown> }>(rootUrl, key, "GET", "/key/info", { query: { key: hash }, signal });
      const summary = summarizeKey(info.info ?? {});
      return text(`Updated.\n${formatKey(summary)}`, { ...summary, tokenHash: undefined });
    },
  });

  pi.registerCommand("aihub-usage", {
    description: "Show spend and budget of the AI Hub key in use",
    handler: async (_args, ctx) => notify(ctx, () => usage(undefined, ctx.cwd).then(formatKey)),
  });
  pi.registerCommand("aihub-activity", {
    description: "Show AI Hub usage for the last 7 days (args: days, then models|api_keys|providers)",
    handler: async (args, ctx) => {
      const [daysArg, groupArg] = (args ?? "").trim().split(/\s+/);
      const groupBy = (["models", "api_keys", "providers"] as const).find((g) => g === groupArg);
      await notify(ctx, () => activity({ days: Number(daysArg) || undefined, groupBy }));
    },
  });
  pi.registerCommand("aihub-health", {
    description: "Test every AI Hub deployment",
    handler: async (_args, ctx) => notify(ctx, () => health()),
  });
}

async function notify(ctx: Ctx, run: () => Promise<string>): Promise<void> {
  try {
    const message = await run();
    if (ctx.hasUI) ctx.ui.notify(message, "info"); else console.log(message);
  } catch (error) {
    const message = error instanceof AiHubHttpError || error instanceof Error ? error.message : String(error);
    if (ctx.hasUI) ctx.ui.notify(message, "error"); else console.error(message);
  }
}
