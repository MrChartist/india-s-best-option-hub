/**
 * Custom Option Hub icons for every icon name used in the route registry.
 * Legacy lucide-style names (as stored in routes.ts) and new semantic names both resolve.
 */
import {
  AlertsIcon,
  ArrowIcon,
  BacktestIcon,
  CalculatorIcon,
  ContractIcon,
  DashboardIcon,
  EcosystemIcon,
  EventsIcon,
  ExpiryDayIcon,
  FiiDiiIcon,
  FlowIcon,
  FuturesIcon,
  GammaIcon,
  JournalIcon,
  LearnIcon,
  LessonIcon,
  MaxPainIcon,
  OiAnalysisIcon,
  OneCliqIcon,
  OptimizerIcon,
  OptionChainIcon,
  OrdersIcon,
  PaperTradingIcon,
  PositionsIcon,
  ScreenerIcon,
  SettingsIcon,
  StraddleIcon,
  StrategyBuilderIcon,
  VolatilityIcon,
  WatchlistIcon,
  type IconComponent,
} from "@/components/icons";
import { IdeasIcon } from "@/components/ideas/IdeasIcon";

export const ROUTE_ICONS: Record<string, IconComponent> = {
  Activity: FlowIcon,
  BookOpen: LessonIcon,
  Briefcase: PositionsIcon,
  Calculator: CalculatorIcon,
  ChartColumn: OiAnalysisIcon,
  GraduationCap: LearnIcon,
  Landmark: FiiDiiIcon,
  Layers: StrategyBuilderIcon,
  LayoutDashboard: DashboardIcon,
  Magnet: GammaIcon,
  ScanSearch: ScreenerIcon,
  Settings: SettingsIcon,
  Star: WatchlistIcon,
  TableProperties: OptionChainIcon,
  Target: MaxPainIcon,
  Wallet: PaperTradingIcon,
  WandSparkles: OptimizerIcon,
  Waves: VolatilityIcon,
  Zap: ExpiryDayIcon,
  BellRing: AlertsIcon,
  Blocks: EcosystemIcon,
  BookOpenCheck: JournalIcon,
  CalendarDays: EventsIcon,
  ChartCandlestick: FuturesIcon,
  ChartSpline: StraddleIcon,
  History: BacktestIcon,
  ListOrdered: OrdersIcon,
  ExpiryDay: ExpiryDayIcon,
  OneCliq: OneCliqIcon,
  Contract: ContractIcon,
  Gamma: GammaIcon,
  MaxPain: MaxPainIcon,
  Lightbulb: IdeasIcon,
};

/** Icon component for a registry icon name; falls back to an arrow for unknown names. */
export function routeIcon(name: string): IconComponent {
  return ROUTE_ICONS[name] ?? ArrowIcon;
}
