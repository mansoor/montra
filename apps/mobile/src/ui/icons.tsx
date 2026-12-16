/**
 * The app's icons (Lucide), by meaning rather than by drawing, so a screen asks for "receipt" and the set can change in
 * one place. Icons are decorative: the control around one carries its label for screen readers.
 */
import {
  CalendarCheck,
  Activity,
  AlertTriangle,
  Banknote,
  Bell,
  BookOpen,
  Briefcase,
  Building2,
  CalendarDays,
  ChartLine,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Eye,
  EyeOff,
  FileCheck,
  FileText,
  Globe,
  Inbox,
  Keyboard,
  Info,
  LayoutGrid,
  Lightbulb,
  Mic,
  List,
  MapPin,
  Lock,
  type LucideIcon,
  Phone,
  House,
  PieChart,
  Plus,
  Receipt,
  ScanLine,
  Search,
  Settings,
  Square,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Target,
  Trash2,
  TrendingUp,
  Upload,
  User,
  Users,
  Wallet,
  WifiOff,
  X,
  Zap,
} from 'lucide-react-native';
import { useTheme } from './theme';

const ICONS = {
  home: House,
  transactions: List,
  add: Plus,
  budget: PieChart,
  more: LayoutGrid,
  search: Search,
  filter: SlidersHorizontal,
  close: X,
  check: Check,
  saved: CircleCheck,
  next: ChevronRight,
  chevronDown: ChevronDown,
  back: ChevronLeft,
  expand: ChevronDown,
  review: Inbox,
  goals: Target,
  cashFlow: TrendingUp,
  calendar: CalendarDays,
  suggestions: Lightbulb,
  accounts: Wallet,
  receipt: Receipt,
  scan: ScanLine,
  business: Briefcase,
  notifications: Bell,
  data: ShieldCheck,
  rentals: Building2,
  payslips: Banknote,
  import: Upload,
  activity: Activity,
  settings: Settings,
  warning: AlertTriangle,
  info: Info,
  offline: WifiOff,
  delete: Trash2,
  category: Tag,
  document: FileText,
  taxForms: FileCheck,
  explore: ChartLine,
  monthReview: CalendarCheck,
  mic: Mic,
  stop: Square,
  keyboard: Keyboard,
  locked: Lock,
  show: Eye,
  hide: EyeOff,
  bill: Zap,
  place: MapPin,
  phone: Phone,
  website: Globe,
  person: User,
  family: Users,
  books: BookOpen,
  ai: Sparkles,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  size = 20,
  color,
  strokeWidth = 2,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  const th = useTheme();
  const Glyph = ICONS[name];
  return (
    <Glyph
      size={size}
      color={color ?? th.text}
      strokeWidth={strokeWidth}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
