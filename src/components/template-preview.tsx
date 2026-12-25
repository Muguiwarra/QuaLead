import type { TemplateComponent } from "@/lib/templates";

const VAR_RE = /(\{\{\s*[A-Za-z0-9_]+\s*\}\})/g;

/** Text with {{variables}} highlighted, or replaced by their values when given. */
function Filled({ text, part, values }: { text: string; part: string; values?: Record<string, string> }) {
  return (
    <>
      {text.split(VAR_RE).map((chunk, i) => {
        const m = /^\{\{\s*([A-Za-z0-9_]+)\s*\}\}$/.exec(chunk);
        if (!m) return <span key={i}>{chunk}</span>;
        const value = values?.[`${part}:${m[1]}`];
        return value ? (
          <span key={i} className="rounded bg-emerald-100 px-0.5">{value}</span>
        ) : (
          <span key={i} className="rounded bg-amber-100 px-0.5 font-mono text-[11px] text-amber-900">{chunk}</span>
        );
      })}
    </>
  );
}

/** WhatsApp-like bubble for a template (no server-only code: usable from client components too). */
export function TemplatePreview({
  components,
  values,
  mediaUrl,
  mediaLabel,
}: {
  components: TemplateComponent[];
  values?: Record<string, string>;
  /** Image to show in an image header. */
  mediaUrl?: string | null;
  /** Shown for video/document headers or when no media is chosen. */
  mediaLabel?: string;
}) {
  const header = components.find((c) => c.type?.toUpperCase() === "HEADER");
  const body = components.find((c) => c.type?.toUpperCase() === "BODY");
  const footer = components.find((c) => c.type?.toUpperCase() === "FOOTER");
  const buttons = components.find((c) => c.type?.toUpperCase() === "BUTTONS")?.buttons ?? [];
  const format = header?.format?.toUpperCase();

  return (
    <div className="max-w-sm rounded-lg bg-[#efeae2] p-3">
      <div className="overflow-hidden rounded-lg bg-white text-sm shadow-sm">
        {format && format !== "TEXT" && (
          mediaUrl && format === "IMAGE" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={mediaUrl} alt="" className="max-h-48 w-full object-cover" />
          ) : (
            <div className="flex h-24 items-center justify-center bg-zinc-100 text-xs text-zinc-500">
              {format === "IMAGE" ? "🖼️" : format === "VIDEO" ? "🎬" : format === "DOCUMENT" ? "📄" : "📍"} {mediaLabel ?? format.toLowerCase()}
            </div>
          )
        )}
        <div className="space-y-1 px-3 py-2">
          {format === "TEXT" && header?.text && (
            <p dir="auto" className="font-semibold"><Filled text={header.text} part="header" values={values} /></p>
          )}
          {body?.text && <p dir="auto" className="whitespace-pre-wrap"><Filled text={body.text} part="body" values={values} /></p>}
          {footer?.text && <p dir="auto" className="text-xs text-zinc-500">{footer.text}</p>}
        </div>
        {buttons.length > 0 && (
          <div className="divide-y divide-zinc-100 border-t border-zinc-100">
            {buttons.map((b, i) => (
              <p key={i} dir="auto" className="px-3 py-1.5 text-center text-sm font-medium text-sky-700">
                {b.type?.toUpperCase() === "URL" ? "↗ " : b.type?.toUpperCase() === "PHONE_NUMBER" ? "📞 " : b.type?.toUpperCase() === "COPY_CODE" ? "⧉ " : "↩ "}
                {b.text ?? b.type}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
