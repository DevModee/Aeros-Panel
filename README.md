# AerosPanel

[![CI](https://github.com/DevModee/Aeros-Panel/actions/workflows/ci.yml/badge.svg)](https://github.com/DevModee/Aeros-Panel/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-mintlify-0087cc)](https://aeros-c1d071c8.mintlify.app)

A lightweight control panel to self-host apps on an old PC, without Docker.

Full documentation: **[aeros-c1d071c8.mintlify.app](https://aeros-c1d071c8.mintlify.app)** (installation, guides, security, and API reference).

It runs as a single Node.js process on Debian/Ubuntu and talks directly to Linux `/sys/class/` sensors, `systemctl`, and `journalctl`, with no background polling overhead when idle.

---

## Screenshots

![Dashboard](docs/dashboard.png)
![Projects List](docs/projects-list.png)
![Terminal](docs/projects-terminal.png)
![Server Info](docs/server-info.png)
![Settings](docs/settings.png)

---

## Why AerosPanel? (Real Measured Idle Footprint)

| Feature | **AerosPanel (measured)** | Docker + Portainer | Coolify | Pterodactyl |
| :--- | :--- | :--- | :--- | :--- |
| **Idle RAM** | **15.3-20.4 MB** cgroup (`v2.3.0`, 1 process) | ~250-450 MB (`dockerd` + container) | ~1.5-2.5 GB+ (Docker + DB + proxy) | ~600 MB-1.2 GB (Panel + Wings + DB + Redis) |
| **Docker Required** | **No (Zero Docker)** | Yes | Yes | Yes |
| **Background Polling Daemons** | **None (on-demand only)** | Yes | Yes | Yes |
| **Native `systemd` Services** | **Yes (1-click templates)** | No | No | No |
| **Hardware Sensors (`/sys/class/`)** | **Native (CPU, RAM, Temp, Battery)** | External agent | Limited | No |
| **1-Click Git Deploy + Live Logs** | **Yes (WebSocket terminal)** | Manual / GitOps add-on | Yes | Manual |
| **Ideal Hardware** | **Old Celeron, 2–4 GB RAM laptop, small VPS** | Mid-range homelab | 4+ GB RAM VPS | Dedicated game server |

> **Real measurement (`v2.3.0`):** Tested on an **Intel Celeron N3060 @ 1.60GHz** (4 GB RAM, Debian 13 trixie): idle cgroup memory measured at **15.3-20.4 MB** (**16.0 MB** post-verification), with `56/58` backend tests passing on-device (`0` failures, `2` non-Linux tests skipped). Earlier `v2.0` baseline on the same host with 8 managed `systemd` services measured **27.1 MB** cgroup idle (`RssAnon` **17.8 MB**, `ps` total RSS **61 MB**). Verify on your own machine anytime with `systemctl status aeros-panel`.

---

## Quick Install (Debian / Ubuntu)

Install and start AerosPanel as a single `systemd` service in one command:

```bash
curl -fsSL https://raw.githubusercontent.com/DevModee/Aeros-Panel/main/scripts/install.sh | sudo bash
```

Or from a local clone:

```bash
sudo ./scripts/install.sh
```

What the installer does:
1. Installs prerequisites and Node.js 22 LTS (if not already present).
2. Builds `frontend` into static files served directly by the Express backend (no Vite dev server in production).
3. Generates a random initial admin password, hashes it with Node's native `scrypt` into SQLite (`aeros.db`), and prints it once at the end.
4. Installs and enables `/etc/systemd/system/aeros-panel.service` with a `MemoryMax=256M` guardrail.
5. Writes an optional `journald` drop-in (`/etc/systemd/journald.conf.d/aeros-limits.conf` with `SystemMaxUse=64M` and `RuntimeMaxUse=32M`) if no journald size cap is already configured (set `AEROS_JOURNALD_LIMITS=0` to skip).

Optional environment overrides:

```bash
AEROS_PORT=8080 AEROS_DIR=/opt/aeros-panel AEROS_MEMORY_MAX=256M AEROS_JOURNALD_LIMITS=1 sudo -E ./scripts/install.sh
```

Reset your admin password from SSH at any time:

```bash
node /opt/aeros-panel/backend/dist/seed.js admin your-new-password
```

---

## Features

- **Single-Process Production Architecture**: Express serves both the API, authenticated WebSocket log stream, and prebuilt React static assets (`frontend/dist`) from one lightweight process.
- **Lightweight Session Auth**: Built-in admin login using Node's native `crypto.scrypt` + `HttpOnly` `SameSite=Lax` session cookies stored in SQLite. Protects all REST endpoints and the WebSocket terminal with zero heavy auth frameworks.
- **1-Click `systemd` Templates**: Create services from ready-made templates (`Node.js / TypeScript`, `Python (FastAPI / Bot)`, `Static / Vite`, `Java / Minecraft`, or `Custom Command`) with `Restart=always`, optional `MemoryMax=`, optional Linux `User=` isolation, and live `.service` preview.
- **1-Click `Deploy / Update`**: Runs `git pull` (or initial `git clone`), installs dependencies only when lockfiles change, executes your build command if configured, and restarts the `systemd` unit, streaming every line live to the built-in WebSocket terminal.
- **GitHub Webhook Auto-Deploy**: Per-project webhook endpoint (`POST /api/webhooks/github/:id`) verified with `X-Hub-Signature-256` (`crypto.timingSafeEqual`). Pushes to the configured branch trigger the deploy pipeline without any polling daemon.
- **Optional Caddy Domain & HTTPS**: Passively detects whether `caddy` is active on the host. When active, lets you map a validated domain to a local port per project via isolated `/etc/caddy/conf.d/aeros-<service>.caddy` snippets and `systemctl reload caddy`.
- **Native `systemd` Timer Backups**: Generates `Type=oneshot` `.service` and persistent `.timer` unit pairs from `Settings` to archive selected `.env` files and SQLite databases into `/var/backups/aeros-panel/` with `0600` permissions, toggled directly via `systemctl enable/disable --now`.
- **Service failure alerts** use `systemd` `OnFailure=` to send a Discord, Telegram, ntfy, or JSON webhook when a managed unit fails. Configure and test alerts in `Settings`. The panel creates `/etc/aeros-panel/alerts.env` with `0600` permissions on save.
- **Native Hardware Telemetry**: Reads CPU, RAM, storage, thermal zones, and laptop battery status directly from Linux `/sys/class/` and OS syscalls.
- **Passive Remote Access Detection**: Checks on demand (zero background daemons) whether **Tailscale**, **Cloudflare Tunnel (`cloudflared`)**, or **Caddy** is active on the host and displays status in `Server Info`.
- **`.env` File Editor**: Edit environment variables directly from the UI and persist them to `<work_dir>/.env`.
- **Optional Aeros Ecosystem Status Feed (`/api/public/status`)**: Disabled by default. Toggle it on from `Settings` (with optional Bearer/`?token=` protection) to expose read-only host metrics and service `up/down` counts to **statuspulse**, **aerosdev.com**, or mobile alert clients.

### Example `/api/public/status` Response

```json
{
  "status": "operational",
  "timestamp": "2026-11-21T18:00:00.000Z",
  "panel": { "name": "AerosPanel", "version": "2.0.0" },
  "host": { "hostname": "celeron-homelab", "uptime": 412800 },
  "metrics": {
    "cpuPercent": 4,
    "memoryPercent": 19.2,
    "memoryUsedMb": 786,
    "memoryTotalMb": 4096,
    "storagePercent": 28.4,
    "temperatureC": 43.5
  },
  "services": {
    "total": 3,
    "up": 3,
    "down": 0,
    "items": [
      { "name": "Discord Bot", "service_name": "discord-bot", "status": "active" }
    ]
  }
}
```

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Terminal.css, Lucide React.
- **Backend**: Node.js, Express 5, TypeScript, SQLite3 (Knex), `ws`, native `crypto.scrypt`, native `systemctl` & `journalctl`.

---

## Local Development

### 1. Backend
```bash
cd backend
npm install
npm run dev
```

### 2. Frontend (with Vite proxy to `/api` and `/ws`)
```bash
cd frontend
npm install
npm run dev
```

### 3. Single-Process Production Build
```bash
cd frontend && npm ci && npm run build
cd ../backend && npm ci && npm run build && npm start
```

On first visit to `http://localhost:3000`, if no admin user exists yet, AerosPanel automatically opens the **Initial Admin Setup** screen.

---

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, verification commands, and architecture rules (zero Docker, ~20-30 MB idle RAM, and security guards).

<a href="https://github.com/DevModee/Aeros-Panel/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=DevModee/Aeros-Panel" alt="Contributors" />
</a>

---

## License

Released under the [MIT License](LICENSE).
