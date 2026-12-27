# Filler Cloud: reporting applications

"Mark as applied" is the extension's only sign that an application went out, so that is what it reports to the person's Filler
account. The server's side is FillerCloud `docs/contract.md`, 3.

**Off until there is an address**: `VITE_FILLER_CLOUD_URL` at build time (`extension/.env.example`). Without one nothing is stored, sent or shown.
The server must list `chrome-extension://<id>` in `CLOUD_APP_ORIGINS`.

- `features/cloud/usage-queue.ts`: the queue and all its rules, shared with FillerAgent (what they are: its `docs/cloud.md`).
- `features/cloud/usage-id.ts`: the id made from the posting's address, the same in both apps. Changing it, or `posting-key.ts`, counts applications twice.
- `features/cloud/limit-policy.ts`: whether a plan's limit may keep an application from being sent. Today it may not.
- `features/cloud/usage.ts`: this extension's storage and sign-in. Panels only write to the queue.
- `background/cloud.ts`: the service worker alone sends it, brought back by an alarm.
