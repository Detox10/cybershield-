# CyberShield Untrusted Signaling Relay & TURN Broker (`relay/`)

CyberShield's signaling relay enables peers behind separate residential NATs or firewalls to exchange encrypted WebRTC session descriptions (`offer`, `answer`, `ice`) and obtain short-lived TURN credentials **without exposing LAN ports (`:18495`)** and **without trusting the relay server with invite secrets (`k`), screen frames, file bytes, or remote input**.

---

## 1. Zero-Trust Relay Security Model

The relay is **untrusted by design**:

1. **Zero Secret Visibility (`k`)**: The invite secret `k` (held inside `CSHELP1` / `cybershield://` invite links) is never transmitted to `POST /v1/rooms`, `WS /v1/rooms/:id`, or `POST /v1/turn`.
2. **Hard Room & Abuse Bounds** (enforced identically in `relay/room.ts` & `relay/node-server.js`):
   - **Room TTL**: **10 minutes** (`600s`) hard expiration (`410 ROOM_EXPIRED` / WS close `4410`).
   - **Max 2 Peers per Room**: Strictly `1` Host + `1` Helper (`4409 ROOM_FULL` for any 3rd connection).
   - **Burn-After-3 Failed Joins**: 3 invalid `hostCap` attempts, invalid `resumeToken` attempts, blocked extra peers, or `auth_fail` reports from the Host permanently burn the room (`410 ROOM_BURNED` / WS close `4403`).
   - **Message Frame Cap**: **16 KB (`16,384` bytes)** strict maximum WebSocket frame (`4413 PAYLOAD_TOO_LARGE` closes immediately without forwarding).
   - **Rate Limits**: Per-IP HTTP limit (`30` requests / `60s` → `429`) and per-room WS frame limit (`60` frames / `10s` → `4429`).
3. **Membership-Gated TURN Minting**: `POST /v1/turn` requires a valid active `roomId` + `memberToken` (`timingSafeEqual` / constant-time check). Unauthenticated callers receive `403 TURN_MEMBERSHIP_REQUIRED`; burned or expired rooms return `410`.
4. **Zero Payload Body Logging**: Structured logs contain only `{ ts, level, event, roomIdHash, role, status, code, bytes }` where `roomIdHash` is a 12-hex truncated SHA-256 of `roomId`. Raw SDP, ICE candidates, `hostCap`, `memberToken`, `resumeToken`, and display names are never logged.

> **Symmetric NAT Note**: Across carrier-grade NAT (CGNAT) or symmetric corporate firewalls where direct STUN hole-punching fails, a real TURN backend (`COTURN_SHARED_SECRET` + `COTURN_URLS` OR Cloudflare Calls TURN) is required for WebRTC media/DataChannel connectivity. Without configured TURN secrets, `POST /v1/turn` returns `503 TURN_NOT_CONFIGURED`.

---

## 2. Option A: Deploy to Cloudflare Workers + Durable Objects (Recommended Free/Low-Cost Tier)

`relay/worker.ts` + `relay/room.ts` uses the **Durable Object WebSocket Hibernation API** (`state.acceptWebSocket`), so connected idle signaling rooms consume zero active duration billing.

### Prerequisites
- Cloudflare account + Wrangler CLI (`npx wrangler --version`)
- Authenticated session (`npx wrangler login`)

### Steps
```bash
cd relay
npx wrangler deploy
```

Set TURN secrets in Wrangler (choose **Option 1** or **Option 2**; never put secrets inside `wrangler.toml`):

```bash
# Option 1: Self-hosted coturn static-auth-secret (RFC REST HMAC-SHA1)
npx wrangler secret put COTURN_SHARED_SECRET
npx wrangler secret put COTURN_URLS
# Example COTURN_URLS value:
# turns:turn.example.com:5349?transport=tcp,turn:turn.example.com:3478?transport=udp

# Option 2: Cloudflare Calls TURN API
npx wrangler secret put CF_TURN_KEY_ID
npx wrangler secret put CF_TURN_API_TOKEN
```

Verify deployment:
```bash
curl https://<your-worker>.workers.dev/health
# {"ok":true,"service":"cybershield-relay","version":"v1"}
```

---

## 3. Option B: Self-Host on Node.js (`relay/node-server.js` — VPS, Fly.io, Render, Railway)

`relay/node-server.js` implements the exact same HTTP/WS state machine using only Node.js built-ins and the already-installed `ws` package (`npm ci --omit=dev`).

### Environment Variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `8787` | TCP listen port |
| `HOST` | No | `0.0.0.0` (CLI) | Bind address (run behind TLS reverse proxy / Fly TLS terminator) |
| `COTURN_SHARED_SECRET` | Optional* | `""` | Shared static secret matching `coturn` `static-auth-secret` |
| `COTURN_URLS` | Optional* | `""` | Comma-separated `turns:` / `turn:` URIs returned by `POST /v1/turn` |
| `CF_TURN_KEY_ID` | Optional* | `""` | Cloudflare Calls TURN Key ID (alternative to `coturn`) |
| `CF_TURN_API_TOKEN` | Optional* | `""` | Cloudflare Calls TURN API bearer token |
| `RELAY_ROOM_TTL_MS` | No | `600000` | Room lifetime in ms (default 10 minutes) |
| `RELAY_HTTP_RATE_MAX` | No | `30` | Max HTTP/upgrade requests per IP per 60s window |
| `RELAY_WS_RATE_MAX` | No | `60` | Max WS frames per room per 10s window |

*\*Configure either `COTURN_*` or `CF_TURN_*` if TURN relay fallback is desired.*

### Run Behind HTTPS / WSS Reverse Proxy
```bash
PORT=8787 \
HOST=127.0.0.1 \
COTURN_SHARED_SECRET="<32-byte-hex-secret>" \
COTURN_URLS="turns:turn.example.com:5349?transport=tcp,turn:turn.example.com:3478?transport=udp" \
node relay/node-server.js
```

Always terminate TLS (`https://` / `wss://`) at your edge/reverse proxy (Cloudflare, Caddy, Nginx, Fly.io, Render) before pointing CyberShield clients at a public relay URL.

---

## 4. `coturn` Configuration Snippet (If Self-Hosting TURN)

In `/etc/turnserver.conf` (see also [TURN_SETUP.md](./TURN_SETUP.md)):
```ini
use-auth-secret
static-auth-secret=<SAME_SECRET_AS_COTURN_SHARED_SECRET>
realm=turn.example.com
listening-port=3478
tls-listening-port=5349
cert=/etc/letsencrypt/live/turn.example.com/fullchain.pem
pkey=/etc/letsencrypt/live/turn.example.com/privkey.pem
no-tlsv1
no-tlsv1_1
no-multicast-peers
no-loopback-peers
```

The relay mints ephemeral `username = "<expiryUnix>:<roomId>"` and `credential = base64(HMAC-SHA1(COTURN_SHARED_SECRET, username))` scoped to the remaining room TTL (capped at `<= 600s`).
