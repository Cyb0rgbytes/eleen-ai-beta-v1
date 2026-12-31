# Domains: eleenai.xyz and app.eleenai.xyz

The landing page and the chat are served from two hosts by the same Worker (`eleen-ai-beta-v1`). The code ships switched off. It does nothing until the Worker var `HOST_SPLIT` is `"on"`.

## Host map

| Host | Serves |
|---|---|
| `eleenai.xyz` | The landing page at `/` (built from `web/landing.html`), the policies, and shared chats at `/s/:token` (`web/share.html`) |
| `app.eleenai.xyz` | The chat at `/` and Studio at `/studio` |
| both | The HTTP API (`/api/*`), MCP (`/mcp`), `/.well-known/*`, `/docs`, the markdown documents (`*.md`), `sitemap.xml`, `robots.txt` |
| `www.eleenai.xyz` | 308 to `eleenai.xyz` |
| `assets.eleenai.xyz` | The Spline scene (R2), unchanged |
| `clerk.eleenai.xyz` | Clerk Frontend API, unchanged |

## What the code does

- **`src/lib/hosts.ts` `hostRoute()`** is a pure function with tests in `test/hosts.test.ts` and `test/worker/hosts.test.ts`. `route()` in `src/index.ts` calls it after the R2 branch.
  - **`eleenai.xyz/`** (GET or HEAD) renders the landing page. A client that asks for `text/markdown` still gets the markdown home document, as before.
  - **`eleenai.xyz/studio`, `/index.html` and any other page path** get a **308** to the same path and query on `app.`.
  - **`app.eleenai.xyz/privacy` and `/landing`** get a 308 back to the main domain.
  - **The API, MCP and agent documents answer on both hosts and are never redirected.** Most HTTP clients and MCP SDKs drop the `Authorization` header when a redirect changes host, so a redirect would sign every API caller out. The address agents are given stays `https://eleenai.xyz` (`ORIGIN` in `src/agent/config.ts`).
  - **Redirects carry `cache-control: no-store`,** so turning the split off isn't undone by browsers that cached them.
- **The protected-resource document** (`/.well-known/oauth-protected-resource[/mcp]`) and the `WWW-Authenticate` challenge name the host the request came in on (`publicOrigin()`). MCP clients check that `resource` matches the server they connected to.
- **Clerk:** `authorizedParties` (`src/lib/auth.ts`) accepts tokens minted for both origins. The API is bearer-only, so no cookie has to span the hosts.
- **CORS** (`src/lib/cors.ts`) allows both origins.
- **The landing page** is static, with no script, like `privacy.html`. It is in `run_worker_first` so it gets the security headers, and so `app.` can send `/landing` home.

## Go-live order

Steps marked **(you)** are dashboard work. Each step is safe on the live site.

1. Merge and deploy with `HOST_SPLIT` absent. Nothing changes. `https://eleenai.xyz/landing` shows the new page for review.
2. **(you)** Cloudflare DNS: check that no `app` record exists.
3. **(you)** Workers → `eleen-ai-beta-v1` → Settings → Domains & Routes → add the custom domain `app.eleenai.xyz`. It serves the chat at this point, which is harmless.
4. **(you)** On `https://app.eleenai.xyz`:
   - Sign in with Google.
   - Send a signed-in message.
   - Open Studio.

   If Clerk refuses the redirect, add `https://app.eleenai.xyz` under Clerk → Production → **Domains / allowed origins**.
5. **(you)** Rules: check that no Redirect Rule or Page Rule matches either host.
6. Add `"HOST_SPLIT": "on"` to `vars` in `wrangler.jsonc` and deploy (`npm run deploy`).
7. Check:
   ```bash
   curl -s https://eleenai.xyz/ | grep -o "<title>[^<]*"           # EleenAI: chat, images and web search…
   curl -sI https://eleenai.xyz/studio                              # 308 location: https://app.eleenai.xyz/studio
   curl -sI https://app.eleenai.xyz/privacy                         # 308 location: https://eleenai.xyz/privacy
   curl -s -H "Accept: text/markdown" https://eleenai.xyz/ | head -1 # # EleenAI
   curl -s https://app.eleenai.xyz/.well-known/oauth-protected-resource/mcp | grep resource   # https://app.eleenai.xyz/mcp
   curl -si -X POST https://eleenai.xyz/mcp -H 'content-type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' | head -1   # not 308
   node scripts/verify-deploy.mjs
   ```

**Rollback:** remove `HOST_SPLIT` (or set it to anything but `"on"`) and deploy.

## Known effects

- **Installed apps:** a PWA installed from `eleenai.xyz` opens the landing page after the split. The "Start chatting" button leads to the chat, and the app can be installed again from `app.eleenai.xyz`.
- **Guest settings:** theme and language choices are stored per host in `localStorage`, so they don't carry over to `app.`.
- **Theme and language on the landing page:** it is English and dark only. It doesn't load `prefs.js`, because a saved Arabic choice would flip the direction of an English-only page.

## Testing locally

```bash
npx wrangler dev --port 8798 --var HOST_SPLIT:on
curl -sI -H "Host: eleenai.xyz" http://localhost:8798/studio   # 308 → app.
```
