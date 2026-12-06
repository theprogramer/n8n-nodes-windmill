# n8n-nodes-windmill

[n8n](https://n8n.io) community nodes for [Windmill](https://www.windmill.dev): run scripts and flows, read workspace data, and react to Windmill events — in both directions over webhooks.

| Node | What it does |
| --- | --- |
| **Windmill** | Runs scripts and flows through Windmill's webhook endpoints (wait for the result or fire and forget), manages jobs, reads scripts, flows, variables and resources. Usable as an AI Agent tool. |
| **Windmill Trigger** | Receives webhooks **from** Windmill: workspace events (auto-registered) or custom calls from your scripts, flows and error/success handlers. |
| **Windmill Job Trigger** | Polls for completed jobs (all, succeeded or failed), optionally with their result. |

[Installation](#installation) · [Credentials](#credentials) · [Operations](#operations) · [Webhooks](#webhooks-in-both-directions) · [Compatibility](#compatibility) · [Development](#development)

## Installation

Follow the [community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) and install `n8n-nodes-windmill`.

## Credentials

1. In Windmill, open **Account settings → Tokens** and create a token.
2. In n8n, create a **Windmill API** credential:
   - **Base URL**: your instance URL, e.g. `https://windmill.example.com` (`https://app.windmill.dev` for Windmill Cloud), without `/api`.
   - **Workspace**: the workspace **ID** (not its display name).
   - **Token**: the token from step 1.

The credential test calls `GET /api/w/{workspace}/users/whoami`. The **Workspace Events** mode of the trigger changes workspace settings, so it needs a token from a workspace **admin**.

## Operations

**Job**
- **Run Script** / **Run Flow**: pick the script or flow from a list or by path. Arguments are loaded from the schema of the script or flow (**Map Fields**) or sent as **JSON**. Use `"$res:path"` and `"$var:path"` to pass Windmill resources and variables.
  - *Wait for Completion* on: the node queues the job and polls until it ends. It outputs `{ jobId, success, result }`, and the item fails if the job fails (use n8n's *On Error* setting to continue). Options: timeout, poll interval, worker tag, cache TTL, delay.
  - *Wait for Completion* off: it returns `{ jobId }` right away.
- **Get**, **Get Result**, **Cancel**, **Get Many** (filters: path, path prefix, kinds, running, success, dates).

**Script**, **Flow**: Get (with its schema) and Get Many. **Variable**, **Resource**: Get value and Get Many.

## Webhooks in both directions

### n8n → Windmill (sending)

Every Windmill script and flow is a webhook (`POST /api/w/{workspace}/jobs/run/p/{path}` or `/jobs/run/f/{path}`). The **Run Script** and **Run Flow** operations call those endpoints with your credential, so you don't have to build the URL or the auth header yourself.

For long jobs, don't keep the execution waiting: turn *Wait for Completion* off and pass `{{ $execution.resumeUrl }}` as an argument, then add n8n's **Wait** node (*Resume: On Webhook Call*). Have the Windmill script POST its result to that URL when it is done.

### Windmill → n8n (receiving)

**Windmill Trigger → Workspace Events.** When the workflow is activated, the node registers its URL as the workspace webhook (`/workspaces/edit_webhook`) for the events you choose: scripts, flows, apps, resources, variables, folders created/updated/deleted, and tokens about to expire or expired. Windmill doesn't sign these calls, so the node adds a random token to the URL and rejects calls without it (HTTP 401).

> A workspace has **one** webhook. Activating replaces it, and deactivating puts the previous one back (unless someone changed it in the meantime).

**Windmill Trigger → Custom Webhook.** Call n8n from anything that runs in Windmill. Set a **Secret** on the node and store it as a secret variable in Windmill:

```ts
// Windmill TypeScript (Bun) script — e.g. last step of a flow, or a workspace error handler
import * as wmill from 'windmill-client';

export async function main(payload: object) {
  const res = await fetch('https://n8n.example.com/webhook/<id>/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Windmill-Secret': await wmill.getVariable('f/n8n/webhook_secret'),
    },
    body: JSON.stringify({ job_id: process.env.WM_JOB_ID, payload }),
  });
  if (!res.ok) throw new Error(`n8n answered ${res.status}`);
}
```

```python
# Windmill Python script
import os, requests, wmill

def main(payload: dict):
    requests.post(
        "https://n8n.example.com/webhook/<id>/webhook",
        json={"job_id": os.environ.get("WM_JOB_ID"), "payload": payload},
        headers={"X-Windmill-Secret": wmill.get_variable("f/n8n/webhook_secret")},
        timeout=30,
    ).raise_for_status()
```

`Authorization: Bearer <secret>` is accepted too.

**Windmill Job Trigger.** Polls completed jobs. Use it when Windmill can't reach your n8n instance.

## Compatibility

- Built with `@n8n/node-cli` 1.4 and `n8n-workflow` 3.4. Requires **n8n 2.46.1 or later** (it uses `toPathSegment` / `requestPath` and execution-cancellation helpers).
- Checked against the Windmill OpenAPI spec 1.900 (Windmill Cloud and self-hosted).
- No runtime dependencies. It passes the n8n community lint (cloud-eligible strict mode).

## Development

```bash
npm install
npm run dev        # n8n with hot reload (Docker)
npm run lint
npm test           # vitest
npm run build
```

Branching follows **git flow**: work on `feature/*` from `develop`, release through `release/*` into `master`. A pushed version tag publishes to npm with provenance (`.github/workflows/publish.yml`).

## License

[MIT](LICENSE). Windmill is a trademark of Windmill Labs; this package is not affiliated with them.
