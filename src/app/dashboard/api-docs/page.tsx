import { headers } from "next/headers";
import Link from "next/link";
import { getI18n } from "@/i18n/server";
import { env } from "@/lib/env";
import { getCurrentSeller } from "@/lib/seller";

export const metadata = { title: "API" };

function Endpoint({ method, path, children, id }: { method: "GET" | "POST"; path: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="card scroll-mt-20 space-y-3 p-5">
      <h2 className="font-medium">
        <span className={`me-2 rounded px-1.5 py-0.5 font-mono text-xs ${method === "POST" ? "bg-emerald-100 text-emerald-800" : "bg-sky-100 text-sky-800"}`}>
          {method}
        </span>
        <span className="font-mono text-sm">{path}</span>
      </h2>
      {children}
    </section>
  );
}

const Code = ({ children }: { children: string }) => (
  <pre className="overflow-x-auto rounded-md bg-zinc-900 p-4 text-xs leading-relaxed text-zinc-100">{children}</pre>
);

function Fields({ rows }: { rows: [string, string, string][] }) {
  return (
    <table className="w-full text-sm">
      <tbody className="divide-y divide-zinc-100">
        {rows.map(([f, req, d]) => (
          <tr key={f}>
            <td className="py-2 pe-3 align-top font-mono text-xs whitespace-nowrap">{f}</td>
            <td className="py-2 pe-3 align-top text-xs text-zinc-500">{req}</td>
            <td className="py-2 text-zinc-600">{d}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function ApiDocsPage() {
  const [{ seller }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const d = t.apiDocs;
  const h = await headers();
  const base = env.appUrl() ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{d.title}</h1>
        <p className="text-sm text-zinc-500">
          {d.authIntro} <code>Authorization: Bearer YOUR_API_KEY</code>.{" "}
          {!seller.api_key_prefix && (
            <Link href="/dashboard/settings" className="link">{d.generateFirst}</Link>
          )}
        </p>
        <p className="mt-1 text-sm text-zinc-500">{d.errors}</p>
        <nav className="mt-3 flex flex-wrap gap-3 text-sm">
          <a href="#orders" className="link">{d.navOrders}</a>
          <a href="#leads" className="link">{d.navLeads}</a>
          <a href="#webhooks" className="link">{d.navWebhooks}</a>
        </nav>
      </div>

      <Endpoint id="orders" method="POST" path={`${base}/api/v1/orders`}>
        <p className="text-sm text-zinc-600">{d.createOrder}</p>
        <Code>{`curl -X POST ${base}/api/v1/orders \\
  -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" \\
  -d '{
    "external_id": "SHOP-10023",
    "customer_name": "Sara El Amrani",
    "customer_phone": "+212612345678",
    "customer_address": "12 Rue Ibn Sina, Maarif, Casablanca",
    "note": "Call before delivery",
    "items": [
      { "name": "Leather Bag", "quantity": 1 },
      { "name": "SKU-WALLET-01", "quantity": 2 }
    ]
  }'

→ 201 { "order_id": "6b1e…", "status": "pending", "customer_phone": "212612345678",
        "total": 897, "currency": "${seller.currency}", "warnings": [] }`}</Code>
        <Fields
          rows={[
            ["customer_name", t.common.required, d.fCustomerName],
            ["customer_phone", t.common.required, d.fCustomerPhone],
            ["customer_address", t.common.required, d.fCustomerAddress],
            ["items[]", t.common.required, d.fItems],
            ["external_id", t.common.optional, d.fExternalId],
            ["note", t.common.optional, d.fNote],
          ]}
        />
      </Endpoint>

      <Endpoint method="GET" path={`${base}/api/v1/orders/{order_id | ext:your_external_id}`}>
        <p className="text-sm text-zinc-600">{d.getOrder}</p>
        <Code>{`curl ${base}/api/v1/orders/ext:SHOP-10023 -H "Authorization: Bearer YOUR_API_KEY"

→ { "id": "6b1e…", "external_id": "SHOP-10023", "status": "confirmed", "source": "api",
    "customer_name": "…", "customer_phone": "…", "customer_address": "…", "total": 897, "currency": "${seller.currency}",
    "items": [{ "name": "Leather Bag", "quantity": 1, "unit_price": 699 }, …],
    "confirmed_at": "…", "updated_at": "…" }`}</Code>
        <p className="text-sm text-zinc-600">{d.statuses}</p>
      </Endpoint>

      <Endpoint method="GET" path={`${base}/api/v1/orders?status=&external_id=&updated_since=&limit=`}>
        <p className="text-sm text-zinc-600">{d.listOrders}</p>
        <Code>{`curl "${base}/api/v1/orders?updated_since=2026-11-24T10:00:00Z" -H "Authorization: Bearer YOUR_API_KEY"

→ { "data": [ …orders… ], "next_updated_since": "2026-11-24T10:42:13.120Z" }`}</Code>
      </Endpoint>

      <Endpoint id="leads" method="POST" path={`${base}/api/v1/leads`}>
        <p className="text-sm text-zinc-600">{d.createLead}</p>
        <Code>{`curl -X POST ${base}/api/v1/leads \\
  -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" \\
  -d '{
    "external_id": "fb-lead-88231",
    "customer_name": "Youssef",
    "customer_phone": "+212698765432",
    "product": "Leather Bag",
    "extra": { "campaign": "Black Friday", "size": "large" }
  }'

→ 201 { "lead_id": "c41a…", "status": "new", "matched_product_id": "…", "warnings": [] }`}</Code>
        <Fields
          rows={[
            ["customer_phone", t.common.required, d.fLeadPhone],
            ["customer_name", t.common.optional, d.fLeadName],
            ["product", t.common.optional, d.fLeadProduct],
            ["extra", t.common.optional, d.fLeadExtra],
            ["external_id", t.common.optional, d.fLeadExternalId],
          ]}
        />
        <p className="text-sm text-zinc-600">
          <code>GET /api/v1/leads/&#123;lead_id | ext:your_id&#125;</code> {d.getLead}
        </p>
      </Endpoint>

      <section id="webhooks" className="card scroll-mt-20 space-y-3 p-5">
        <h2 className="font-medium">{d.hooksTitle}</h2>
        <p className="text-sm text-zinc-600">{d.hooksIntro}</p>
        <Code>{`POST https://your-shop.com/webhooks/qualead
X-Qualead-Event: order.status_changed
X-Qualead-Delivery: 0f3c…
X-Qualead-Timestamp: 1764000000
X-Qualead-Signature: sha256=…

{
  "id": "0f3c…",
  "event": "order.status_changed",
  "created_at": "2026-11-24T10:42:13.120Z",
  "data": { "order": { "id": "6b1e…", "external_id": "SHOP-10023", "status": "confirmed",
                       "previous_status": "awaiting_confirmation", "source": "api", "lead_id": null,
                       "items": [ … ], "total": 897, … } }
}`}</Code>
        <p className="text-sm text-zinc-600">{d.hooksVerify}</p>
        <Code>{`// Node.js
import crypto from "node:crypto";
const expected = "sha256=" + crypto.createHmac("sha256", process.env.QUALEAD_SECRET)
  .update(\`\${req.headers["x-qualead-timestamp"]}.\${rawBody}\`).digest("hex");
const valid = crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(req.headers["x-qualead-signature"]));`}</Code>
      </section>
    </div>
  );
}
