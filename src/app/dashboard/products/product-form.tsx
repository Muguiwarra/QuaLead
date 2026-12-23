"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/client";
import type { Product } from "@/lib/types";
import { createProduct, saveProduct, type ProductFormState } from "./actions";
import { uploadPhotos } from "./photo-upload";

const MAX_PHOTOS = 8;

function Fields({ product, currency }: { product?: Product; currency: string }) {
  const { t } = useI18n();
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
        <label>
          <span className="label">{t.productForm.name}</span>
          <input name="name" required dir="auto" defaultValue={product?.name} className="input" />
          <span className="hint">{t.productForm.nameHint}</span>
        </label>
        <label>
          <span className="label">{t.productForm.sku}</span>
          <input name="sku" defaultValue={product?.sku ?? ""} className="input font-mono" />
        </label>
        <label>
          <span className="label">{fmt(t.productForm.price, { currency })}</span>
          <input name="price" inputMode="decimal" defaultValue={product?.price ?? ""} className="input" placeholder="199.00" />
        </label>
      </div>
      <label className="block">
        <span className="label">{t.productForm.description}</span>
        <textarea
          name="description"
          rows={8}
          dir="auto"
          defaultValue={product?.description}
          className="input"
          placeholder={t.productForm.descriptionPlaceholder}
        />
        <span className="hint">{t.productForm.descriptionHint}</span>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="active" defaultChecked={product?.active ?? true} className="size-4" />
        {t.productForm.active}
      </label>
    </>
  );
}

/** New product (details + photos) or edit an existing one (photos have their own section). */
export function ProductForm({ product, currency }: { product?: Product; currency: string }) {
  if (!product) return <NewProductForm currency={currency} />;
  return <EditProductForm product={product} currency={currency} />;
}

function EditProductForm({ product, currency }: { product: Product; currency: string }) {
  const { t } = useI18n();
  const [state, action, pending] = useActionState<ProductFormState, FormData>(saveProduct.bind(null, product.id), undefined);
  return (
    <form action={action} className="card space-y-4 p-5">
      <h2 className="font-medium">{t.productForm.detailsTitle}</h2>
      <Fields product={product} currency={currency} />
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">{pending ? t.common.saving : t.productForm.saveChanges}</button>
        <Link href="/dashboard/products" className="btn">{t.common.cancel}</Link>
      </div>
    </form>
  );
}

function NewProductForm({ currency }: { currency: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const picker = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState<{ file: File; url: string }[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Free the preview URLs when leaving the page.
  const liveUrls = useRef(new Set<string>());
  useEffect(() => {
    const urls = liveUrls.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  function addFiles(list: FileList | null) {
    if (!list) return;
    const room = MAX_PHOTOS - photos.length;
    const added = Array.from(list).slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file) }));
    added.forEach((p) => liveUrls.current.add(p.url));
    setPhotos((prev) => [...prev, ...added]);
    if (picker.current) picker.current.value = "";
  }

  function removePhoto(i: number) {
    URL.revokeObjectURL(photos[i].url);
    liveUrls.current.delete(photos[i].url);
    setPhotos((prev) => prev.filter((_, j) => j !== i));
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setStatus(t.productForm.savingProduct);
    const res = await createProduct(new FormData(e.currentTarget));
    if (res.error || !res.id) {
      setStatus(null);
      setError(res.error ?? t.productForm.errCreate);
      return;
    }
    const files = photos.map((p) => p.file);
    const errors = files.length
      ? await uploadPhotos(res.id, files, t, (done, total) => setStatus(fmt(t.productForm.uploadingPhoto, { done: Math.min(done + 1, total), total })))
      : [];
    router.push(`/dashboard/products/${res.id}?added=1${errors.length ? "&photo_errors=1" : ""}`);
  }

  return (
    <form onSubmit={onSubmit} className="card space-y-4 p-5">
      <h2 className="font-medium">{t.productForm.newTitle}</h2>
      <Fields currency={currency} />

      <div>
        <span className="label">{t.photos.title}</span>
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
          {photos.map(({ url }, i) => (
            <div key={url} className="relative overflow-hidden rounded-lg border border-zinc-200">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt="" className="aspect-square w-full object-cover" />
              {i === 0 && <span className="absolute start-1 top-1 rounded bg-zinc-900/80 px-1 text-[10px] text-white">{t.photos.main}</span>}
              <button
                type="button"
                onClick={() => removePhoto(i)}
                className="absolute end-1 top-1 rounded-full bg-white/90 px-1.5 text-xs text-red-700"
                aria-label={t.photos.remove}
              >
                ✕
              </button>
            </div>
          ))}
          {photos.length < MAX_PHOTOS && (
            <button
              type="button"
              onClick={() => picker.current?.click()}
              className="flex aspect-square flex-col items-center justify-center rounded-lg border-2 border-dashed border-zinc-300 text-xs text-zinc-500 hover:border-zinc-400 hover:bg-zinc-50"
            >
              <span className="text-xl leading-none">+</span>
              {t.photos.add}
            </button>
          )}
        </div>
        <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => addFiles(e.target.files)} />
        <span className="hint">{fmt(t.photos.formHint, { max: MAX_PHOTOS })}</span>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex items-center gap-2">
        <button type="submit" disabled={status !== null} className="btn-primary">{status ?? t.products.add}</button>
        <Link href="/dashboard/products" className="btn">{t.common.cancel}</Link>
      </div>
    </form>
  );
}
