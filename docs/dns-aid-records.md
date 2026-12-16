# DNS for AI Discovery (DNS-AID) — records to publish

This part of the agent-readiness work cannot be done in code. It needs changes
to the `eleenai.xyz` DNS zone in Cloudflare and to the registrar.

> **Caveat.** DNS-AID is an active IETF draft
> ([draft-mozleywilliams-dnsop-dnsaid](https://datatracker.ietf.org/doc/draft-mozleywilliams-dnsop-dnsaid/)),
> not a ratified standard. Check the current revision before you publish, and
> expect to revise these records. Nothing else in the project depends on them.

Checked 2026-12-16 through `cloudflare-dns.com`: none of the records below
exist, and `eleenai.xyz` has no DS record, so DNSSEC is off.

## Step 1 — Enable DNSSEC (do this first)

DNS-AID relies on DNSSEC for trust. A validating resolver cannot tell records
from an unsigned zone apart from forged ones, and the scanner wants
authenticated data (`AD: true`).

1. In the Cloudflare dashboard, open `eleenai.xyz`, go to **DNS** →
   **Settings**, and select **Enable DNSSEC**.
2. Cloudflare shows a **DS record**. Add it at the domain registrar. If
   Cloudflare is the registrar, this step is done for you.
3. Wait for the chain of trust to be established, then check:

   ```bash
   dig +short DS eleenai.xyz @1.1.1.1     # must return a record
   delv @1.1.1.1 eleenai.xyz A            # must say "fully validated"
   ```

Wait until `delv` reports full validation before you rely on the records
below.

## Step 2 — SVCB records

Publish both records as type **SVCB** with a TTL of 3600. They are ServiceMode
records (priority 1) that use only the SvcParam keys RFC 9460 registers.

### 2a. Entrypoint: `_index._agents.eleenai.xyz`

The scanner looks for this well-known label first.

```
_index._agents.eleenai.xyz. 3600 IN SVCB 1 eleenai.xyz. alpn="h2,h3" port=443 mandatory=alpn,port
```

### 2b. MCP: `_mcp._agents.eleenai.xyz`

```
_mcp._agents.eleenai.xyz. 3600 IN SVCB 1 eleenai.xyz. alpn="h2,h3" port=443 mandatory=alpn,port
```

In the Cloudflare **Add record** form, choose type `SVCB` and fill in:

| Field | 2a | 2b |
|---|---|---|
| Name | `_index._agents` | `_mcp._agents` |
| Priority | `1` | `1` |
| Target | `eleenai.xyz.` | `eleenai.xyz.` |
| Value | `alpn="h2,h3" port=443 mandatory=alpn,port` | same |

`mandatory=alpn,port` tells a client that it must understand both parameters,
or else ignore the record (RFC 9460 §8).

No `_a2a._agents` record is published, because EleenAI has no A2A agent. A
record must point at something that actually answers.

### Why there are no `cap`, `bap` or `policy` parameters

An earlier version of this file used named draft parameters (`cap=`,
`cap-sha256=`, `bap=`, `policy=`, `realm=`). Those keys are not registered
with IANA, for two consequences:

- RFC 9460 requires an unregistered key to be written in numeric form,
  `keyNNNNN`. The scanner rejects the named form.
- Cloudflare's form refuses unknown named keys.

When the draft's keys are registered, or once the draft assigns them numbers,
they can be added to both records (in `keyNNNNN` form until then). Until that
happens, the records above are what the scanner checks.

## Step 3 — TXT records

### 3a. AID fallback: `_agent.eleenai.xyz`

Type **TXT**, TTL 900. This has the widest client support while SVCB tooling
is patchy:

```
"v=aid1;u=https://eleenai.xyz/mcp;p=mcp;d=EleenAI multimodal assistant;a=https://eleenai.xyz/.well-known/oauth-protected-resource;s=https://eleenai.xyz/.well-known/oauth-authorization-server"
```

- `a=` points at the RFC 9728 protected-resource document, which is a
  client's first step when it resolves credentials.
- `s=` points at the authorization server metadata, which holds the
  `agent_auth` block.

### 3b. ARD catalog: `_catalog._agents.eleenai.xyz`

Type **TXT**, TTL 3600. This points registries at the Agentic Resource
Discovery manifest served by the Worker:

```
"url=https://eleenai.xyz/.well-known/ai-catalog.json"
```

## Step 4 — Verify

The scanner queries over DNS-over-HTTPS, through `cloudflare-dns.com` first
and then `dns.google`. Check through the same resolver rather than trusting
the dashboard. Each answer must contain the record and `"AD":true`:

```bash
for name in _index._agents _mcp._agents; do
  curl -s "https://cloudflare-dns.com/dns-query?name=$name.eleenai.xyz&type=SVCB" \
    -H 'accept: application/dns-json'; echo
done
curl -s 'https://cloudflare-dns.com/dns-query?name=_agent.eleenai.xyz&type=TXT' \
  -H 'accept: application/dns-json'; echo
curl -s 'https://cloudflare-dns.com/dns-query?name=_catalog._agents.eleenai.xyz&type=TXT' \
  -H 'accept: application/dns-json'; echo
```

Then run the scan:

```bash
curl -s -X POST https://isitagentready.com/api/scan \
  -H 'content-type: application/json' -d '{"url":"https://eleenai.xyz"}'
```

The result should have `checks.discoverability.dnsAid.status` set to `"pass"`.
