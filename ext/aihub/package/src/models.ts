import type { Api, Model, RefreshModelsContext } from "@earendil-works/pi-ai";

export const PROVIDER_ID = "aihub";
const DISCOVERY_TIMEOUT_MS = 10_000;
const DEFAULT_CONTEXT_WINDOW = 128_000;
const DEFAULT_MAX_TOKENS = 32_768;
const ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/**
 * Request-shape quirks that LiteLLM's catalog cannot express. Sizes, vision, reasoning and
 * prices come from /v1/model/info; carried over from pi-axon-ext, verified against Axon.
 */
const THINKING_LEVEL_MAPS: Record<string, Model<Api>["thinkingLevelMap"]> = {
  "claude-sonnet-5-6": { off: null, xhigh: "xhigh", max: "max" },
  "claude-opus-5-6": { xhigh: "xhigh", max: "max" },
  "claude-sonnet-5-5": { off: null, xhigh: "xhigh", max: "max" },
  "claude-fable-5-1": { off: null, xhigh: "xhigh", max: "max" },
  "claude-fable-5-2": { off: null, xhigh: "xhigh", max: "max" },
  "claude-opus-5-5": { xhigh: "xhigh", max: "max" },
  "claude-haiku-5-5": { xhigh: "xhigh", max: "max" },
};

/** Display names shown in model pickers; copied from Axon's catalog so names stay familiar. */
const DISPLAY_NAMES: Record<string, string> = {
  "claude-fable-5-2": "Claude Fable 5.2",
  "claude-haiku-5-5": "Claude Haiku 5.5",
  "claude-opus-5-5": "Claude Opus 5.5",
  "claude-opus-5-6": "Claude Opus 5.6",
  "claude-sonnet-5-5": "Claude Sonnet 5.5",
  "claude-sonnet-5-6": "Claude Sonnet 5.6",
  "deepseek/deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
  "gemini-4-neon": "Gemini 4 Neon",
  "gpt-6-luna": "GPT-6 Luna",
  "gpt-6.1-terra": "GPT-6.1 Terra",
  "gpt-6.2-sol": "GPT-6.2 Sol",
  "gpt-6.3-astra": "GPT-6.3 Astra",
  "grok-4.7": "Grok 4.7",
  "muse-wonder-1.0": "Muse Wonder",
};

const UPPERCASE_WORDS = new Set(["gpt", "glm"]);

/** Fallback for models not in DISPLAY_NAMES: "claude-opus-5-5" -> "Claude Opus 5.5". */
export function displayName(id: string): string {
  if (DISPLAY_NAMES[id]) return DISPLAY_NAMES[id];
  const base = id.split("/").pop() ?? id;
  const words: string[] = [];
  for (const part of base.split("-")) {
    const previous = words[words.length - 1];
    if (/^\d+$/.test(part) && previous && /\d$/.test(previous)) {
      words[words.length - 1] = `${previous}.${part}`;
    } else if (UPPERCASE_WORDS.has(part.toLowerCase())) {
      words.push(part.toUpperCase());
    } else {
      words.push(part.charAt(0).toUpperCase() + part.slice(1));
    }
  }
  // OpenAI writes "GPT-6.2 Sol", not "GPT 6.2 Sol".
  return words.join(" ").replace(/^GPT (\d)/, "GPT-$1") || id;
}

export interface AiHubModelConfig {
  id: string;
  name: string;
  api: Api;
  baseUrl: string;
  reasoning: boolean;
  thinkingLevelMap?: Model<Api>["thinkingLevelMap"];
  input: ("text" | "image")[];
  cost: Model<Api>["cost"];
  contextWindow: number;
  maxTokens: number;
  compat?: Model<Api>["compat"];
}

interface ModelInfoEntry {
  model_name?: unknown;
  model_info?: Record<string, unknown> | null;
}

export interface DiscoveryStats {
  status: "idle" | "ok" | "error";
  fetchedAt?: number;
  modelIds: string[];
  error?: string;
}

const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;

// LiteLLM reports cost per token; Pi expects cost per million tokens.
const perMillion = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value * 1_000_000 * 1e9) / 1e9 : 0;

function toModelConfig(id: string, info: Record<string, unknown>, rootUrl: string): AiHubModelConfig {
  // LiteLLM reports "anthropic" only for deployments registered as anthropic/..., which LiteLLM
  // serves natively on /v1/messages. Everything else goes through the OpenAI Responses API.
  const anthropic = info.litellm_provider === "anthropic";
  const contextWindow = num(info.max_input_tokens) ?? DEFAULT_CONTEXT_WINDOW;
  const thinkingLevelMap = THINKING_LEVEL_MAPS[id];
  return {
    id,
    name: displayName(id),
    api: anthropic ? "anthropic-messages" : "openai-responses",
    // The Anthropic SDK appends /v1 itself; the OpenAI client does not.
    baseUrl: anthropic ? rootUrl : `${rootUrl}/v1`,
    reasoning: info.supports_reasoning === true || thinkingLevelMap !== undefined,
    ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
    input: info.supports_vision === true ? ["text", "image"] : ["text"],
    cost: {
      input: perMillion(info.input_cost_per_token),
      output: perMillion(info.output_cost_per_token),
      cacheRead: perMillion(info.cache_read_input_token_cost),
      cacheWrite: perMillion(info.cache_creation_input_token_cost),
    },
    contextWindow,
    maxTokens: Math.min(num(info.max_output_tokens) ?? DEFAULT_MAX_TOKENS, contextWindow),
    compat: anthropic
      ? { forceAdaptiveThinking: true, supportsTemperature: false } as Model<Api>["compat"]
      : { supportsDeveloperRole: false } as Model<Api>["compat"],
  };
}

/** One entry per alias: LiteLLM returns one /v1/model/info row per deployment. */
export function mapModelInfo(entries: readonly ModelInfoEntry[], rootUrl: string): AiHubModelConfig[] {
  const byId = new Map<string, AiHubModelConfig>();
  for (const entry of entries) {
    const id = typeof entry.model_name === "string" ? entry.model_name.trim() : "";
    const info = entry.model_info ?? {};
    if (!id || byId.has(id)) continue;
    const mode = info.mode;
    if (typeof mode === "string" && mode !== "chat" && mode !== "responses") continue;
    byId.set(id, toModelConfig(id, info, rootUrl));
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export async function fetchModelInfo(rootUrl: string, apiKey: string, signal?: AbortSignal): Promise<ModelInfoEntry[]> {
  const timeout = AbortSignal.timeout(DISCOVERY_TIMEOUT_MS);
  const response = await fetch(`${rootUrl}/v1/model/info`, {
    headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error(`AI Hub /v1/model/info failed with HTTP ${response.status}`);
  const payload = (await response.json()) as { data?: unknown };
  if (!Array.isArray(payload.data)) throw new Error("AI Hub /v1/model/info returned no data array");
  return payload.data as ModelInfoEntry[];
}

export function createModelClient(rootUrl: string) {
  let stats: DiscoveryStats = { status: "idle", modelIds: [] };

  const discover = async (apiKey: string | undefined, signal?: AbortSignal): Promise<AiHubModelConfig[]> => {
    if (!apiKey?.trim()) throw new Error("AI Hub API key is not configured");
    try {
      const models = mapModelInfo(await fetchModelInfo(rootUrl, apiKey.trim(), signal), rootUrl);
      stats = { status: "ok", fetchedAt: Date.now(), modelIds: models.map((m) => m.id) };
      return models;
    } catch (error) {
      stats = { status: "error", fetchedAt: Date.now(), modelIds: [], error: error instanceof Error ? error.message : String(error) };
      throw error;
    }
  };

  return {
    discover,
    getStats: () => stats,
    async refreshModels(context: RefreshModelsContext): Promise<AiHubModelConfig[]> {
      if (!context.allowNetwork) {
        return (context.stored?.models ?? []).map((model) => {
          const m = model as Model<Api>;
          return {
            id: m.id, name: m.name, api: m.api, baseUrl: m.baseUrl, reasoning: m.reasoning,
            ...(m.thinkingLevelMap ? { thinkingLevelMap: m.thinkingLevelMap } : {}),
            input: m.input, cost: m.cost ?? { ...ZERO_COST }, contextWindow: m.contextWindow, maxTokens: m.maxTokens,
            ...(m.compat ? { compat: m.compat } : {}),
          };
        });
      }
      const apiKey = context.credential?.type === "api_key" ? context.credential.key : undefined;
      const models = await discover(apiKey, context.signal);
      // Persist so offline startup and `pi --list-models` see the last live catalog.
      await context.publish({
        persist: { models: models.map((m) => ({ ...m, provider: PROVIDER_ID })) as Model<Api>[], checkedAt: Date.now() },
      });
      return models;
    },
  };
}
