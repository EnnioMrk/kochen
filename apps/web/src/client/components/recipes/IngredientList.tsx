import type { Ingredient } from "@rezeptor/contracts";
import {
  formatAmount,
  presentAmount,
  scaleAmount,
  unitLabel,
} from "@rezeptor/core";
import { Check, Minus, Plus } from "lucide-react";
import { cn } from "../../lib/utils";
import { IconButton } from "../ui";

export function ServingsStepper({
  value,
  onChange,
  base,
  baseMax,
  compact,
}: {
  value: number;
  onChange: (next: number) => void;
  base?: number;
  /** Upper bound of the base yield, when the recipe states a range. */
  baseMax?: number | null;
  compact?: boolean;
}) {
  const clamp = (next: number) => Math.max(1, Math.min(100, Math.round(next)));
  return (
    <div className="flex items-center gap-2">
      <IconButton
        label="Eine Portion weniger"
        disabled={value <= 1}
        onClick={() => onChange(clamp(value - 1))}
        className={cn(
          "min-h-11 min-w-11 border border-line bg-surface disabled:opacity-40",
          compact ? "size-11" : "size-11",
        )}
      >
        <Minus className="size-4" />
      </IconButton>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={100}
        value={value}
        aria-label="Portionen"
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) onChange(clamp(next));
        }}
        className={cn(
          "rounded-xl border border-line bg-surface text-center tabular-nums outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/15",
          compact ? "w-14 py-2 text-base" : "w-16 py-2.5 text-lg",
        )}
      />
      <IconButton
        label="Eine Portion mehr"
        disabled={value >= 100}
        onClick={() => onChange(clamp(value + 1))}
        className="min-h-11 min-w-11 border border-line bg-surface disabled:opacity-40"
      >
        <Plus className="size-4" />
      </IconButton>
      {base !== undefined && base !== value && (
        <span className="text-xs text-ink-soft">
          statt {base}
          {baseMax && baseMax > base ? `–${baseMax}` : ""}
        </span>
      )}
    </div>
  );
}

/** One ingredient row. Amounts are scaled for display only. */
function IngredientRowBody({
  item,
  factor,
  inline,
}: {
  item: Ingredient;
  factor: number;
  inline?: boolean;
}) {
  const scaled = item.amount === null ? null : scaleAmount(item.amount, item.unit, factor);
  const shown = scaled === null ? null : presentAmount(scaled, item.unit);
  const amountText = shown
    ? [formatAmount(shown.amount), item.unitLabel ?? unitLabel(shown.unit, shown.amount)]
        .filter(Boolean)
        .join(" ")
    : "";
  if (inline) {
    return (
      <span className="min-w-0 flex-1 text-sm leading-relaxed break-words">
        {amountText && <span className="font-medium tabular-nums text-ink">{amountText} </span>}
        <span className="text-ink">{item.name}</span>
        {item.note && <span className="text-ink-soft"> ({item.note})</span>}
      </span>
    );
  }
  return (
    <>
      <span className="w-20 shrink-0 text-right text-sm font-medium tabular-nums text-ink sm:w-24">
        {amountText}
      </span>
      <span className="min-w-0 flex-1 text-sm leading-relaxed break-words">
        <span className="text-ink">{item.name}</span>
        {item.note && <span className="text-ink-soft"> ({item.note})</span>}
      </span>
    </>
  );
}

export function IngredientRows({
  ingredients,
  factor = 1,
  checked,
  onToggle,
  emptyText,
  className,
  inline,
}: {
  ingredients: Ingredient[];
  factor?: number;
  checked?: string[];
  onToggle?: (key: string) => void;
  emptyText?: string;
  className?: string;
  /** Stack the amount with the name. For narrow columns. */
  inline?: boolean;
}) {
  if (ingredients.length === 0) {
    return <p className="text-sm text-ink-soft">{emptyText ?? "Keine Zutaten eingetragen."}</p>;
  }
  return (
    <ul className={cn("divide-y divide-line/60", className)}>
      {ingredients.map((item, index) => {
        const key = item.id ?? item.lineageKey ?? `ingredient-${index}`;
        const isChecked = checked?.includes(key) ?? false;
        if (onToggle) {
          return (
            <li key={key}>
              <button
                type="button"
                onClick={() => onToggle(key)}
                aria-pressed={isChecked}
                className={cn(
                  "tap flex min-h-11 w-full items-start gap-3 px-1 py-2.5 text-left transition",
                  isChecked ? "opacity-45" : "hover:bg-ink/[0.02]",
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border transition",
                    isChecked ? "border-sage bg-sage text-on-sage" : "border-line bg-surface",
                  )}
                >
                  {isChecked && <Check className="size-3.5" />}
                </span>
                <IngredientRowBody item={item} factor={factor} inline={inline} />
              </button>
            </li>
          );
        }
        return (
          <li key={key} className="flex items-start gap-3 px-1 py-2.5">
            <IngredientRowBody item={item} factor={factor} inline={inline} />
          </li>
        );
      })}
    </ul>
  );
}
