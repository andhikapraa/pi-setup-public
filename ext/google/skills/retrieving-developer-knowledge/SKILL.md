---
name: retrieving-developer-knowledge
description: "Retrieve and synthesize current official Google developer documentation for Google Cloud, Gemini, Android, Chrome, Web, Flutter, Go, Firebase, and other Google developer platforms. Use for API syntax, IAM permissions, architecture comparisons, official guidance, and product selection. Do not use for local files or non-Google documentation."
metadata:
  category: CloudInfrastructureAndServices
---

# Google Developer Knowledge

Retrieve documentation directly in the current session. Do not delegate a single lookup to a subagent.

## Routing

1. **Exact gcloud CLI syntax:** use the `gcloud` skill and validate with `gcloud help <exact leaf command>`. This takes precedence over documentation search for command flags.
2. **Mounted developer-knowledge tools:** use them when already available in the active Pi profile or project. Use conceptual query tools for guides, comparisons, architecture, and workflows; use document search for exact API fields, IAM permissions, flags, and syntax; fetch full official pages only after a relevant URI is known. A declared server is not always a connected one: if the tools are absent, continue down this list. The conceptual query tool has limited quota; on HTTP 429 or `RESOURCE_EXHAUSTED`, retry once with document search and 2 to 5 focused keywords instead of answering from memory.
3. **Libraries, frameworks, or SDK APIs:** use Context7 first, then read the official source when a load-bearing claim needs confirmation.
4. **Known official documentation URL:** use `read` directly. Do not open a browser for static documentation.
5. **Unknown official page:** use the installed `web-research` skill and its Exa search tools with official-domain constraints, then read the strongest result. Prefer Google primary documentation over blogs and snippets.
6. **Developer Knowledge REST API** (`https://developerknowledge.googleapis.com/v1`, endpoints `:answerQuery`, `documents:searchDocumentChunks`, `documents/<uri>`, `documents:batchGet` as a `GET` with repeated `names`): call it through `context-mode`, keep credentials out of output and files, and return only relevant fields. Credentials, in order:
   - an already authenticated `gcloud`: `Authorization: Bearer` from `gcloud auth print-access-token` plus `X-Goog-User-Project` set to the configured project; on 401 or 403, retry once with `gcloud auth application-default print-access-token`;
   - an existing `DEVELOPERKNOWLEDGE_API_KEY`, passed as the `key` query parameter.

   Never log in, create, request, or persist a credential during ordinary documentation work; if neither exists, say a credential is needed.

Do not globally configure Google's remote Developer Knowledge MCP server during ordinary work. MCP servers remain project- or profile-scoped and require explicit configuration.

## Official domains

Prefer:

```text
docs.cloud.google.com
cloud.google.com
firebase.google.com
ai.google.dev
adk.dev
geminicli.com
developer.android.com
developer.chrome.com
web.dev
docs.flutter.dev
dart.dev
go.dev
developers.google.com
mapsplatform.google.com
```

## Evidence and output

- Ground consequential claims in retrieved official documentation, not memory.
- Preserve exact API field names, IAM permission strings, composite values, and version constraints.
- Give a complete self-contained solution with placeholders such as `PROJECT_ID`, `REGION`, or `SERVICE_NAME`.
- Link the official pages used.
- A response is not automatically an answer: `PERMISSION_DENIED`, `UNAUTHENTICATED`, HTTP 401 or 403, an empty result set, or any error payload is a failed lookup even when the tool reported no error.
- If official retrieval fails after trying the other transport once, say plainly that you are answering without it and distinguish remaining inference. Never present recalled documentation as a retrieved result.
- Do not dump raw search results or API envelopes into the response.
