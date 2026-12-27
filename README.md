<div align="center">

<img src="mobile/assets/icon.png" width="112" height="112" alt="Lumio" />

# Lumio

**Your private cinema, Google Drive studio, and GPU-subtitled media hub — Web & Android.**

<p>
  <a href="https://github.com/HummaX/lumio/releases/download/android-latest/Lumio-Android.apk">
    <img src="https://img.shields.io/badge/Download_Lumio-Android_APK-8b5cf6?style=for-the-badge&logo=android&logoColor=white" alt="Download Lumio Android APK" />
  </a>
  <a href="https://github.com/HummaX/lumio/actions/workflows/build-android-apk.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/HummaX/lumio/build-android-apk.yml?style=for-the-badge&label=Android_Build&logo=githubactions&logoColor=white" alt="Android Build Status" />
  </a>
</p>

</div>

---

### ✨ Highlights

- **☁️ Google Drive Studio** — Full multi-account Google Drive workspace (`My Drive`, `Recent`, `Starred`, `Shared`, `Trash`, `Storage Insights` & duplicate finder) with instant Go-powered direct video streaming and zero VPS disk downloads.
- **🔥 Private AI Subtitles & Interactive Transcripts** — Generate English **Whisper Large V3** subtitles privately on your own ephemeral Google Colab GPU (`A100` / `L4` / `T4`) with 4× parallel lossless FLAC extraction, live `CC` badges, YouTube-style synced tap-to-seek transcripts (Web & Android), and auto-bundled offline transcripts.
- **🔒 Private Vault & Cinema Player** — Role-based hidden Vault isolated from your main library, native Android ExoPlayer with gesture controls (2× hold boost, double-tap skip, swipe brightness/volume, auto-portrait, seekbar speech markers, scene bookmarks), and adaptive Dark + Light Web UI.
- **🛡️ Ad-Free Mobile Browser & Reels** — Built-in native ad/popup blocker (weekly auto-updating filter lists), 1-tap popup Block/Allow, background tab memory freeze, and zero-lag offline downloads.
- **⚡ Admin Control Plane** — Live CPU/RAM/Storage/Go-Streamer telemetry, persistent Playback Health analytics, WireGuard VPN monitor, Colab AI Compute CU tracking with retry/resume, real-time Server Notifications, and per-user RBAC permissions.

---

### 🚀 Quick Start

#### 1. Install on Android
Download **[Lumio-Android.apk](https://github.com/HummaX/lumio/releases/download/android-latest/Lumio-Android.apk)**, install, and sign in. Future builds update right inside the app.

#### 2. Deploy Your Server (Ubuntu / Debian VPS)
```bash
git clone https://github.com/HummaX/lumio.git && cd lumio && sudo bash start.sh
```
Open **`http://YOUR_SERVER_IP`** (or set `DOMAIN=app.yourdomain.com` in `.env` for automatic HTTPS via Caddy).

---

### 💻 Recommended Server Specs

| Tier | CPU | RAM | Storage (SSD/NVMe) | Network |
| :--- | :--- | :--- | :--- | :--- |
| **Minimum** | 2–4 vCPU | 4 GB (+ 2 GB swap) | 50–80 GB | 500 Mbps+ |
| **Recommended** | 4–8 vCPU | 8–16 GB | 150–300 GB | 1 Gbps+ |
| **Heavy / Multi-User** | 8–16 vCPU | 16–32 GB | 500 GB+ | 2–10 Gbps |

*AI subtitle transcription runs on your ephemeral Google Colab GPU — your VPS needs **0 GB GPU**.*

---

### 🛠️ Day-to-Day Operations

<details>
<summary><strong>Update server anytime (zero data loss)</strong></summary>

```bash
cd ~/lumio && git pull && sudo bash start.sh
```

Users, MongoDB catalog, Google Drive OAuth links, Colab AI accounts, subtitles, bookmarks, and playback analytics all persist automatically.

</details>

<details>
<summary><strong>Connect Google Drive, Colab AI GPU, or WireGuard VPN</strong></summary>

- **Google Drive:** Open **Drive Studio** (`/drive` or Drive tab) → **Connect Google Account**.
- **Colab AI Subtitles:** Open `/admin` → **AI Compute** → **Connect Google AI Account** (in-app 3-step OAuth, zero SSH needed).
- **WireGuard VPN:** Open `/admin` → **Overview** → upload `wg0.conf` in **WireGuard VPN Tunnel**.

</details>

---

<div align="center">
  <sub>Built for fast, private, ad-free streaming everywhere.</sub>
</div>
