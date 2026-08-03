# WhatsApp Cloud API Setup

This project already includes:

- Webhook: `GET/POST /api/whatsapp/webhook`
- Admin chat UI: `OrderWhatsAppChatPanel`
- Android button: `WhatsApp Cloud` in order details
- Android API: `POST /api/operations/whatsapp/send`

## 1. Meta dashboard

1. Open your Meta app.
2. Go to **WhatsApp > API Setup**.
3. Keep these values:

| Item | Your value |
|---|---|
| Phone number ID | `1197068303482805` |
| WABA ID | `1699050027791884` |
| Business display name | `kumeel work` |
| Business number | `+966 54 591 9804` |

4. Create a **System User** token with:
   - `business_management`
   - `whatsapp_business_messaging`
   - `whatsapp_business_management`

5. **Reset App Secret** if it was shared anywhere.

## 2. Create WhatsApp template

In **WhatsApp Manager > Message templates**, create:

- **Name:** `order_update_ar`
- **Category:** Utility
- **Language:** Arabic
- **Body example:**

```text
مرحباً {{1}}، بخصوص طلبكم رقم {{2}}. سنتواصل معكم قريباً من kumeel work.
```

Wait for Meta approval before using reminders outside the 24-hour window.

## 3. Cloudflare secrets

From `edge-api/`:

```bash
npx wrangler secret put WHATSAPP_VERIFY_TOKEN
npx wrangler secret put WHATSAPP_APP_SECRET
npx wrangler secret put WHATSAPP_ACCESS_TOKEN
npx wrangler secret put WHATSAPP_PHONE_NUMBER_ID
```

Suggested values:

| Secret | Value |
|---|---|
| `WHATSAPP_VERIFY_TOKEN` | `kumeel_wa_verify_2026_secure` |
| `WHATSAPP_APP_SECRET` | Meta App Secret |
| `WHATSAPP_ACCESS_TOKEN` | System User permanent token |
| `WHATSAPP_PHONE_NUMBER_ID` | `1197068303482805` |

Optional vars in Worker settings:

| Var | Value |
|---|---|
| `WHATSAPP_GRAPH_VERSION` | `v25.0` |
| `WHATSAPP_DEFAULT_TEMPLATE_NAME` | `order_update_ar` |
| `WHATSAPP_DEFAULT_TEMPLATE_LANGUAGE` | `ar` |

## 4. Apply database migration

```bash
cd edge-api
npx wrangler d1 migrations apply tarkeeb_pro_db --remote
```

This creates table `whatsapp_messages`.

## 5. Configure webhook in Meta

| Field | Value |
|---|---|
| Callback URL | `https://kumeelalnahab.com/api/whatsapp/webhook` |
| Verify token | same as `WHATSAPP_VERIFY_TOKEN` |
| Subscribe to | `messages` |

Test:

```bash
curl -i "https://kumeelalnahab.com/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=YOUR_TOKEN&hub.challenge=12345"
```

Expected: HTTP `200` and body `12345`.

## 6. Deploy

```bash
cd edge-api
npx wrangler deploy

cd ../frontend
npm run build
npx wrangler deploy
```

## 7. Use from website

1. Open `https://kumeelalnahab.com/admin`
2. Open any order
3. Use panel **واتساب Cloud**
4. Click **إرسال تذكير**

## 8. Use from Android app

1. Open app **Settings**
2. Sign in with your `kumeelalnahab.com` email/password
3. Open an order
4. Tap **واتساب Cloud**

Do not use the old personal WhatsApp button for customer reminders if you want to avoid bans.

## 9. Customer opt-in

Before sending reminders, make sure the customer agreed to WhatsApp contact from **kumeel work**.

Best options:

- customer replies to you first
- customer checks an opt-in box when placing the order
- you ask once and they agree in writing

## 10. Troubleshooting

| Problem | Fix |
|---|---|
| Webhook returns `403` | verify token mismatch |
| `hello_world` fails | use your own approved template, not `hello_world` |
| free-text send fails | customer must reply within 24 hours, otherwise use template |
| Android says sign in required | log into website account in app Settings |
| order not found | sync/push order to website first by SO ID |
