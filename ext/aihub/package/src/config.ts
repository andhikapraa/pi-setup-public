import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Settings come from, in order: AIHUB_BASE_URL / AIHUB_API_KEY, the nearest project
 * `.pi/aihub-config.json` (key only), then `~/.pi/agent/aihub-config.json` written by setup.
 * `apiKeyResolver` follows models.json syntax: a leading `!command`, or an environment variable name.
 * No secret is ever stored in these files.
 */
export interface AiHubConfig {
  baseUrl?: string;
  apiKeyResolver?: string;
  masterKeyResolver?: string;
}

const AGENT_DIR = process.env.PI_CODING_AGENT_DIR?.trim() || path.join(process.env.HOME ?? "", ".pi", "agent");
const SERVICE_PATTERN = /^[A-Za-z0-9._:-]+$/;
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

export function globalConfig(): AiHubConfig {
  const c = readJson(path.join(AGENT_DIR, "aihub-config.json")) ?? {};
  return { baseUrl: str(c.baseUrl), apiKeyResolver: str(c.apiKeyResolver), masterKeyResolver: str(c.masterKeyResolver) };
}

/** Root URL without /v1; empty when nothing is configured. */
export function rootUrl(): string {
  return (process.env.AIHUB_BASE_URL?.trim() || globalConfig().baseUrl || "").replace(/\/+$/, "").replace(/\/v1$/, "");
}

/** Keychain (macOS) or keyring (Linux) service from the nearest project `.pi/aihub-config.json`, written by aihub_create_project_key. */
export function projectKeychainService(start = process.cwd()): string | undefined {
  for (let dir = start; ; dir = path.dirname(dir)) {
    const service = str(readJson(path.join(dir, ".pi", "aihub-config.json"))?.keychainService);
    if (service && SERVICE_PATTERN.test(service)) return service;
    if (path.dirname(dir) === dir) return undefined;
  }
}

/** Reads `service` back from the macOS Keychain or the Linux keyring, in models.json resolver syntax. */
const keyringCommand = (service: string) => process.platform === "darwin"
  ? `!security find-generic-password -s ${service} -w`
  // An SSH session has no D-Bus address; the user's session bus still answers at the standard path.
  : `!DBUS_SESSION_BUS_ADDRESS="\${DBUS_SESSION_BUS_ADDRESS:-unix:path=/run/user/$(id -u)/bus}" secret-tool lookup service ${service} account "$USER"`;

/** Resolver for the provider key, in models.json syntax. */
export function apiKeyResolver(cwd?: string): string | undefined {
  if (process.env.AIHUB_API_KEY?.trim()) return "$AIHUB_API_KEY";
  const project = projectKeychainService(cwd);
  if (project && (process.platform === "darwin" || process.platform === "linux")) return keyringCommand(project);
  return globalConfig().apiKeyResolver;
}

/** Resolver for the LiteLLM master key; admin tools only. */
export function masterKeyResolver(): string | undefined {
  return globalConfig().masterKeyResolver;
}

export function describeResolver(resolver: string | undefined): string {
  if (!resolver) return "not configured";
  if (resolver.startsWith("!")) return "command";
  const name = resolver.replace(/^\$/, "");
  return ENV_NAME.test(name) ? `environment variable ${name}` : "unknown";
}
