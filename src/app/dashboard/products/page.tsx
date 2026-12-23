import Link from "next/link";
import { getI18n } from "@/i18n/server";
import { intlLocale } from "@/i18n/config";
import { formatMoney } from "@/lib/orders";
import { productImageUrl } from "@/lib/product-images";
import { getCurrentSeller } from "@/lib/seller";
import type { Product, ProductImage } from "@/lib/types";
import { ProductForm } from "./product-form";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.products.title };
}

type Row = Product & { product_images: Pick<ProductImage, "storage_path" | "position">[] };

export default async function ProductsPage({ searchParams }: PageProps<"/dashboard/products">) {
  const { new: isNew } = await searchParams;
  const [{ supabase, seller }, { t, locale }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const { data: products } = await supabase
    .from("products")
    .select("*, product_images(storage_path, position)")
    .eq("seller_id", seller.id)
    .order("name")
    .returns<Row[]>();

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.products.title}</h1>
          <p className="text-sm text-zinc-500">{t.products.subtitle}</p>
        </div>
        {!isNew && <Link href="/dashboard/products?new=1" className="btn-primary">{t.products.add}</Link>}
      </div>

      {isNew && <ProductForm currency={seller.currency} />}

      <div className="card divide-y divide-zinc-100">
        {products?.map((p) => (
          <Link key={p.id} href={`/dashboard/products/${p.id}`} className="flex items-start gap-4 p-4 hover:bg-zinc-50">
            <Thumb images={p.product_images} />
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                <span dir="auto">{p.name}</span>
                {p.sku && <span className="ms-2 font-mono text-xs text-zinc-400">{p.sku}</span>}
                {!p.active && <span className="ms-2 rounded bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-500">{t.products.inactive}</span>}
              </p>
              <p dir="auto" className="mt-0.5 line-clamp-2 text-sm text-zinc-500">
                {p.description || <span className="text-orange-600">{t.products.noDescription}</span>}
              </p>
            </div>
            <span className="whitespace-nowrap text-sm">{formatMoney(p.price != null ? Number(p.price) : null, seller.currency, intlLocale(locale))}</span>
          </Link>
        ))}
        {!products?.length && <p className="p-8 text-center text-sm text-zinc-500">{t.products.empty}</p>}
      </div>
    </div>
  );
}

function Thumb({ images }: { images: Pick<ProductImage, "storage_path" | "position">[] }) {
  const main = [...images].sort((a, b) => a.position - b.position)[0];
  if (!main) return <div className="size-14 shrink-0 rounded-md bg-zinc-100" />;
  return (
    <div className="relative shrink-0">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={productImageUrl(main.storage_path)} alt="" className="size-14 rounded-md object-cover" />
      {images.length > 1 && (
        <span className="absolute -end-1 -bottom-1 rounded-full bg-zinc-900 px-1.5 text-[10px] text-white">{images.length}</span>
      )}
    </div>
  );
}
