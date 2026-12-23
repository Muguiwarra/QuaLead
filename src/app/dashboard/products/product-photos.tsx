"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/client";
import { deleteProductImage, makeMainImage } from "./actions";
import { uploadPhotos } from "./photo-upload";

export function ProductPhotos({ productId, images, max }: { productId: string; images: { id: string; url: string }[]; max: number }) {
  const { t } = useI18n();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();
  const remaining = max - images.length;

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    const list = Array.from(files).slice(0, remaining);
    const errs: string[] = [];
    if (files.length > remaining) errs.push(fmt(t.photos.tooMany, { remaining, max }));
    errs.push(...(await uploadPhotos(productId, list, t, (done, total) => setProgress(fmt(t.photos.uploading, { done: Math.min(done + 1, total), total })))));
    setProgress(null);
    setErrors(errs);
    if (input.current) input.current.value = "";
    router.refresh();
  }

  const act = (fn: () => Promise<void>) => startTransition(async () => { await fn(); router.refresh(); });

  return (
    <section id="photos" className="card scroll-mt-20 space-y-4 p-5">
      <div>
        <h2 className="font-medium">{t.photos.title}</h2>
        <p className="text-sm text-zinc-500">{t.photos.subtitle}</p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {images.map((img, i) => (
          <figure key={img.id} className="group relative overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={img.url} alt="" className="aspect-square w-full object-cover" />
            {i === 0 && (
              <span className="absolute start-2 top-2 rounded bg-zinc-900/80 px-1.5 py-0.5 text-[10px] font-medium text-white">{t.photos.main}</span>
            )}
            <figcaption className="absolute inset-x-0 bottom-0 flex justify-between gap-1 bg-gradient-to-t from-black/60 to-transparent p-2 opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
              {i > 0 ? (
                <button type="button" disabled={pending} onClick={() => act(() => makeMainImage(img.id))} className="rounded bg-white/90 px-2 py-0.5 text-xs font-medium">
                  {t.photos.makeMain}
                </button>
              ) : <span />}
              <button
                type="button"
                disabled={pending}
                onClick={() => confirm(t.photos.confirmDelete) && act(() => deleteProductImage(img.id))}
                className="rounded bg-white/90 px-2 py-0.5 text-xs font-medium text-red-700"
              >
                {t.common.delete}
              </button>
            </figcaption>
          </figure>
        ))}

        {remaining > 0 && (
          <button
            type="button"
            disabled={!!progress}
            onClick={() => input.current?.click()}
            className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-zinc-300 text-sm text-zinc-500 hover:border-zinc-400 hover:bg-zinc-50 disabled:opacity-60"
          >
            <span className="text-2xl leading-none">+</span>
            {progress ?? t.photos.add}
          </button>
        )}
      </div>

      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => onFiles(e.target.files)} />
      <p className="hint">{fmt(t.photos.count, { count: images.length, max })}</p>
      {errors.map((e) => (
        <p key={e} className="text-sm text-red-600">{e}</p>
      ))}
    </section>
  );
}
