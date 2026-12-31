# Integrations: PostHog, Sentry, Resend

PostHog and Sentry are on: their values are in `wrangler.jsonc`. Resend starts when its secret is set. Clearing a value and deploying switches that service off again.

| Service | What it does here | Switch | Where |
|---|---|---|---|
| PostHog | Counts page views and a few clicks, without cookies | `POSTHOG_KEY` | `wrangler.jsonc` `vars` (public) |
| Sentry | Records server and browser errors | `SENTRY_DSN` | `wrangler.jsonc` `vars` (public) |
| Resend | Sends email | `RESEND_API_KEY` | Worker **secret**, never in a file that is committed |

The browser never talks to PostHog or Sentry. It posts to `/relay/*` on eleenai.xyz, and the Worker forwards a cleaned copy (`src/observe/relay.ts`). No Content-Security-Policy change is needed.

**Consent:** No banner. The counts use no cookies and no browser storage, the policies describe them, and Do Not Track / Global Privacy Control switch them off.

## PostHog

1. Create the account at [eu.posthog.com](https://eu.posthog.com) (EU cloud). For the US cloud, also change `POSTHOG_HOST`.
2. Settings > Project > Web analytics: turn on **Cookieless server hash mode**. Without it PostHog drops every event we send.
3. Copy the project API key (`phc_…`) into `POSTHOG_KEY`.
4. Deploy, open two pages, and look for `$pageview` in Activity.

The free plan has one project and keeps data for 1 year, which is the longest the privacy policy allows. Several sites can share that project: filter by `Host`. Adding a card gives more projects but keeps data for 2 years; update the policy first.

**Real-visitor speed.** Every page load also sends its Core Web Vitals. In PostHog, open Web analytics > Web vitals. Good is LCP under 2.5 s, INP under 200 ms and CLS under 0.1, for 75% of visits.

To count a click, add `data-track="name"` to the element. Never put personal data in the name.

## Sentry

1. Create the organisation in the **European Union** region (it can't be changed later; the privacy policy says EU).
2. Create a project for this site, platform **Cloudflare Workers**.
3. Copy its DSN into `SENTRY_DSN`.
4. In Project settings > Security & Privacy, turn on **Prevent storing of IP addresses**.
5. Deploy. To test the browser side, run `setTimeout(() => { throw new Error("Sentry test") })` in the console.

Only errors are sent. Email addresses, tokens, private links, request bodies, cookies and user ids are removed first (`src/observe/scrub.ts`). The release is the commit (`BUILD_SHA`).

**Readable stack traces (optional).** `npm run sentry:maps` uploads the Worker's source map for the live release. `npm run deploy` runs it after a successful deploy. It needs `SENTRY_AUTH_TOKEN` (an organization token), `SENTRY_ORG` and `SENTRY_PROJECT` in the environment, and skips quietly without them. Browser errors stay minified.

## Resend

1. Add the domain `mail.eleenai.xyz` in Resend. A subdomain keeps the main domain's mail settings untouched.
2. Add the DNS records Resend shows for it in Cloudflare, as "DNS only", and press Verify.
3. Create an API key with **Sending access** limited to that domain.
4. `npx wrangler secret put RESEND_API_KEY`, and paste the key when asked.
5. Open a shared chat, press Report, and check that the mail reaches `OWNER_EMAIL`.

`EMAIL_FROM` and `EMAIL_REPLY_TO` in `wrangler.jsonc` set the sender and where replies go; that inbox must exist. "Report this chat" on a shared chat mails `OWNER_EMAIL` (`src/api/share.ts`). While email is off, the button opens the visitor's own mail app as before.

Sending is retried on a busy or failing provider, never twice for the same event, and never blocks the visitor. The free plan allows 3 domains, 100 emails a day and 3,000 a month.

## Local development

Copy `.dev.vars.example` and fill in only what you want to try. Page counts and error reports are never sent from `localhost`.
