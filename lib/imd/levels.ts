import { round2, type Boq, type OptionChoice, type OptionGroup, type PricingRoomItem } from './pricing';

// The same design at three finish levels. A finish belongs to a level by its
// key or by how its name starts ("Good: Laminate", "Better - Veneer", "Best").
// Pure, like the pricing engine: the workspace shows it live, and saving a
// version freezes it next to the version's own BOQ.

export const LEVELS = ['good', 'better', 'best'] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_LABEL: Record<Level, string> = { good: 'Good', better: 'Better', best: 'Best' };

export interface LevelComparison {
  /** The level the design is at now; null when its finishes are a mix. */
  chosen: Level | null;
  /** Amounts include GST; every triple is Good, Better, Best. */
  totals: { taxable: number; gst: number; grand_total: number }[];
  rooms: { name: string; amounts: number[] }[];
  /** Items that have levels, with the finish each level uses. */
  items: { name: string; qty: number; finishes: string[] }[];
  /** Lines that cost the same at every level. */
  same: number;
  /** Of those: lines with levels whose price was typed by hand. */
  typed: number;
}

const NAMED = /^\s*(good|better|best)\s*(?:$|[:–—-]\s*)/i;

function levelOf(c: OptionChoice): Level | undefined {
  return LEVELS.find((l) => l === c.key) ?? (NAMED.exec(c.label)?.[1].toLowerCase() as Level | undefined);
}

/** The group's choice at a level. One it does not have falls back to the next lower, then the next higher. */
function choiceAt(g: OptionGroup, level: Level): OptionChoice | undefined {
  const at = LEVELS.indexOf(level);
  const order = [...LEVELS.slice(0, at + 1).reverse(), ...LEVELS.slice(at + 1)];
  return order.map((l) => g.choices.find((c) => levelOf(c) === l)).find(Boolean);
}

const current = (g: OptionGroup, options: Record<string, string> | undefined) => g.choices.find((c) => c.key === options?.[g.key]) ?? (g.required ? g.choices[0] : undefined);

/** Groups that offer at least two levels. An optional one the design leaves out stays out. */
export function levelGroups(groups: OptionGroup[] | undefined, options: Record<string, string> | undefined): OptionGroup[] {
  return (groups ?? []).filter((g) => new Set(g.choices.map(levelOf).filter(Boolean)).size > 1 && current(g, options));
}

type Finished = Pick<PricingRoomItem, 'options' | 'rate_override'>;
const isTyped = (i: Finished) => typeof i.rate_override === 'number' && Number.isFinite(i.rate_override) && i.rate_override >= 0;

/** An item's options at a level. A hand-typed price covers one finish only, so that item keeps its own. */
export function optionsAt(item: Finished, groups: OptionGroup[] | undefined, level: Level): Record<string, string> {
  const options = { ...(item.options ?? {}) };
  if (!isTyped(item)) for (const g of levelGroups(groups, item.options)) options[g.key] = choiceAt(g, level)!.key;
  return options;
}

const finishName = (c: OptionChoice) => c.label.replace(NAMED, '').trim() || c.label.trim();

/** The finishes chosen in the groups that have levels, e.g. "Better: Natural veneer". */
export const finishText = (groups: OptionGroup[] | undefined, options: Record<string, string> | undefined) => levelGroups(groups, options).map((g) => current(g, options)!.label).join(', ');

/** Price a design at each level; null when none of its items has levels. */
export function compareLevels(rows: PricingRoomItem[], price: (rows: PricingRoomItem[]) => Boq): LevelComparison | null {
  const levelled = rows.filter((r) => levelGroups(r.catalogItem?.option_groups, r.options).length);
  const open = levelled.filter((r) => !isTyped(r));
  if (!open.length) return null;

  const boqs = LEVELS.map((level) => price(rows.map((r) => ({ ...r, options: optionsAt(r, r.catalogItem?.option_groups, level) }))));
  const chosen = LEVELS.find((level) => open.every((r) => levelGroups(r.catalogItem!.option_groups, r.options).every((g) => current(g, r.options)!.key === choiceAt(g, level)!.key))) ?? null;

  const items = new Map<string, LevelComparison['items'][number]>();
  for (const r of open) {
    const groups = levelGroups(r.catalogItem!.option_groups, r.options);
    const finishes = LEVELS.map((level) => groups.map((g) => finishName(choiceAt(g, level)!)).join(', '));
    const name = r.name || r.catalogItem!.name;
    const key = JSON.stringify([name, finishes]);
    const qty = r.qty > 0 ? r.qty : 1;
    const had = items.get(key);
    if (had) had.qty += qty;
    else items.set(key, { name, qty, finishes });
  }

  return {
    chosen,
    totals: boqs.map(({ totals: t }) => ({ taxable: t.taxable, gst: t.gst, grand_total: t.grand_total })),
    rooms: [...new Set(boqs[0].lines.map((l) => l.room))].map((name) => ({
      name,
      amounts: boqs.map((b) => round2(b.lines.reduce((sum, l) => (l.room === name ? sum + l.amount : sum), 0)))
    })),
    items: [...items.values()],
    same: rows.filter((r) => r.catalogItem).length - open.length,
    typed: levelled.length - open.length
  };
}
