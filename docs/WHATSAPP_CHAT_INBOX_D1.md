# WhatsApp Chat Inbox on D1

Recommended flow:

1. Meta sends message/status webhooks to `GET/POST /api/whatsapp/webhook`.
2. Worker verifies the webhook and stores inbound messages/status updates in D1.
3. Admin UI reads:
   - `GET /api/operations/whatsapp/conversations`
   - `GET /api/operations/whatsapp/conversations/:phone/messages`
4. Admin sends replies through:
   - `POST /api/operations/whatsapp/send`
5. UI polls every 5 seconds while the inbox modal is open.

This is the best first version because D1 remains the source of truth, the UI is simple and stable, and realtime can be added later with Durable Objects or SSE without changing the data model.

Expected response shapes:

```json
{
  "conversations": [
    {
      "customer_phone": "966545919804",
      "customer_name": "Customer",
      "order_id": "SO123",
      "last_body": "Message preview",
      "last_status": "delivered",
      "last_message_at": "2026-06-17T12:00:00Z",
      "unread_count": 1
    }
  ]
}
```

```json
{
  "messages": [
    {
      "wamid": "wamid.xxx",
      "direction": "outbound",
      "body": "Hello",
      "status": "read",
      "created_at": "2026-06-17T12:00:00Z"
    }
  ]
}
```

Secrets stay in Cloudflare Worker Secrets only:

- `WHATSAPP_VERIFY_TOKEN`
- `WHATSAPP_APP_SECRET`
- `WHATSAPP_ACCESS_TOKEN`
- `WHATSAPP_PHONE_NUMBER_ID`
