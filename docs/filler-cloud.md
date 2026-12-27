# Filler Cloud: reporting applications

"Mark as applied" is the extension's only sign that an application went out, so that is what it reports to the person's Filler
account. The server's side is FillerCloud `docs/contract.md`, 3.

**The address** is built in: `BUILT_IN_ADDRESS` in `features/cloud/address.ts`, the only place, for FillerAgent too. Settings →
Filler account → Server overrides it, after asking the server there. Without either nothing is stored or sent. The server lets any
Chrome extension call it with a token, so there is nothing to set there.

- `features/cloud/usage-queue.ts`: the queue and all its rules, shared with FillerAgent (what they are: its `docs/cloud.md`).
- `features/cloud/usage-id.ts`: the id made from the posting's address, the same in both apps. Changing it, or `posting-key.ts`, counts applications twice.
- `features/cloud/limit-policy.ts`: whether having no applications left may keep one from being sent. Today it may not.
- `features/cloud/plan.ts`: what is left on the account, and switching to one's own key and Drive and back. Shared too.
- `features/cloud/usage.ts`: this extension's storage and sign-in. Panels only write to the queue.
- `background/cloud.ts`: the service worker alone sends it, brought back by an alarm.
