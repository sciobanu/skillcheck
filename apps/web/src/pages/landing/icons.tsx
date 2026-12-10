import {
  ArrowLeftRight,
  ArrowRight,
  Bell,
  Building2,
  ChartColumn,
  Check,
  Clock,
  CloudCheck,
  Eye,
  FileCheck,
  FileText,
  Flag,
  FolderPlus,
  Hourglass,
  Keyboard,
  Layers,
  Lock,
  Mail,
  Repeat,
  Send,
  ShieldCheck,
  Shuffle,
  Timer,
  Users,
  WifiOff,
  type LucideIcon,
} from "lucide-react";

/** Line icons for the landing page (Lucide, bundled, so nothing loads from outside). */
const ICONS = {
  check: Check,
  clock: Clock,
  mail: Mail,
  file: FileCheck,
  folder: FolderPlus,
  users: Users,
  send: Send,
  stopwatch: Timer,
  score: ChartColumn,
  shield: ShieldCheck,
  eye: Eye,
  keyboard: Keyboard,
  offline: WifiOff,
  shuffle: Shuffle,
  bell: Bell,
  saved: CloudCheck,
  lock: Lock,
  hourglass: Hourglass,
  consent: FileText,
  flag: Flag,
  arrow: ArrowRight,
  building: Building2,
  swap: ArrowLeftRight,
  layers: Layers,
  repeat: Repeat,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  const Svg = ICONS[name];
  return (
    <Svg
      className={className ? `lp-icon ${className}` : "lp-icon"}
      strokeWidth={1.75}
      aria-hidden="true"
      focusable="false"
    />
  );
}
