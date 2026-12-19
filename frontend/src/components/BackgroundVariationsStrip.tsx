import { useAssetUrl } from "@/lib/assetStore";
import type { BackgroundVariation } from "@/types/project";

function VariationThumb({
  variation,
  busy,
  onApply,
}: {
  variation: BackgroundVariation;
  busy: boolean;
  onApply: (id: string) => void;
}) {
  const thumbUrl = useAssetUrl(variation.imageUrl);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => onApply(variation.id)}
      title={variation.note || `Switch to the ${variation.engine} reconstruction`}
      className="group flex w-20 flex-col items-center gap-1 rounded-lg border border-(--border-subtle) p-1 hover:border-(--accent) disabled:opacity-40"
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={`${variation.engine} background reconstruction`}
          className="h-10 w-full rounded-md object-cover"
          draggable={false}
        />
      ) : (
        <div className="h-10 w-full rounded-md bg-(--bg-panel)" />
      )}
      <span className="w-full truncate text-center text-[10px] leading-3 text-(--text-muted)">
        {variation.engine} · {Math.round(variation.score * 100)}%
      </span>
    </button>
  );
}

/**
 * Ranked alternative background reconstructions (report §14.9). After a grab the
 * plate uses the best-scoring candidate; the runners-up appear here so switching
 * the fill is one click instead of another model run.
 */
export function BackgroundVariationsStrip({
  variations,
  busy,
  onApply,
  onDismiss,
}: {
  variations: BackgroundVariation[];
  busy: boolean;
  onApply: (id: string) => void;
  onDismiss: () => void;
}) {
  if (variations.length === 0) return null;
  return (
    <div className="pointer-events-auto absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-start gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-overlay) p-2 shadow-(--shadow-e2)">
      <span className="pt-2 text-xs font-medium text-(--text-secondary)">
        Background
        <br />
        options
      </span>
      {variations.map((variation) => (
        <VariationThumb key={variation.id} variation={variation} busy={busy} onApply={onApply} />
      ))}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss background options"
        className="ml-1 h-6 w-6 rounded-md text-(--text-muted) hover:bg-(--bg-panel) hover:text-(--text-primary)"
      >
        ×
      </button>
    </div>
  );
}
