# Logos node web UI: run it on a CLI node

The same web UI the DAppNode package ships, for a node you run yourself (logosctl +
`blockchain_module`, or the standalone `logos-blockchain-node`). Needs only **Python 3**: no
Node.js, no build, no Docker.

## Install

```
curl -L https://github.com/xAlisher/logos-node-webui/releases/latest/download/logos-node-webui.tar.gz | tar xz
cd logos-node-webui
./run.sh                 # foreground; Ctrl+C to stop
```

Or keep it running across reboots as a systemd user service:

```
./install-service.sh     # creates logos-webui.service and starts it
```

Open `http://<tailscale-ip>:8090`.

## Settings (env vars, for both scripts)

| Var | Default | |
|---|---|---|
| `NODE_API` | `http://127.0.0.1:8080` | the node's HTTP API (`api.backend.listen_address` in `user_config.yaml`) |
| `HOST` | this box's Tailscale IPv4, else `127.0.0.1` | bind address |
| `PORT` | `8090` | |
| `WRITE` | unset (read-only) | `WRITE=1` lets the page send funds, start/stop mining and claim. `serve.py --write` does the same |

Example: `env PORT=8095 NODE_API=http://127.0.0.1:18080 ./run.sh`

## Security

**Read-only by default.** Out of the box the page shows your node but cannot change anything:
`serve.py` forwards only `GET`/`HEAD` to the node and answers every other `/api` request
(`POST`, `PUT`, `DELETE`, `PATCH`, `OPTIONS`) with `403 {"error":"read_only"}`, without
touching the node. The page reads `GET /webui/config` (`{"readOnly": true}`), greys out Send,
Mining, Claim and Auto-claim, and says why.

**To send, mine or claim from the page**, start it with writes on:

```
env WRITE=1 ./run.sh
env WRITE=1 ./install-service.sh     # writes Environment=WRITE=1 into the service
```

For a service you already installed, add a drop-in instead of re-installing:
`~/.config/systemd/user/logos-webui.service.d/write.conf` with `[Service]` and
`Environment=WRITE=1`, then `systemctl --user daemon-reload && systemctl --user restart logos-webui`.

The UI has **no login**, in either mode. Keep it on Tailscale, a VPN or localhost (the default
bind). Set `HOST=0.0.0.0` only on a network you trust, and never together with `WRITE=1`:
anyone who can open the page can then spend from the node's wallet.

## What it does

`serve.py` (stdlib only) serves `dist/` and forwards `/api/*` to `NODE_API` (reads only, unless
`WRITE=1`), streaming responses so live updates work. It answers `/webui/config` itself. `index.html` is sent with `Cache-Control: no-cache`, so a new release shows
without a hard reload.

## Update

Download the new release over the old folder (or into a new one and re-run `./install-service.sh`),
then `systemctl --user restart logos-webui.service`. From 0.1.3 an update makes the page
read-only unless the service has `WRITE=1` (see Security).
