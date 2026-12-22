import { spawn } from "node:child_process";
import { apiKeyResolver, masterKeyResolver } from "./config.ts";

export const PROJECT_KEY_PREFIX = "omp-aihub-project-";
export const PROJECT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const TIMEOUT_MS = 20_000;

function run(command: string, args: string[], input?: string, env?: NodeJS.ProcessEnv): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"], env: env ?? process.env });
    let stdout = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.once("error", reject);
    child.once("close", (code) => resolve({ code: code ?? 1, stdout }));
    if (input !== undefined) child.stdin!.end(input, "utf8");
  });
}

/** Resolve a models.json-style resolver: `!command` runs through the shell, otherwise an env var. */
export async function resolveSecret(resolver: string | undefined): Promise<string | undefined> {
  if (!resolver) return undefined;
  if (resolver.startsWith("!")) {
    const { code, stdout } = await run("/bin/sh", ["-c", resolver.slice(1)]);
    const value = stdout.trim();
    return code === 0 && value ? value : undefined;
  }
  return process.env[resolver.replace(/^\$/, "")]?.trim() || undefined;
}

/** "Keychain" on macOS, "keyring" (libsecret) on Linux: where keys created here are stored. */
export const KEYRING = process.platform === "darwin" ? "Keychain" : "keyring";

// An SSH session has no D-Bus address; the user's session bus still answers at the standard path.
const dbusAddress = () => process.env.DBUS_SESSION_BUS_ADDRESS || `unix:path=/run/user/${process.getuid?.() ?? 1000}/bus`;

/** Upsert into the macOS Keychain or the Linux keyring; the secret goes through stdin, never the process list. */
export async function writeKeychain(service: string, secret: string): Promise<void> {
  const account = process.env.USER ?? "pi";
  if (process.platform === "darwin") {
    const quote = (v: string) => `"${v.replace(/["\\]/g, (c) => `\\${c}`)}"`;
    const { code } = await run("/usr/bin/security", ["-i"], `add-generic-password -U -s ${quote(service)} -a ${quote(account)} -w ${quote(secret)}\n`);
    if (code !== 0) throw new Error(`Could not store the key in Keychain service ${service}`);
    return;
  }
  if (process.platform !== "linux") throw new Error("Key storage needs the macOS Keychain or a Linux keyring (secret-tool)");
  const { code } = await run("secret-tool", ["store", "--label", `AI Hub ${service}`, "service", service, "account", account], secret, { ...process.env, DBUS_SESSION_BUS_ADDRESS: dbusAddress() });
  if (code !== 0) throw new Error(`Could not store the key in keyring service ${service} (secret-tool)`);
}

export async function copyToClipboard(secret: string): Promise<void> {
  if (process.platform !== "darwin") throw new Error("Clipboard delivery requires macOS /usr/bin/pbcopy");
  const { code } = await run("/usr/bin/pbcopy", [], secret);
  if (code !== 0) throw new Error("pbcopy failed");
}

/** The key Pi uses here: AIHUB_API_KEY, else the project key, else the machine key. */
export async function personalKey(cwd?: string): Promise<string> {
  const key = await resolveSecret(apiKeyResolver(cwd));
  if (!key) throw new Error("AI Hub key not found: set apiKeyResolver in ~/.pi/agent/aihub-config.json or AIHUB_API_KEY");
  return key;
}

export async function masterKey(): Promise<string> {
  const key = await resolveSecret(masterKeyResolver());
  if (!key) throw new Error("Admin action needs masterKeyResolver in ~/.pi/agent/aihub-config.json (the LiteLLM master key)");
  return key;
}

export class AiHubHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "AiHubHttpError";
  }
}

export async function api<T>(
  rootUrl: string,
  key: string,
  method: "GET" | "POST",
  path: string,
  options: { query?: Record<string, string | undefined>; body?: unknown; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<T> {
  if (!rootUrl) throw new Error("AI Hub base URL is not configured (baseUrl in ~/.pi/agent/aihub-config.json or AIHUB_BASE_URL)");
  const url = new URL(path, rootUrl);
  for (const [name, value] of Object.entries(options.query ?? {})) if (value !== undefined) url.searchParams.set(name, value);
  const timeout = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS);
  const response = await fetch(url, {
    method,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${key}`,
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  });
  const text = await response.text();
  if (!response.ok) {
    let detail = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string }; detail?: unknown };
      detail = parsed.error?.message ?? (typeof parsed.detail === "string" ? parsed.detail : JSON.stringify(parsed.detail ?? parsed)).slice(0, 300);
    } catch { /* keep raw text */ }
    throw new AiHubHttpError(response.status, `AI Hub ${method} ${url.pathname} failed with HTTP ${response.status}: ${detail}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

/** Fields of a LiteLLM key that are safe to show. Never includes the key itself. */
export interface KeySummary {
  alias: string | null;
  keyName: string | null;
  tokenHash: string | null;
  spend: number;
  maxBudget: number | null;
  budgetDuration: string | null;
  budgetResetAt: string | null;
  models: string[];
  rpmLimit: number | null;
  tpmLimit: number | null;
  expires: string | null;
  blocked: boolean;
  createdAt: string | null;
}

export function summarizeKey(info: Record<string, unknown>): KeySummary {
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    alias: str(info.key_alias),
    keyName: str(info.key_name),
    tokenHash: str(info.token),
    spend: num(info.spend) ?? 0,
    maxBudget: num(info.max_budget),
    budgetDuration: str(info.budget_duration),
    budgetResetAt: str(info.budget_reset_at),
    models: Array.isArray(info.models) ? info.models.filter((m): m is string => typeof m === "string") : [],
    rpmLimit: num(info.rpm_limit),
    tpmLimit: num(info.tpm_limit),
    expires: str(info.expires),
    blocked: info.blocked === true,
    createdAt: str(info.created_at),
  };
}

const usd = (value: number) => `$${value.toFixed(value < 1 ? 4 : 2)}`;

export function formatKey(k: KeySummary): string {
  const lines = [
    `Key ${k.alias ?? "(no alias)"}${k.keyName ? ` (${k.keyName})` : ""}${k.blocked ? " [BLOCKED]" : ""}`,
    `  spend: ${usd(k.spend)}${k.maxBudget !== null ? ` of ${usd(k.maxBudget)}${k.budgetDuration ? ` per ${k.budgetDuration}` : ""}` : " (no budget)"}`,
    `  models: ${k.models.length ? k.models.join(", ") : "all"}`,
  ];
  if (k.budgetResetAt) lines.push(`  budget resets: ${k.budgetResetAt}`);
  if (k.rpmLimit !== null || k.tpmLimit !== null) lines.push(`  limits: rpm ${k.rpmLimit ?? "-"}, tpm ${k.tpmLimit ?? "-"}`);
  if (k.expires) lines.push(`  expires: ${k.expires}`);
  if (k.createdAt) lines.push(`  created: ${k.createdAt.slice(0, 10)}`);
  return lines.join("\n");
}

interface ActivityMetrics {
  spend?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cache_read_input_tokens?: number;
  api_requests?: number;
  successful_requests?: number;
  failed_requests?: number;
  total_response_time_ms?: number;
  timed_requests?: number;
}

interface ActivityDay {
  date: string;
  metrics: ActivityMetrics;
  breakdown?: Record<string, Record<string, { metrics?: ActivityMetrics; metadata?: Record<string, unknown> }>>;
}

export interface ActivityResponse {
  results?: ActivityDay[];
  metadata?: { total_spend?: number; total_tokens?: number; total_api_requests?: number; total_successful_requests?: number };
}

/** `models` reads LiteLLM's model_groups, which are the aliases Pi uses, not upstream names. */
export type ActivityGroup = "models" | "api_keys" | "providers";
const BREAKDOWN_FIELD: Record<ActivityGroup, string> = { models: "model_groups", api_keys: "api_keys", providers: "providers" };

/** Synthetic key ids LiteLLM uses for its own health checks and master-key calls. */
function keyLabel(id: string, alias: unknown, aliases: ReadonlyMap<string, string>): string {
  if (aliases.has(id)) return aliases.get(id)!;
  if (typeof alias === "string" && alias) return alias;
  if (id === "litellm-internal-health-check") return "(health checks)";
  if (id === "litellm_proxy_master_key") return "(master key)";
  return `${id.slice(0, 8)}…`;
}

const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));

export function formatActivity(data: ActivityResponse, groupBy: ActivityGroup, keyAliases: ReadonlyMap<string, string>): string {
  const days = data.results ?? [];
  const totals = { spend: 0, total_tokens: 0, api_requests: 0, failed_requests: 0, cache_read_input_tokens: 0, total_response_time_ms: 0, timed_requests: 0 };
  const groups = new Map<string, { spend: number; tokens: number; requests: number; failed: number }>();
  for (const day of days) {
    for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += day.metrics?.[k] ?? 0;
    for (const [name, entry] of Object.entries(day.breakdown?.[BREAKDOWN_FIELD[groupBy]] ?? {})) {
      const label = groupBy === "api_keys" ? keyLabel(name, entry.metadata?.key_alias, keyAliases) : name;
      const g = groups.get(label) ?? { spend: 0, tokens: 0, requests: 0, failed: 0 };
      g.spend += entry.metrics?.spend ?? 0;
      g.tokens += entry.metrics?.total_tokens ?? 0;
      g.requests += entry.metrics?.api_requests ?? 0;
      g.failed += entry.metrics?.failed_requests ?? 0;
      groups.set(label, g);
    }
  }
  const avgMs = totals.timed_requests ? Math.round(totals.total_response_time_ms / totals.timed_requests) : 0;
  const lines = [
    `${days.length} day(s): ${totals.api_requests} requests (${totals.failed_requests} failed), ${compact(totals.total_tokens)} tokens, ${usd(totals.spend)}${avgMs ? `, avg ${(avgMs / 1000).toFixed(1)}s` : ""}${totals.cache_read_input_tokens ? `, ${compact(totals.cache_read_input_tokens)} cached input tokens` : ""}`,
  ];
  const sorted = [...groups.entries()].sort((a, b) => b[1].spend - a[1].spend || b[1].requests - a[1].requests);
  if (sorted.length) {
    lines.push(`By ${groupBy === "api_keys" ? "key" : groupBy === "models" ? "model" : "provider"}:`);
    for (const [name, g] of sorted.slice(0, 15)) {
      lines.push(`  ${name}: ${g.requests} req${g.failed ? ` (${g.failed} failed)` : ""}, ${compact(g.tokens)} tok, ${usd(g.spend)}`);
    }
    if (sorted.length > 15) lines.push(`  … ${sorted.length - 15} more`);
  }
  return lines.join("\n");
}

export interface HealthResponse {
  healthy_endpoints?: Array<{ model?: string; api_base?: string }>;
  unhealthy_endpoints?: Array<{ model?: string; api_base?: string; error?: unknown }>;
  healthy_count?: number;
  unhealthy_count?: number;
}

/** Upstreams are shown by host; LiteLLM's api_base carries the scheme and port. */
function upstreamName(apiBase: string | undefined): string {
  if (!apiBase) return "?";
  try { return new URL(apiBase).host; } catch { return apiBase; }
}

export function formatHealth(data: HealthResponse): string {
  const lines = [`${data.healthy_count ?? 0} healthy, ${data.unhealthy_count ?? 0} unhealthy deployment(s)`];
  for (const e of data.unhealthy_endpoints ?? []) {
    const error = typeof e.error === "string" ? e.error : JSON.stringify(e.error ?? "");
    lines.push(`  DOWN ${e.model ?? "?"} via ${upstreamName(e.api_base)}: ${error.split("\n")[0].slice(0, 160)}`);
  }
  const byUpstream = new Map<string, number>();
  for (const e of data.healthy_endpoints ?? []) byUpstream.set(upstreamName(e.api_base), (byUpstream.get(upstreamName(e.api_base)) ?? 0) + 1);
  if (byUpstream.size) lines.push(`  healthy by upstream: ${[...byUpstream.entries()].map(([n, c]) => `${n} ${c}`).join(", ")}`);
  return lines.join("\n");
}
