import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Receipt, ShieldCheck, Scale, Tag, Activity, Landmark, ArrowLeftRight, CalendarDays } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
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
  { value: "charges", label: "Charges", short: "Charges", Icon: Receipt, tone: "blue", title: "Charges calculator", Comp: ChargesCalculator },
  { value: "margin", label: "Margin", short: "Margin", Icon: ShieldCheck, tone: "teal", title: "Margin calculator", Comp: MarginCalculator },
  { value: "size", label: "Position size", short: "Size", Icon: Scale, tone: "orange", title: "Position size calculator", Comp: PositionSizeCalculator },
  { value: "price", label: "Option price", short: "Price", Icon: Tag, tone: "purple", title: "Option price and Greeks", Comp: OptionPriceCalculator },
  { value: "iv", label: "IV", short: "IV", Icon: Activity, tone: "pink", title: "IV calculator", Comp: IVCalculator },
  { value: "exercise", label: "Exercise STT", short: "Exercise", Icon: Landmark, tone: "indigo", title: "Exercise STT calculator", Comp: ExerciseSTTCalculator },
  { value: "basis", label: "Futures basis", short: "Basis", Icon: ArrowLeftRight, tone: "green", title: "Futures basis calculator", Comp: FuturesBasisCalculator },
  { value: "lots", label: "Lot & expiry", short: "Lot", Icon: CalendarDays, tone: "slate", title: "Lot size and expiry lookup", Comp: LotExpiryLookup },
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
  // Only calculators you have opened are built; once opened they stay, so your inputs survive a switch.
  const [opened, setOpened] = useState<readonly TabValue[]>([tab]);
  if (!opened.includes(tab)) setOpened([...opened, tab]);
  useDocumentTitle(tab === DEFAULT_TAB ? "Calculators" : `${current.title} · Calculators`);

  const setTab = useCallback(
    (t: string) => {
      const next = new URLSearchParams(params);
      if (t === DEFAULT_TAB) next.delete("tab");
      else next.set("tab", t);
      setParams(next, { replace: true });
    },
    [params, setParams],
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

      <Tabs value={tab} onValueChange={setTab}>
        {/* Every calculator is one tap away: four across on phones, eight on desktop. */}
        <TabsList variant="pills" className="grid grid-cols-4 gap-1.5 [@media(pointer:coarse)]:gap-y-1.5 lg:grid-cols-8" aria-label="Calculators">
          {TABS.map(({ value, label, short, Icon, tone }) => (
            <TabsTrigger
              key={value}
              value={value}
              aria-label={label}
              className="h-[76px] min-w-0 flex-col gap-1.5 rounded-[16px] border-transparent px-1 text-[12.5px] font-medium leading-4 text-foreground data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:shadow-[inset_0_0_0_1px_hsl(var(--foreground))] [@media(pointer:coarse)]:h-[76px] sm:text-[13px]"
            >
              <IconTile icon={Icon} tone={tone} className="h-9 w-9" />
              <span className="max-w-full truncate">{phone ? short : label}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map(({ value, Comp }) => (
          <TabsContent key={value} value={value} forceMount hidden={value !== tab} className="mt-3 sm:mt-4">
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
