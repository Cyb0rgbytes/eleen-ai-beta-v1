# EleenAI API Documentation

EleenAI is a multimodal AI assistant. It exposes streaming chat, text-to-image
generation, image and document understanding, and web-search-grounded answers
with citations.

The machine-readable description of everything below is at
[`/api/v1/openapi.json`](https://eleenai.xyz/api/v1/openapi.json) (OpenAPI 3.1).

- Base URL: `https://eleenai.xyz`
- Catalog: `/.well-known/api-catalog`
- Health: `/api/v1/health`
- Authentication: [`/auth.md`](https://eleenai.xyz/auth.md)
- MCP endpoint: `https://eleenai.xyz/mcp`

## Tiers

Most capabilities are reachable two ways.

| | Guest | Authenticated |
|---|---|---|
| Path | `/api/…/guest` | `/api/…` |
| Credentials | none | `Authorization: Bearer <token>` |
| Chat output cap | 512 tokens | 1024 tokens on the default model; more on larger models |
| Model tiers | `fast`, `smart` | `fast`, `smart`, `reasoning` |
| Memory profile | not retained | retained per user |

Tokens are issued by the authorization server named in
`/.well-known/oauth-protected-resource`. EleenAI does not issue them itself.

## Endpoints

### `POST /api/chat` · `POST /api/chat/guest`

Streaming conversational completion.

```json
{
  "messages": [{ "role": "user", "content": "Explain TLS session resumption." }],
  "mode": "balanced"
}
```

`mode` is one of `balanced`, `creative` or `logical`. Files are sent by id:
upload each with `POST /api/v1/files` (signed in), then list up to 4 ids in
`files`. Inline base64 `attachments` are no longer accepted (`422`); an empty
`attachments` array is still tolerated. Request bodies are limited to 6 MiB. Any
`system` message supplied by the client is discarded server-side.

`model` is optional: a model id or a tier name (`fast`, `smart`, `reasoning`)
from `GET /api/v1/models`. Omitted means the default model. An unknown value
is a `422`; a model the caller may not use is a `403` whose `reason` is
`sign-in`, `upgrade` (a paid plan, named in `minTier`) or `unavailable`. A
message the caller's credits can't cover is a `402` (`insufficient-credits`,
with `needed` and `balance`); nothing is run or charged.

The response is `text/event-stream`. Each `data:` line holds a JSON object with
a `response` string carrying the next token delta; the stream ends with
`data: [DONE]`.

```
data: {"response":"TLS"}
data: {"response":" session"}
data: [DONE]
```

Send `"protocol": 2` to receive named events instead, which carry a reasoning
model's thinking separately from its answer, plus token usage:

```
event: meta
data: {"model":"…","tier":"reasoning","protocol":2}

event: reasoning
data: {"text":"…"}

event: token
data: {"text":"TLS"}

event: usage
data: {"promptTokens":120,"completionTokens":48}

event: credits
data: {"charged":2,"balance":98}

event: done
data: {}
```

An `error` event replaces the reply when a request is refused mid-stream.
`credits` is sent only when the reply cost credits: what was charged and the
balance left. `meta` carries `trimmed` when the oldest turns were left out to
fit the plan's context cap.

Send `"activity": true` as well (protocol 2 only) to watch the turn being
worked on. The stream then opens at once and also carries:

```
event: plan
data: {"summary":"A small todo app.","tasks":["Write the markup","Write the script"]}

event: activity
data: {"id":"search-1","kind":"search","state":"running","detail":"todo apps"}

event: activity
data: {"id":"search-1","kind":"search","state":"done","detail":"todo apps","ms":2100}
```

`plan` comes at most once, and only for a request that takes several steps.
An `activity` event with a known `id` updates that step: `kind` is `plan`,
`search`, `read`, `files`, `write` or `task` (`task-2` is the plan's second
task), and `state` is `running`, `done`, `failed` or `skipped`. The `write`
step and the last task end with the stream. Because the stream is already
open, a refusal found later arrives as an `error` event with the `status` the
HTTP response would have had, plus `reason`, `needed`, `balance` and
`retryAfter` where they apply. A saved reply keeps its list in `activity`.

Authenticated callers may send `"compare": ["fast", "smart"]` (2 or 3
distinct model ids or tier names, with `"protocol": 2` and no `model`) to have
every listed model answer the same turn. Each costs one unit of the `compare`
quota. The one stream multiplexes the replies: every event carries `lane`,
the model's index in `compare`, each lane ends with its own `done`, and the
stream ends with a `done` that has no lane.

```
event: meta
data: {"model":"…","tier":"fast","protocol":2,"lane":0}

event: token
data: {"text":"TLS","lane":1}

event: done
data: {"lane":0}

event: done
data: {}
```

### `GET /api/v1/models`

The models the chat endpoint can run, with each entry's `access` requirement:
`guest`, `sign-in`, `upgrade` for models on a paid plan (`minTier`), or
`unavailable` for models not offered right now. `credits` is what a typical
message costs (0 for the free models). Costs no inference. Filter with
`?tier=fast|smart|reasoning`.

### `POST /api/image/generate` · `POST /api/image/generate/guest`

```json
{ "prompt": "a red cube on a white background, studio lighting" }
```

Returns **raw image bytes**, not JSON — `image/jpeg` from the primary provider,
`image/png` from the fallback. Request bodies are limited to 64 KiB.

### `POST /api/vision/analyze` · `POST /api/vision/analyze/guest`

```json
{ "image": "<base64>", "mimeType": "image/png", "question": "What is this?" }
```

Returns `{ "analysis": "…" }`. `question` is optional. Returns `503` when the
vision provider is not configured on the deployment.

### `POST /api/search/ground` · `POST /api/search/ground/guest`

```json
{ "query": "current CVE severity scoring changes" }
```

Returns an answer together with the sources it was grounded on:

```json
{
  "answer": "…",
  "sources": [{ "title": "NVD", "url": "https://nvd.nist.gov/" }]
}
```

Returns `503` when the search provider is not configured.

### `POST /api/enhance-prompt`

```json
{ "prompt": "make me a website" }
```

Returns `{ "enhanced": "…" }`. The input is truncated to 2000 characters.

### `GET /api/v1/health`

```json
{ "status": "ok", "version": "1.0.0", "service": "eleenai",
  "capabilities": ["chat", "image-generation", "vision", "web-search", "mcp"] }
```

Static, and deliberately touches no model provider — polling it costs nothing.

## Errors

Errors are JSON objects of the form `{ "error": "…" }`.

| Status | Meaning |
|---|---|
| `400` | A required field is missing or empty |
| `401` | Missing or invalid bearer token — see the `WWW-Authenticate` header |
| `405` | Method not allowed on this path |
| `413` | Request body exceeds the size limit |
| `500` | Upstream model or provider failure |
| `503` | The provider backing this endpoint is not configured |

## Site search

Search EleenAI's documentation, the authentication guide and the agent skills
with one request rather than crawling them. Results are markdown, ranked best
first, each linking to the section it came from.

```
GET https://eleenai.xyz/.well-known/search?q=image+generation
```

The same search takes the `QUERY` method, with the query as a `text/plain`
body or as `{ "q": "…" }` in `application/json`. A missing query returns
`400`. Responses carry `Access-Control-Allow-Origin: *`.

## For agents

- Every page here is available as markdown. Send `Accept: text/markdown`, or
  fetch the stable `.md` URL directly (`/index.md`, `/docs.md`).
- `/.well-known/ai-catalog.json` is the Agentic Resource Discovery catalog:
  the MCP server, the OpenAPI description, the skills index and the API
  catalog, in one document.
- `/.well-known/api-catalog` returns an RFC 9727 linkset pointing at this
  document, the OpenAPI description and the health endpoint.
- `/mcp` speaks Model Context Protocol over Streamable HTTP. Its card is at
  `/.well-known/mcp.json`.
- Reusable skills are indexed at `/.well-known/agent-skills/index.json`, each
  with a SHA-256 digest of its content.
