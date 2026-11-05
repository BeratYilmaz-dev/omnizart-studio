# Modal.com Serverless GPU Worker for Omnizart Studio

This guide explains how to deploy the Omnizart serverless GPU worker to [Modal.com](https://modal.com) to achieve **< 2 second cold starts** and **~25 second transcriptions** on an Nvidia T4 GPU.

---

## 1. Prerequisites

1. Create a free account at [modal.com](https://modal.com) (includes **$30 free compute every month**, enough for ~5,000 songs).
2. Install the Modal CLI on your machine:
   ```bash
   pip install modal
   ```
3. Authenticate with your Modal account:
   ```bash
   modal setup
   ```
   *(This opens a browser tab to create your API token).*

---

## 2. Deploy the Worker App

From the repository root (`omnizart-studio`):

```bash
modal deploy worker/modal_app.py
```

Modal will:
1. Snapshot the `mctlab/omnizart:latest` Docker image.
2. Install worker dependencies (`pretty_midi`, `mido`, `requests`).
3. Deploy the function onto an **Nvidia T4 GPU** instance with a 60-second warm window (`scaledown_window=60`) to optimize compute usage while keeping back-to-back uploads instantaneous.
4. Output your public HTTPS webhook URL, which looks like:
   ```
   https://<username>--omnizart-studio-transcribe.modal.run
   ```

> [!NOTE]
> The webhook endpoint is strictly protected by Bearer token authorization matching your job callback tokens, preventing unauthorized compute usage and SSRF.

---

## 3. Connect to Cloudflare Worker API

Set the webhook secret in your Cloudflare Worker so the API routes all audio uploads to your Modal GPU worker:

```bash
cd api
npx wrangler secret put MODAL_WEBHOOK_URL
# Paste your Modal URL: https://<username>--omnizart-studio-transcribe.modal.run
```

Alternatively, you can set `MODAL_WEBHOOK_URL` in the Cloudflare Dashboard under:
**Workers & Pages $\rightarrow$ omnizart-api $\rightarrow$ Settings $\rightarrow$ Variables and Secrets**.

---

## 4. Automatic Fallback

- **When `MODAL_WEBHOOK_URL` is set:** The Cloudflare API triggers your Modal GPU worker directly. Transcription starts in $< 2$ seconds.
- **When `MODAL_WEBHOOK_URL` is not set or empty:** The Cloudflare API automatically falls back to triggering the GitHub Actions workflow.

