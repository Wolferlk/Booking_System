# Temp WhatsApp bridge

Written for: whoever deploys OPS on the PM2 server.

This small process links desk phones to OPS by QR code (the WhatsApp Web protocol, via
[Baileys](https://github.com/WhiskeySockets/Baileys)). The **TEMP_WHATSAPP** button in the
WhatsApp inbox opens `/dashboard/whatsapp/temp`. From there the desk sees the phone's
real groups and sends each booking's pending messages into them.

> Meta does not allow this route for businesses, and it can restrict the number. Link a
> **desk number**: never the Cloud API number (it can't be linked anyway) and never a
> personal phone.

## What it does and doesn't do

| | |
|---|---|
| Database | **None.** OPS owns every DB read and write. |
| Network | Listens on `127.0.0.1` only. Every call needs `WA_WEB_BRIDGE_SECRET`. |
| Secrets read | Only `WA_WEB_*` keys from `../.env`. No DB or API credentials are loaded. |
| Sending | Only when a person presses Send. One send at a time per phone, 8–15 s apart, with "typing…" first. Hard daily cap per phone. |
| Read receipts | Never sent. Opening a chat in OPS does not blue-tick anyone. |
| Copies | One only. A second copy can't bind the port and exits. |
| Phone logins | `wa-web-bridge/.sessions/<phone>/` (mode 0700, git-ignored). "Log out phone" deletes it. |

## Deploy (one time)

From `apple-holidays/` on the server:

```bash
# 1. Add a secret to the app's .env (any random text, 24+ chars), e.g.:
#    WA_WEB_BRIDGE_SECRET=<output of: openssl rand -hex 24>

# 2. Create the two new tables (additive only; prints the target and asks y/N)
bash prisma/sql/apply-temp-whatsapp.sh --check
bash prisma/sql/apply-temp-whatsapp.sh

# 3. Install and start the bridge (Node 20+)
cd wa-web-bridge
npm ci --omit=dev        # or: npm install --omit=dev
pm2 start ecosystem.config.cjs && pm2 save
cd ..

# 4. Rebuild and restart the app so it has the new page and reads the secret
npm install --legacy-peer-deps   # runs prisma generate
npm run build && pm2 restart <app name>
```

Then, as a super admin: open WhatsApp inbox → **TEMP** button → **Link a phone** → scan
the QR from that phone (WhatsApp → Linked devices → Link a device).

## Operating it

- `pm2 logs wa-web-bridge` shows connection status only, never message text.
- Statuses on the phone chip:
  - **Connected**
  - **Waiting for scan**
  - **QR expired**: press *Show a new QR code*
  - **Unlinked**: the phone removed the device
  - **Opened elsewhere**: the same login connected somewhere else, so the bridge stopped
  - **Blocked by WhatsApp**: stop using that number
- Settings (gear icon, super admins): master on/off, daily limit per phone (default 150),
  guest quiet hours (22:00–07:00 in the guest's local time, asks before sending).
- When a guest-audience chat gets a daily plan here, the WhatsApp API daily plan for that
  booking and day is skipped. The other way round, the page shows "Sent by API" and asks
  before sending again.

## Rolling back

`pm2 delete wa-web-bridge` stops it. The page then says the service isn't running, and
nothing else in OPS depends on it. The two `temp_wa_*` tables can stay. They're only read
by this feature and by the "already sent?" check, which treats a missing table as "no".
