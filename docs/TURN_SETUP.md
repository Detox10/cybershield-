# CyberShield TURN Server Deployment (`coturn`)

Attended Remote Support connects directly on a local LAN without cloud relays. When **two computers are on different networks behind symmetric NATs or strict corporate firewalls**, WebRTC requires a **TURN** relay server. CyberShield never bundles third-party public TURN credentials, so you can self-host `coturn` in minutes using the configuration below.

---

## 1. Ready-to-Run `docker-compose.yml`

Save this on a small cloud VM with a public IPv4 address (`YOUR_PUBLIC_IP`) and DNS record (`turn.yourdomain.com`):

```yaml
services:
  coturn:
    image: coturn/coturn:4.6-alpine
    container_name: cybershield-coturn
    restart: unless-stopped
    network_mode: host
    volumes:
      - ./turnserver.conf:/etc/coturn/turnserver.conf:ro
      - ./certs:/etc/coturn/certs:ro
```

---

## 2. `turnserver.conf` (HMAC Time-Limited Credentials + TLS)

Replace `<STRONG_RANDOM_HMAC_SECRET>` with a 32-byte random hex string (`openssl rand -hex 32`):

```ini
listening-port=3478
tls-listening-port=5349
fingerprint
use-auth-secret
static-auth-secret=<STRONG_RANDOM_HMAC_SECRET>
realm=turn.yourdomain.com
external-ip=YOUR_PUBLIC_IP
cert=/etc/coturn/certs/fullchain.pem
pkey=/etc/coturn/certs/privkey.pem
min-port=49152
max-port=65535
no-multicast-peers
no-loopback-peers
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
total-quota=100
stale-nonce=600
```

> Security note: The `denied-peer-ip` rules prevent an external TURN relay from proxying connections back into your VM's private LAN subnets.

---

## 3. Required Firewall Ports

Open these ports on your cloud VM firewall:
- `3478/UDP` and `3478/TCP` (STUN / TURN)
- `5349/TCP` and `5349/UDP` (TURNS encrypted TLS)
- `49152–65535/UDP` (WebRTC media relay port range)

---

## 4. Configure Inside CyberShield Settings

1. Open **Settings -> WebRTC STUN/TURN & Co-Work Transfer Cap**.
2. Set STUN URL: `stun:turn.yourdomain.com:3478`
3. Set TURN URL: `turns:turn.yourdomain.com:5349?transport=tcp`
4. Enter TURN Username & save the encrypted TURN credential into **OS Keychain (`safeStorage`)** under **TURN Server Credential**.
5. Start an Attended Remote Support session and verify `relay` candidate connectivity in the **Connection Diagnostics** panel.
