import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { formatINR } from "@/lib/options";
import { FAMILIES, RANK_WEIGHTS, type FamilyId, type Idea, type RulesResult } from "@/lib/ideas";
import { cn } from "@/lib/utils";

export interface RulesPanelProps {
  rules: RulesResult;
  failed: Array<{ family: FamilyId; reason: string }>;
  overBudget: Idea[];
  maxMargin: number | null;
  /** Open by default (used when no idea could be shown, so the reasons are visible). */
  defaultOpen?: boolean;
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-1.5 text-headline text-foreground">{title}</h3>
      <ul className="space-y-1.5 text-body-sm text-muted-foreground">{children}</ul>
    </div>
  );
}

/** "How these ideas were chosen": rules that fired, rules skipped (and why), filters and the ranking formula. */
export function RulesPanel({ rules, failed, overBudget, maxMargin, defaultOpen = false }: RulesPanelProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-[20px] border border-border bg-card">
      <CollapsibleTrigger className="flex min-h-11 w-full items-center justify-between gap-3 rounded-[20px] px-4 py-3 text-left focus-visible:shadow-focus focus-visible:outline-none sm:px-5">
        <span>
          <span className="block text-headline text-foreground">How these ideas were chosen</span>
          <span className="block text-body-sm text-muted-foreground">
            {rules.fired.length} rule{rules.fired.length === 1 ? "" : "s"} fired · {rules.skipped.length} skipped for missing data
          </span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-fast", open && "rotate-180")} aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-5 px-4 pb-5 sm:px-5">
        <Group title="Rules that fired">
          {rules.fired.length === 0 ? <li>None today.</li> : null}
          {rules.fired.map((f) => (
            <li key={f.ruleId}>
              <span className="font-medium text-foreground">{f.title}.</span> {f.why}
            </li>
          ))}
        </Group>
        {rules.skipped.length > 0 ? (
          <Group title="Rules skipped">
            {rules.skipped.map((s) => (
              <li key={s.ruleId}>
                <span className="font-medium text-foreground">{s.title}.</span> {s.reason}
              </li>
            ))}
          </Group>
        ) : null}
        {rules.notMatched.length > 0 ? (
          <Group title="Rules checked, not matching today">
            <li>{rules.notMatched.map((n) => n.title).join(" · ")}</li>
          </Group>
        ) : null}
        {rules.filtered.length + failed.length + overBudget.length > 0 ? (
          <Group title="Left out">
            {rules.filtered.map((f) => (
              <li key={`f-${f.family}`}>{f.reason} Turn off "Defined risk only" to include it.</li>
            ))}
            {failed.map((f) => (
              <li key={`x-${f.family}`}>
                <span className="font-medium text-foreground">{FAMILIES[f.family].label}:</span> {f.reason}
              </li>
            ))}
            {overBudget.map((i) => (
              <li key={`b-${i.id}`}>
                <span className="font-medium text-foreground">{i.name}:</span> needs about {formatINR(i.margin, { decimals: 0 })}
                {maxMargin ? `, above your ${formatINR(maxMargin, { decimals: 0 })} cap` : ""}.
              </li>
            ))}
          </Group>
        ) : null}
        <Group title="Ranking">
          <li>
            Score = {RANK_WEIGHTS.utility} × the optimizer's utility (half chance of profit, half max profit ÷ funds required) + {RANK_WEIGHTS.fit} × how well the
            strategy fits the market read + {RANK_WEIGHTS.theta} × daily theta against the worst case.
          </li>
          <li>Strikes follow the Strategy builder's templates (delta and expected-move rules) on the chain's mid prices, one lot each.</li>
        </Group>
      </CollapsibleContent>
    </Collapsible>
  );
}
