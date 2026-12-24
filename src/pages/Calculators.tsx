import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Receipt, ShieldCheck, Scale, Tag, Activity, Landmark, ArrowLeftRight, CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { IconTile } from "@/components/ui/icon-tile";
import { usePhone } from "@/components/strategy/usePhone";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import ChargesCalculator from "@/components/calculators/ChargesCalculator";
import MarginCalculator from "@/components/calculators/MarginCalculator";
import PositionSizeCalculator from "@/components/calculators/PositionSizeCalculator";
import OptionPriceCalculator from "@/components/calculators/OptionPriceCalculator";
import IVCalculator from "@/components/calculators/IVCalculator";
import ExerciseSTTCalculator from "@/components/calculators/ExerciseSTTCalculator";
import FuturesBasisCalculator from "@/components/calculators/FuturesBasisCalculator";
import LotExpiryLookup from "@/components/calculators/LotExpiryLookup";

const TABS = [
  { value: "charges", ask: "What will this trade cost me?", label: "Charges", Icon: Receipt, tone: "blue", title: "Charges calculator", Comp: ChargesCalculator },
  { value: "margin", ask: "How much money do I need?", label: "Margin", Icon: ShieldCheck, tone: "teal", title: "Margin calculator", Comp: MarginCalculator },
  { value: "size", ask: "How many lots can I take?", label: "Position size", Icon: Scale, tone: "orange", title: "Position size calculator", Comp: PositionSizeCalculator },
  { value: "price", ask: "What is this option worth?", label: "Option price", Icon: Tag, tone: "purple", title: "Option price and Greeks", Comp: OptionPriceCalculator },
  { value: "iv", ask: "Is this option expensive?", label: "IV", Icon: Activity, tone: "pink", title: "IV calculator", Comp: IVCalculator },
  { value: "exercise", ask: "Sell before expiry or let it expire?", label: "Exercise STT", Icon: Landmark, tone: "indigo", title: "Exercise STT calculator", Comp: ExerciseSTTCalculator },
  { value: "basis", ask: "Is the future priced fairly?", label: "Futures basis", Icon: ArrowLeftRight, tone: "green", title: "Futures basis calculator", Comp: FuturesBasisCalculator },
  { value: "lots", ask: "Lot size and next expiry dates", label: "Lot & expiry", Icon: CalendarDays, tone: "slate", title: "Lot size and expiry lookup", Comp: LotExpiryLookup },
] as const;
type TabValue = (typeof TABS)[number]["value"];
const DEFAULT_TAB: TabValue = "charges";

export default function Calculators() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab");
  const tab: TabValue = TABS.some((t) => t.value === raw) ? (raw as TabValue) : DEFAULT_TAB;
  const current = TABS.find((t) => t.value === tab) ?? TABS[0];
  // The registry title ("Calculators") leads; other tabs add their own name so history entries differ.
  const phone = usePhone();
  /** Phones start on a list of questions; picking one opens that calculator on its own. */
  const menu = phone && raw === null;
  // Only calculators you have opened are built; once opened they stay, so your inputs survive a switch.
  const [opened, setOpened] = useState<readonly TabValue[]>(menu ? [] : [tab]);
  if (!menu && !opened.includes(tab)) setOpened([...opened, tab]);
  useDocumentTitle(tab === DEFAULT_TAB ? "Calculators" : `${current.title} · Calculators`);

  const setTab = useCallback(
    (t: string) => {
      const next = new URLSearchParams(params);
      if (t === DEFAULT_TAB && !phone) next.delete("tab");
      else next.set("tab", t);
      setParams(next, { replace: true });
    },
    [params, setParams, phone],
  );

  return (
    <div className="w-full space-y-4">
      {phone ? (
        <h1 className="sr-only">Calculators</h1>
      ) : (
        <PageHeader
          variant="compact"
          title="Calculators"
          description="F&O charges with the 2026 STT, SPAN-style margin, position sizing, option fair value and Greeks, implied volatility, exercise STT, futures basis and lot size lookup."
          source={
            <span className="inline-flex items-center gap-1.5 text-body-sm text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-bullish" aria-hidden="true" />
              Runs in your browser · rates from a dated table
            </span>
          }
        />
      )}

      {menu ? (
        <nav aria-label="Calculators">
          <ul className="space-y-2">
            {TABS.map(({ value, label, ask, Icon, tone }) => (
              <li key={value}>
                <button type="button" onClick={() => setTab(value)} className="flex min-h-[64px] w-full items-center gap-3.5 rounded-[16px] border border-border bg-card px-3.5 py-2.5 text-left hover:border-foreground/40 focus-visible:shadow-focus focus-visible:outline-none">
                  <IconTile icon={Icon} tone={tone} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[16px] font-semibold leading-5 tracking-[-0.01em]">{ask}</span>
                    <span className="block text-[13px] leading-[18px] text-muted-foreground">{label}</span>
                  </span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {phone && !menu ? (
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 rounded-full" onClick={() => setParams({}, { replace: true })} aria-label="All calculators">
            <ChevronLeft aria-hidden="true" />
          </Button>
          <IconTile icon={current.Icon} tone={current.tone} />
          <h2 className="min-w-0 text-[20px] font-semibold leading-6 tracking-[-0.02em]">{current.ask}</h2>
        </div>
      ) : null}

      <Tabs value={tab} onValueChange={setTab} className={menu ? "hidden" : undefined}>
        {/* Every calculator is one tap away: four across on phones, eight on desktop. */}
        <TabsList variant="pills" className="grid max-sm:hidden grid-cols-4 gap-1.5 [@media(pointer:coarse)]:gap-y-1.5 lg:grid-cols-8" aria-label="Calculators">
          {TABS.map(({ value, label, Icon, tone }) => (
            <TabsTrigger
              key={value}
              value={value}
              aria-label={label}
              className="h-[76px] min-w-0 flex-col gap-1.5 rounded-[16px] border-transparent px-1 text-[12.5px] font-medium leading-4 text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-primary-ink data-[state=active]:shadow-[inset_0_0_0_1px_hsl(var(--primary))] [@media(pointer:coarse)]:h-[76px] sm:text-[13px]"
            >
              <IconTile icon={Icon} tone={tone} className="h-9 w-9" />
              <span className="max-w-full truncate">{label}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map(({ value, Comp }) => (
          <TabsContent key={value} value={value} forceMount hidden={value !== tab} className="mt-0 sm:mt-4">
            {opened.includes(value) ? <Comp /> : null}
          </TabsContent>
        ))}
      </Tabs>

      <p className="border-t border-border pt-3 text-[13px] leading-[19px] text-muted-foreground">
        Data for education and research. Not investment advice. Charge rates, lot sizes and expiry rules come from a dated table marked for verification; margin is an estimate and actual exchange SPAN may differ. Confirm with your broker before trading.
      </p>
    </div>
  );
}
