import Link from "next/link";
import { notFound } from "next/navigation";
import { SubmitButton } from "@/components/submit-button";
import { getI18n } from "@/i18n/server";
import { isUuid } from "@/lib/api-auth";
import { MAX_IMAGES_PER_PRODUCT, productImageUrl } from "@/lib/product-images";
import { getCurrentSeller } from "@/lib/seller";
import type { Product, ProductImage } from "@/lib/types";
import { deleteProduct } from "../actions";
import { ProductForm } from "../product-form";
import { ProductPhotos } from "../product-photos";

export default async function EditProductPage({ params, searchParams }: PageProps<"/dashboard/products/[id]">) {
  const { id } = await params;
  const { added, photo_errors } = await searchParams;
  if (!isUuid(id)) notFound();
  const [{ supabase, seller }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const [{ data: product }, { data: images }] = await Promise.all([
    supabase.from("products").select("*").eq("id", id).eq("seller_id", seller.id).maybeSingle<Product>(),
    supabase.from("product_images").select("*").eq("product_id", id).order("position").returns<ProductImage[]>(),
  ]);
  if (!product) notFound();

  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard/products" className="text-sm text-zinc-500 hover:text-zinc-900">{t.products.back}</Link>
        <h1 dir="auto" className="mt-1 text-2xl font-semibold tracking-tight">{product.name}</h1>
        {added && <p className="mt-1 text-sm text-emerald-700">{t.products.added}</p>}
        {photo_errors && <p className="mt-1 text-sm text-orange-700">{t.products.photoErrors}</p>}
      </div>
      <ProductPhotos
        productId={product.id}
        images={(images ?? []).map((i) => ({ id: i.id, url: productImageUrl(i.storage_path) }))}
        max={MAX_IMAGES_PER_PRODUCT}
      />
      <ProductForm product={product} currency={seller.currency} />
      <form action={deleteProduct.bind(null, product.id)}>
        <SubmitButton className="btn-danger" pendingText={t.common.deleting}>{t.products.deleteProduct}</SubmitButton>
        <p className="hint">{t.products.deleteHint}</p>
      </form>
    </div>
  );
}
