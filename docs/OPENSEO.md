# OpenSEO: one install for every site

[OpenSEO](https://github.com/every-app/open-seo) is a self-hosted SEO dashboard (keywords, rankings, backlinks, site audits). It is a separate app on the same Cloudflare account, not code in this repo: install it once and add each site as a project inside it.

## Before you start

- R2 enabled and a `workers.dev` subdomain on the Cloudflare account.
- Node 22.6 or newer.
- A [DataForSEO](https://dataforseo.com/pricing) account. OpenSEO buys its data there: new accounts get a $1 trial credit, then the minimum top-up is $50, which doesn't expire.

## Install

In a new folder outside this repo:

```bash
git clone https://github.com/every-app/open-seo.git
cd open-seo
corepack enable
pnpm install
pnpm alchemy login deploy/alchemy/alchemy.run.ts --configure
pnpm alchemy cloudflare bootstrap
cp deploy/.env.selfhost.example .env.selfhost
```

At "Customize OAuth scopes?" answer yes and add `access:write` to the defaults.

In `.env.selfhost`, set these before the first deploy. The sign-in mode can't be changed later without losing the accounts:

```bash
DATAFORSEO_API_KEY=...
AUTH_MODE=cloudflare_access
ACCESS_ALLOWED_EMAILS=you@example.com
# Optional: CUSTOM_DOMAIN=seo.example.com
```

With this mode Cloudflare checks every visitor before the app sees them. The simpler password mode lets whoever opens the address first claim the administrator account.

```bash
pnpm deploy:selfhost --yes
```

If the deploy stops because Zero Trust was never turned on, open [one.dash.cloudflare.com](https://one.dash.cloudflare.com), pick the Free plan, and run it again.

## After installing

1. Open the printed address, sign in, and create one project per site.
2. Set a monthly Site Audit for each. On the Workers Free plan an audit stops after about 40 pages.
3. To use it from an AI assistant, connect to `<address>/mcp`. With Cloudflare Access, first turn on Managed OAuth for the Access application.

Update with `git pull && pnpm install && pnpm deploy:selfhost --yes`. Removal deletes its data: `pnpm alchemy destroy deploy/alchemy/alchemy.run.ts --env-file .env.selfhost --stage selfhost`.

Source: the project's [Cloudflare guide](https://github.com/every-app/open-seo/blob/main/docs/SELF_HOSTING_CLOUDFLARE.md).
