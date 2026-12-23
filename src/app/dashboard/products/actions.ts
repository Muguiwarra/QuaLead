"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_PRODUCT,
  PRODUCT_IMAGES_BUCKET,
  sniffImageType,
} from "@/lib/product-images";
import { fmt } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { getCurrentSeller } from "@/lib/seller";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Product, ProductImage } from "@/lib/types";

export type ProductFormState = { error?: string } | undefined;

const schema = z.object({
  name: z.string().trim().min(1, "productName").max(300),
  sku: z.string().trim().max(100).transform((v) => v || null),
  price: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : Number(v.replace(",", "."))))
    .refine((v) => v === null || (Number.isFinite(v) && v >= 0), "productPrice"),
  description: z.string().trim().max(10_000),
  active: z.boolean(),
});

function parse(formData: FormData) {
  return schema.safeParse({
    name: formData.get("name") ?? "",
    sku: formData.get("sku") ?? "",
    price: formData.get("price") ?? "",
    description: formData.get("description") ?? "",
    active: formData.get("active") === "on",
  });
}

/** Schema messages are dictionary keys under `errors`. */
async function issueMessage(key: string | undefined) {
  const { t } = await getI18n();
  return (t.errors as Record<string, string>)[key ?? ""] ?? t.errors.invalid;
}

async function friendly(message: string) {
  const { t } = await getI18n();
  return message.includes("duplicate key") ? t.errors.productDuplicate : message;
}

export async function saveProduct(productId: string | null, _prev: ProductFormState, formData: FormData): Promise<ProductFormState> {
  const parsed = parse(formData);
  if (!parsed.success) return { error: await issueMessage(parsed.error.issues[0]?.message) };

  const { supabase, seller } = await getCurrentSeller();
  if (productId) {
    const { error } = await supabase.from("products").update(parsed.data).eq("id", productId).eq("seller_id", seller.id);
    if (error) return { error: await friendly(error.message) };
    revalidatePath("/dashboard/products");
    redirect("/dashboard/products");
  }

  const created = await createProduct(formData);
  if (created.error || !created.id) return { error: created.error };
  redirect(`/dashboard/products/${created.id}?added=1`);
}

/** Creates a product and returns its id (the form then uploads the selected photos). */
export async function createProduct(formData: FormData): Promise<{ id?: string; error?: string }> {
  const parsed = parse(formData);
  if (!parsed.success) return { error: await issueMessage(parsed.error.issues[0]?.message) };
  const { supabase, seller } = await getCurrentSeller();
  const { data, error } = await supabase
    .from("products")
    .insert({ ...parsed.data, seller_id: seller.id })
    .select("id")
    .single();
  if (error || !data) return { error: error ? await friendly(error.message) : (await getI18n()).t.productForm.errCreate };
  revalidatePath("/dashboard/products");
  return { id: data.id as string };
}

export async function deleteProduct(productId: string) {
  const { supabase, seller } = await getCurrentSeller();
  const { data: images } = await supabase
    .from("product_images")
    .select("storage_path")
    .eq("product_id", productId)
    .returns<Pick<ProductImage, "storage_path">[]>();
  if (images?.length) {
    await createAdminClient().storage.from(PRODUCT_IMAGES_BUCKET).remove(images.map((i) => i.storage_path));
  }
  await supabase.from("products").delete().eq("id", productId).eq("seller_id", seller.id);
  revalidatePath("/dashboard/products");
  redirect("/dashboard/products");
}

// ---------------- Photos ----------------

async function ownProduct(productId: string) {
  const { supabase, seller } = await getCurrentSeller();
  const { data: product } = await supabase.from("products").select("id, seller_id").eq("id", productId).maybeSingle<Pick<Product, "id" | "seller_id">>();
  if (!product || product.seller_id !== seller.id) throw new Error("Product not found");
  return { supabase, seller };
}

export async function uploadProductImage(productId: string, formData: FormData): Promise<{ error?: string }> {
  const { supabase, seller } = await ownProduct(productId);
  const { t } = await getI18n();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: t.errors.noFile };
  if (file.size > MAX_IMAGE_BYTES) return { error: t.errors.fileTooLarge };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImageType(bytes);
  if (!type) return { error: t.errors.fileType };

  const { data: existing } = await supabase
    .from("product_images")
    .select("position")
    .eq("product_id", productId)
    .order("position", { ascending: false })
    .returns<Pick<ProductImage, "position">[]>();
  if ((existing?.length ?? 0) >= MAX_IMAGES_PER_PRODUCT) {
    return { error: fmt(t.errors.maxPhotos, { max: MAX_IMAGES_PER_PRODUCT }) };
  }

  const db = createAdminClient();
  const path = `${seller.id}/${productId}/${randomUUID()}.${type === "image/png" ? "png" : "jpg"}`;
  const { error: upErr } = await db.storage
    .from(PRODUCT_IMAGES_BUCKET)
    .upload(path, bytes, { contentType: type, cacheControl: "31536000", upsert: false });
  if (upErr) return { error: fmt(t.errors.uploadFailed, { error: upErr.message }) };

  const { error } = await db.from("product_images").insert({
    product_id: productId,
    seller_id: seller.id,
    storage_path: path,
    position: (existing?.[0]?.position ?? -1) + 1,
  });
  if (error) {
    await db.storage.from(PRODUCT_IMAGES_BUCKET).remove([path]);
    return { error: error.message };
  }
  revalidatePath(`/dashboard/products/${productId}`);
  revalidatePath("/dashboard/products");
  return {};
}

async function ownImage(imageId: string) {
  const { supabase, seller } = await getCurrentSeller();
  const { data: image } = await supabase.from("product_images").select("*").eq("id", imageId).maybeSingle<ProductImage>();
  if (!image || image.seller_id !== seller.id) throw new Error("Photo not found");
  return image;
}

export async function deleteProductImage(imageId: string) {
  const image = await ownImage(imageId);
  const db = createAdminClient();
  await db.storage.from(PRODUCT_IMAGES_BUCKET).remove([image.storage_path]);
  await db.from("product_images").delete().eq("id", image.id);
  revalidatePath(`/dashboard/products/${image.product_id}`);
  revalidatePath("/dashboard/products");
}

export async function makeMainImage(imageId: string) {
  const image = await ownImage(imageId);
  const db = createAdminClient();
  const { data: first } = await db
    .from("product_images")
    .select("position")
    .eq("product_id", image.product_id)
    .order("position")
    .limit(1)
    .single();
  await db.from("product_images").update({ position: (first?.position ?? 0) - 1 }).eq("id", image.id);
  revalidatePath(`/dashboard/products/${image.product_id}`);
  revalidatePath("/dashboard/products");
}
