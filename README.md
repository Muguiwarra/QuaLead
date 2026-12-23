# Qualead: WhatsApp AI order confirmation and lead qualification for multiple sellers

Each seller connects **their own WhatsApp Cloud API number**, so Meta bills the seller directly. They add their products and store policies, and connect their shop:

- **Orders**: the shop POSTs each order. The customer gets a confirmation template on WhatsApp, and a Gemini agent confirms, edits, or cancels the order and answers questions.
- **Leads**: the seller pushes prospects through the API, and anyone who messages the number from a **click-to-WhatsApp ad** becomes a lead automatically. The agent qualifies them, recommends products from the catalog, and **creates the order**.
- **Status sync**: shops can read order status through the API and receive signed webhooks on `order.created` and `order.status_changed`.
- **Admin**: platform overview, per-seller stats, and suspending a seller.
- **Languages**: the dashboard is in **French, Arabic (right-to-left) and English**. A language switcher sits in the header, and the browser's language is used on the first visit (default: French).

```
Shop ──POST /api/v1/orders──┐                       ┌──▶ seller's status webhook (signed)
Shop ──POST /api/v1/leads───┤                   │
                            ▼                       │
                 Supabase ── WhatsApp template (seller's number) ──▶ Customer / prospect
                    ▲                                                     │ replies (or clicks an ad)
Dashboard ◀─────────┴── Gemini agent (tools) ◀── /api/whatsapp/webhook/{sellerId} ◀──┘
```

## Data model
`sellers` → `products`, `conversations` (one WhatsApp thread per seller and customer phone) → `orders` (+ `order_items`),
`leads`, `messages`, `webhook_deliveries`. RLS lets a seller read only their own rows. All writes go through server code using the service role.

## AI agent tools
| Tool | Effect |
|---|---|
| `confirm_order` / `cancel_order` | Change the order status (and fire the status webhook) |
| `update_order` | Change name, address, note, or items. Catalog products only, so prices can't be negotiated by the customer |
| `create_order` | New confirmed order from the chat. For leads this marks the lead `converted` and fires `order.created` |
| `update_lead` | Qualification notes and product interest, or mark the lead `lost` |
| `send_product_photos` | Sends a product's photos on WhatsApp (when asked, or when presenting a product) |
| `send_voice_note` | Replies with a WhatsApp voice note (Gemini TTS → OGG/Opus via ffmpeg); only when the store enables voice replies |
| `escalate_to_human` | Pauses the AI and flags the conversation in the Inbox |

The agent speaks **Moroccan Darija** by default, in the script the customer uses (Arabic letters or Latin "Arabizi"). If the customer writes in French, English, Arabic or another language, it replies in that language. It uses only the seller's store info, product descriptions, and the ad the customer clicked, and waits about 3.5 s so it answers a burst of messages once.

## Setup

### 1. Supabase
Create a project and apply every file in `supabase/migrations/` in order (`npx supabase db push`).
In **Auth → URL configuration**, set the Site URL and add `https://YOUR-DOMAIN/auth/confirm` to the redirect URLs.

### 2. Environment
Copy `.env.example` to `.env.local` (the same variables go in Vercel). Generate `ENCRYPTION_KEY` with `openssl rand -hex 32` and **never change it** afterwards, or the sellers' stored WhatsApp tokens can no longer be decrypted.

### 3. Run
```bash
npm install
npm run dev                  # use a tunnel (ngrok, cloudflared) so Meta can reach the webhook
npm run build && npm start
```

### 4. Each seller (in the dashboard, Settings)
1. Meta for Developers: create an app with the WhatsApp product and get the **Phone number ID** and **WhatsApp Business Account ID**. Create a **System user permanent token** (`whatsapp_business_messaging` + `whatsapp_business_management`) and copy the **App secret**.
2. Paste them in **Settings → WhatsApp** and click **Save & test**. This checks the number, subscribes the account to webhooks, and checks that the templates exist and are approved.
3. In the Meta app's WhatsApp configuration, set the **webhook callback URL and verify token** shown in Settings and subscribe to `messages`.
4. Create two templates in WhatsApp Manager:
   - `order_confirmation`: `{{1}}` customer name, `{{2}}` store name, `{{3}}` items, `{{4}}` total. Add "أكد ✅" / "إلغاء ❌" (or "Confirm" / "Cancel") quick replies. Example in Darija (template language `ar`):
     > السلام {{1}} 👋 شكرا على الطلبية ديالك من *{{2}}*! 🛍️ {{3}} 💰 المجموع: {{4}}. واش تأكد لينا الطلبية؟ إلا بغيتي تبدل شي حاجة كتب لينا هنا.
   - `lead_followup`: `{{1}}` prospect name, `{{2}}` store name, `{{3}}` product of interest. Example in Darija:
     > السلام {{1}}، معاك {{2}} 👋 شفنا بلي عجبك {{3}}. واش بغيتي تعرف كثر عليه ولا نديرو ليك الطلبية؟
5. Fill in the store information and product descriptions, which are the AI's knowledge. Generate an API key and optionally set a status webhook URL.

### 5. Attachments & voice notes
- **Every attachment a customer sends** (voice notes/audio, photos, videos, documents such as PDF, Word or Excel, and stickers) is downloaded right away, since Meta's links expire after ~5 min. It goes into the **private** `conversation-media` bucket (50 MB per file). Shared contacts and locations are kept as text.
- A fast model (`GEMINI_FAST_MODEL`) transcribes audio, describes photos, stickers and videos, and summarizes PDFs and text files for the history. The agent also receives the latest attachments directly when Gemini can read the format. For other formats (e.g. Word/Excel) it's told the file name and asks the customer if needed.
- Sellers play, view or download attachments in the conversation through `/api/media/{messageId}`. That route serves files only to the seller who owns the conversation, displays only images, audio and video, and sends everything else as a sandboxed download.
- **AI voice replies:** Settings → Voice notes lets the seller choose *Automatic* or *Off*, and pick one of Gemini's 30 voices (with a preview). The TTS model (`GEMINI_TTS_MODEL`) supports Standard and Egyptian Arabic; Darija is understood, but the accent won't be fully Moroccan.
- Voice notes need the `ffmpeg-static` binary. It's shipped only with the WhatsApp webhook function (see `next.config.ts`).

### 6. Webhook retry cron
Failed status webhooks are retried 3 times inline. After that, **`/api/cron/retry-webhooks`** retries them with backoff (5 min, 10, 20 … up to 6 h, max 12 attempts, 3 days). The Supabase **pg_cron** job (migration `20261223000001`) calls it every 5 minutes. After deploying, store the app URL and `CRON_SECRET` in Supabase Vault once (SQL editor):
```sql
select vault.create_secret('https://your-domain.com', 'qualead_app_url');
select vault.create_secret('<same value as CRON_SECRET>', 'qualead_cron_secret');
```
Until both exist, the job does nothing. Any other scheduler can call the endpoint with `Authorization: Bearer $CRON_SECRET`.

### 7. Admin
Add your email to `ADMIN_EMAILS`, sign up with it, and open `/admin`.

## API
Full docs are in the dashboard under **API**.
- `POST /api/v1/orders`, `GET /api/v1/orders?status=&external_id=&updated_since=&limit=`, `GET /api/v1/orders/{id|ext:external_id}`
- `POST /api/v1/leads`, `GET /api/v1/leads/{id|ext:external_id}`
- Outgoing webhooks: `X-Qualead-Signature: sha256=HMAC(secret, "{timestamp}.{body}")`, 3 immediate attempts then scheduled retries (see above), delivery log and manual retry in Settings. URLs must be public `https` (private IPs are blocked).

## Known limits / next steps
- Files over 50 MB are not saved (a note is kept on the message). Word/Excel/PowerPoint contents aren't read by the AI.
- No rate limiting on the public API yet (for example Vercel Firewall or Upstash).
