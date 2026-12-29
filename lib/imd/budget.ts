import { finishText, LEVELS, levelGroups, optionsAt } from './levels';
import { round2, type Boq, type PricingRoomItem } from './pricing';

// Fits a design to the client's budget by changing finishes only: never the
// items, sizes or quantities. Pure; every total comes from the pricing engine.

export interface BudgetChange { id: string; room: string; name: string; qty: number; from: string; to: string; options: Record<string, string>; /** With GST; negative = cheaper. */ change: number }
export interface BudgetFit {
  before: number;
  after: number;
  /** The new total is within the budget. */
  fits: boolean;
  /** The least the design can cost with the rooms in `keep` left alone. */
  lowest: number;
  changes: BudgetChange[];
}

/**
 * Over budget: steps finishes down until the design fits, with as few changes
 * as it can. Within budget: steps them up, cheapest first, while money is left.
 */
export function fitBudget(rows: PricingRoomItem[], price: (rows: PricingRoomItem[]) => Boq, budget: number, keep: ReadonlySet<string> = new Set()): BudgetFit {
  type State = { options: Record<string, string>; amount: number };
  const amounts = (list: PricingRoomItem[]) => new Map(price(list).lines.map((l) => [l.id, l.amount]));
  const atLevel = LEVELS.map((level) => rows.map((r) => ({ ...r, options: optionsAt(r, r.catalogItem?.option_groups, level) })));
  const byLevel = atLevel.map(amounts);
  const now = amounts(rows);

  const start = new Map<string, State>();
  const states = new Map<string, State[]>();
  rows.forEach((r, i) => {
    if (!r.catalogItem || keep.has(r.room) || !levelGroups(r.catalogItem.option_groups, r.options).length) return;
    start.set(r.id, { options: r.options ?? {}, amount: now.get(r.id) ?? 0 });
    states.set(r.id, atLevel.map((list, k) => ({ options: list[i].options!, amount: byLevel[k].get(r.id) ?? 0 })));
  });

  const at = new Map(start);
  const total = (chosen: Map<string, State>) => price(rows.map((r) => (chosen.has(r.id) ? { ...r, options: chosen.get(r.id)!.options } : r))).totals.grand_total;
  const before = total(at);
  const lowest = total(new Map([...states].map(([id, list]) => [id, [start.get(id)!, ...list].reduce((a, b) => (b.amount < a.amount ? b : a))])));
  let after = before;

  if (before > budget) {
    while (after > budget) {
      const steps = [...at].flatMap(([id, s]) => {
        const next = states.get(id)!.filter((x) => x.amount < s.amount).sort((a, b) => b.amount - a.amount)[0];
        return next ? [{ id, next, saves: s.amount - next.amount }] : [];
      }).sort((a, b) => a.saves - b.saves);
      if (!steps.length) break;
      // The smallest step that is enough; if none is, the largest.
      const step = steps.find((x) => after - x.saves <= budget) ?? steps[steps.length - 1];
      at.set(step.id, step.next);
      after = total(at);
    }
    // A later, bigger step can make an earlier one needless.
    if (after <= budget) for (const id of [...at.keys()].filter((k) => at.get(k) !== start.get(k)).sort((a, b) => start.get(a)!.amount - at.get(a)!.amount - (start.get(b)!.amount - at.get(b)!.amount))) {
      const trial = new Map(at).set(id, start.get(id)!);
      const t = total(trial);
      if (t <= budget) { at.set(id, start.get(id)!); after = t; }
    }
  } else {
    const spent = new Set<State>();
    for (;;) {
      const step = [...at].flatMap(([id, s]) => {
        const next = states.get(id)!.filter((x) => x.amount > s.amount).sort((a, b) => a.amount - b.amount)[0];
        return next && !spent.has(next) && next.amount - s.amount <= budget - after ? [{ id, next, costs: next.amount - s.amount }] : [];
      }).sort((a, b) => a.costs - b.costs)[0];
      if (!step) break;
      const t = total(new Map(at).set(step.id, step.next));
      if (t <= budget) { at.set(step.id, step.next); after = t; } else spent.add(step.next);
    }
  }

  return {
    before, after, lowest, fits: after <= budget,
    changes: rows.flatMap((r) => {
      const [from, to] = [start.get(r.id), at.get(r.id)];
      if (!from || !to || from === to) return [];
      const groups = r.catalogItem!.option_groups;
      return [{ id: r.id, room: r.room, name: r.name || r.catalogItem!.name, qty: r.qty > 0 ? r.qty : 1, from: finishText(groups, from.options), to: finishText(groups, to.options), options: to.options, change: round2(to.amount - from.amount) }];
    })
  };
}
