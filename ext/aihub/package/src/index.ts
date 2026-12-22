import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { apiKeyResolver, describeResolver, projectKeychainService, rootUrl } from "./config.ts";
import { createModelClient, PROVIDER_ID } from "./models.ts";
import { registerAiHubTools } from "./tools.ts";

export default function aihubExtension(pi: ExtensionAPI): void {
  const ROOT_URL = rootUrl();
  const resolver = apiKeyResolver();
  if (!ROOT_URL || !resolver) {
    pi.on("session_start", async (_event, ctx) => {
      if (ctx.hasUI) ctx.ui.notify("AI Hub is not configured: write ~/.pi/agent/aihub-config.json with baseUrl and apiKeyResolver (pi-setup does this).", "warning");
    });
    return;
  }
  const client = createModelClient(ROOT_URL);

  pi.registerProvider(PROVIDER_ID, {
    name: "AI Hub",
    baseUrl: `${ROOT_URL}/v1`,
    api: "openai-responses",
    apiKey: resolver,
    refreshModels: (context) => client.refreshModels(context),
  });

  registerAiHubTools(pi, ROOT_URL);

  pi.registerCommand("aihub-status", {
    description: "Show AI Hub (LiteLLM) model discovery status",
    handler: async (_args, ctx) => {
      await ctx.modelRegistry.refresh({ allowNetwork: true, force: true, providers: [PROVIDER_ID] });
      const stats = client.getStats();
      const project = projectKeychainService(ctx.cwd);
      const keySource = process.env.AIHUB_API_KEY?.trim() ? "AIHUB_API_KEY" : project ? `project (${project})` : `machine (${describeResolver(resolver)})`;
      const message = stats.status === "ok"
        ? `AI Hub ${ROOT_URL}: ${stats.modelIds.length} models (${stats.modelIds.join(", ")}). Key: ${keySource}`
        : `AI Hub ${ROOT_URL}: discovery ${stats.status}${stats.error ? ` (${stats.error})` : ""}`;
      if (ctx.hasUI) ctx.ui.notify(message, stats.status === "ok" ? "info" : "warning");
      else console.log(message);
    },
  });

  pi.on("session_start", async (_event, ctx) => {
    try {
      const result = await ctx.modelRegistry.refresh({ allowNetwork: true, providers: [PROVIDER_ID] });
      const error = result.errors.get(PROVIDER_ID);
      if (error) throw error;
    } catch (error) {
      if (ctx.hasUI) ctx.ui.notify(`AI Hub model discovery failed: ${error instanceof Error ? error.message : String(error)}`, "warning");
    }
  });
}
