<div align="center">

<img src="frontend/public/icon-512.png" width="120" height="120" alt="Lumio Logo" />

# Lumio

**Your private cloud cinema, Google Drive studio, and AI-subtitled media hub — on Web & Android.**

*Self-hosted, ad-free, fast, and easy to set up — even if it's your very first server.*

<p>
  <a href="https://github.com/HummaX/Lumio/releases/download/android-latest/Lumio-Android.apk">
    <img src="https://img.shields.io/badge/Download_Android_App-Lumio_APK-8b5cf6?style=for-the-badge&logo=android&logoColor=white" alt="Download Lumio Android APK" />
  </a>
  <a href="https://github.com/HummaX/Lumio/actions/workflows/build-android-apk.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/HummaX/Lumio/build-android-apk.yml?style=for-the-badge&label=Android_Build&logo=githubactions&logoColor=white" alt="Android Build Status" />
  </a>
  <img src="https://img.shields.io/badge/Self--Hosted-Docker_Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker Compose" />
  <img src="https://img.shields.io/badge/Streaming-Go_32MB_Sidecar-00ADD8?style=for-the-badge&logo=go&logoColor=white" alt="Go Streamer" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-22c55e?style=for-the-badge" alt="MIT License" />
  </a>
</p>

<p>
  <a href="#-what-lumio-does">Features</a> •
  <a href="#-install-the-android-app">Android App</a> •
  <a href="#-set-up-your-server-5-minutes">5-Min Server Setup</a> •
  <a href="#-connect-drive-ai-subtitles--vpn">Connect Services</a> •
  <a href="docs/DOCUMENTATION.md">Full Docs</a> •
  <a href="docs/API.md">API Reference</a> •
  <a href="#-everyday-commands--troubleshooting">Troubleshooting</a>
</p>

</div>

---

## ✨ What Lumio Does

Lumio turns any cheap Linux VPS into your own **private Netflix + Google Drive media studio + AI subtitle generator**, accessible from any browser and our native Android app.

| Feature | What You Get (in Plain English) |
| :--- | :--- |
| 🎬 **Private Cinema & Player** | Stream movies and series smoothly over a dedicated **Go 32 MB burst streamer** with instant seeking, animated Prism loader, scene bookmarks, Dark & Light themes, and a gesture-driven Android ExoPlayer *(hold for 2× speed, double-tap ±10s, swipe brightness/volume, auto-portrait)*. |
| ☁️ **Google Drive Studio** | Connect one or multiple Google Drive accounts (`My Drive`, `Recent`, `Starred`, `Shared`, `Trash`, `Storage Insights` & duplicate finder). Stream videos **directly from Google Drive** without filling your server's disk. |
| 🔥 **Private AI Subtitles & Transcripts** | Generate accurate English subtitles using **Whisper Large V3** on your own free/pro Google Colab GPU (`T4` / `L4` / `A100`) with **lossless 16 kHz FLAC** audio so even quiet whispers and breaths are captured. Includes live `CC` badges, tap-to-seek interactive transcripts, and offline bundled captions. |
| 🔒 **Private Vault** | A separate, role-locked hidden Vault isolated from your main library — complete with dedicated `vault/` and `subtitlevault/` Google Drive folder backups and auto-restore if you ever move to a new server. |
| 👥 **Multi-User & Zero-Quota Shared Cache** | Invite family or friends with per-user permissions and storage limits. If two users download the same movie, Lumio serves it from **Shared Cache** instantly and counts **0 GB** against the second user's quota. |
| 🛡️ **Ad-Free Mobile Browser** | Built-in Android browser with native ad & popup blocking (auto-updating filter lists), 1-tap popup Block/Allow, background tab freeze to save RAM/battery, and direct offline downloads. |
| ⚡ **Admin Control Plane** | Live CPU, RAM, storage, and Go-Streamer metrics; persisted Playback Health analytics; 1-click browser **WireGuard VPN** setup; Colab AI queue & usage tracking; and real-time notifications. |

---

## 📱 Install the Android App

No Play Store or complicated build steps needed:

1. Tap **[Download Lumio-Android.apk](https://github.com/HummaX/Lumio/releases/download/android-latest/Lumio-Android.apk)** on your Android phone.
2. Open the downloaded file *(if Android asks, allow **"Install unknown apps"** for your browser)*.
3. Launch **Lumio**, enter your server URL (e.g. `https://lumio.yourdomain.com`), and sign in.
4. **Auto-Updates:** Future releases check automatically inside the app — just tap **Update** when prompted.

> **Tip:** Signing in on Desktop Web is just as easy — log in with your **Username & Password**, or generate a 6-digit **Web Login Code** right from the Android app's Settings.

---

## 🚀 Set Up Your Server (5 Minutes)

You only need a fresh **Ubuntu / Debian** VPS (or Linux machine) with `sudo` access. You do **not** need Docker pre-installed — `start.sh` installs and tunes everything automatically.

### Step 1 — Download & Start Lumio

Copy and paste this single command into your server's terminal (SSH):

```bash
git clone https://github.com/HummaX/Lumio.git && cd Lumio && sudo bash start.sh
```

Wait 2–4 minutes while Lumio installs Docker, builds the Web UI + Go Streamer + Backend, mounts the RAM disk for fast streaming, and starts all services.

### Step 2 — Get Your Admin Password

On a brand-new install, Lumio automatically generates a strong random admin password in `.env`. View it with:

```bash
grep '^ADMIN_DEFAULT_PASSWORD=' .env
```

Now open **`http://YOUR_SERVER_IP`** in your browser and sign in as **`admin`** with that password!

---

### Optional (Recommended): Free Automatic HTTPS & Cloud Database

<details>
<summary><strong>🌐 Enable Free Automatic HTTPS with Your Own Domain</strong></summary>

1. Point your domain's DNS **A record** (e.g. `lumio.yourdomain.com`) to your server's IP address.
2. Run this on your server:
   ```bash
   cd ~/Lumio
   DOMAIN=lumio.yourdomain.com sudo -E bash start.sh
   ```
3. Lumio automatically switches to **Caddy** and fetches a free Let's Encrypt SSL certificate — your site is now live at `https://lumio.yourdomain.com`!

*Bonus: Lumio saves your domain in the database so future server moves restore HTTPS automatically.*

</details>

<details>
<summary><strong>☁️ Use MongoDB Atlas (Recommended if You Ever Switch Servers)</strong></summary>

By default, Lumio runs a local MongoDB container on your server. If you prefer a **free cloud database** (so all users, JWT keys, Google Drive links, Colab AI accounts, WireGuard VPN config, HTTPS domain, subtitles, and Vault Drive backups survive server rebuilds automatically):

1. Create a free cluster at [MongoDB Atlas](https://www.mongodb.com/atlas) and copy your `mongodb+srv://...` connection string.
2. Add it to your server's `.env` and restart:
   ```bash
   cd ~/Lumio
   sudo chown "$USER:$USER" .env
   grep -v '^MONGODB_URL=' .env > .env.tmp && mv .env.tmp .env && chmod 600 .env
   echo 'MONGODB_URL=mongodb+srv://USER:PASS@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority&appName=lumio' >> .env
   sudo bash start.sh
   ```
3. `start.sh` automatically detects MongoDB Atlas and shuts down the local MongoDB container to save RAM!

</details>

---

## 🔌 Connect Drive, AI Subtitles & VPN

Everything below is configured **directly inside the web UI** — zero SSH or config file editing required:

1. **☁️ Google Drive Studio**
   - Open **Drive** in the top navigation bar → click **Connect Google Account**.
   - Vault uploads automatically organize into `vault/` (videos) and `subtitlevault/` (subtitles).
2. **🔥 AI Subtitles (Google Colab GPU)**
   - Open **Admin → AI Compute** → click **Connect Google AI Account** and follow the guided 3-step sign-in.
   - Open any video and click **Generate Subtitles** (or click the **CC** icon on any Drive/Vault card). Your VPS needs **0 GB GPU** — Colab spins up an ephemeral GPU, transcribes lossless FLAC audio, saves the `.vtt` / `.srt` tracks, and tears down cleanly when done.
3. **🛡️ WireGuard VPN (Admin Only)**
   - Click the **VPN pill** in the top bar (or open **Admin → Overview → WireGuard VPN Tunnel**) → upload your `wg0.conf`.
   - Your config is encrypted and backed up in MongoDB so moving to a new VPS restores your VPN automatically. Non-admin users never see VPN status.

---

## 🏗️ How Lumio Works Under the Hood

```mermaid
flowchart LR
    Client["Web & Android App"] --> Proxy["Caddy (HTTP/2, HTTP/3, Auto-HTTPS & Gzip)"]
    Proxy -->|"Video / HLS / Drive Streams (32 MB bursts)"| Go["Go Streamer Sidecar"]
    Proxy -->|"API, Auth & Live SSE"| API["FastAPI Backend"]
    API --> Redis["Redis Queue & Pub/Sub"]
    Redis --> Worker["Background Worker (FFmpeg / Transfers)"]
    API --> DB[("MongoDB / Atlas")]
    Go --> Disk[("Local SSD & RAM Disk")]
    Go --> GDrive["Google Drive API"]
    Worker --> Colab["Ephemeral Google Colab GPU (Whisper Large V3)"]
```

> 📖 Looking for the deep dive? Read the **[Complete Documentation](docs/DOCUMENTATION.md)** (architecture, security, storage guard, env vars, mobile & web internals) and the **[Full API Reference](docs/API.md)** (every REST, SSE, HLS & streaming endpoint with safe redacted examples).

---

## 💻 Server Requirements

| Tier | CPU | RAM | Storage (SSD / NVMe) | Network | Best For |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Starter (Minimum)** | 2–4 vCPU | 4 GB *(+ 2 GB swap)* | 50–80 GB | 500 Mbps+ | 1–2 users, mostly Google Drive streaming |
| **Sweet Spot (Recommended)** | 4–8 vCPU | 8–16 GB | 150–300 GB | 1 Gbps+ | Smooth multi-device streaming + local library + Vault |
| **Power / Multi-User** | 8–16 vCPU | 16–32 GB | 500 GB+ | 2–10 Gbps | Heavy parallel downloads, transcodes & multiple users |

> **No GPU required on your VPS!** All AI subtitle transcription runs privately on your connected Google Colab GPU.

---

## 🛠️ Everyday Commands & Troubleshooting

<details>
<summary><strong>🔄 How do I update Lumio to the latest version?</strong></summary>

Run this anytime — **zero data loss** (users, library, Google Drive links, Colab accounts, subtitles, bookmarks, and analytics stay intact):

```bash
cd ~/Lumio && git pull && sudo bash start.sh
```

</details>

<details>
<summary><strong>🩺 How do I check if all containers are healthy?</strong></summary>

```bash
sudo docker ps --format "table {{.Names}}\t{{.Status}}"
curl -s http://127.0.0.1/api/health/ready && echo ""
```

A healthy server returns:
```json
{"status":"ready","checks":{"database":true,"storage":true,"redis":true}}
```

</details>

<details>
<summary><strong>🚨 Fixing "502 Bad Gateway" or "MongoDB Authentication Failed"</strong></summary>

If you see `502 Bad Gateway`, check why `media_backend` stopped:
```bash
sudo docker logs --tail 40 media_backend
```

- **If you see `AuthenticationFailed` and you use MongoDB Atlas:** Make sure your `MONGODB_URL=mongodb+srv://...` line is present in `.env`, then re-run `sudo bash start.sh`.
- **If you just restarted containers:** Wait 5–10 seconds for `media_backend` to finish starting and refresh the page.

</details>

<details>
<summary><strong>🚚 Moving Lumio to a Brand-New VPS</strong></summary>

If you use **MongoDB Atlas**, migrating to a new server takes 1 minute:
1. Clone Lumio on the new VPS and add your `MONGODB_URL=mongodb+srv://...` to `.env`.
2. Run `sudo bash start.sh`.
3. Point your domain's DNS **A record** to the new IP.

Lumio automatically restores your **JWT signing key**, **users**, **HTTPS domain**, **WireGuard VPN config**, **Google Drive & Colab accounts**, **subtitles**, and queues automatic restoration of your **Drive-backed Vault videos**!

</details>

---

## 🔐 Privacy & Security by Design

- **Zero Admin Tracking:** Admin accounts never record IP addresses, device session logs, or playback telemetry.
- **No Access Logs & No Indexing:** Caddy runs without access logs and emits `X-Robots-Tag: noindex, nofollow, noarchive` so visitor IPs, media URLs, and private servers stay off disk and out of search engines.
- **Encrypted Config Backups:** Sensitive configs like WireGuard `wg0.conf` are encrypted before being stored in MongoDB, and all secrets live strictly in your local `.env` (never in Git).
- **Strict Role Isolation:** Non-admin users only see features you grant them; VPN status, Admin Console, and Private Vault remain strictly access-controlled.

---

<div align="center">
  <sub>Made for fast, private, ad-free streaming everywhere — Web & Android. • <a href="CONTRIBUTING.md">Contributing</a> • <a href="CODE_OF_CONDUCT.md">Code of Conduct</a> • <a href="SECURITY.md">Security</a> • <a href="LICENSE">MIT License</a></sub>
</div>
