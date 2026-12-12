import {
  ArrowRight,
  Ban,
  Check,
  CircleAlert,
  CircleX,
  Eye,
  Flag,
  GraduationCap,
  Hourglass,
  Keyboard,
  LayoutList,
  ListOrdered,
  Play,
  RotateCcw,
  Send,
  Timer,
  Type,
  WifiOff,
  type LucideIcon,
} from "lucide-react";

/**
 * The icons the candidate pages (and the shared parts they reach: StateCard, Toast) draw. Kept apart from the
 * app's full map in Icon.tsx, so the candidate bundle carries only these.
 */
export const CANDIDATE_ICONS = {
  arrow_forward: ArrowRight,
  block: Ban,
  cancel: CircleX,
  check: Check,
  error: CircleAlert,
  flag: Flag,
  format_list_numbered: ListOrdered,
  format_size: Type,
  hourglass_bottom: Hourglass,
  keyboard: Keyboard,
  play_arrow: Play,
  rotate_ccw: RotateCcw,
  school: GraduationCap,
  send: Send,
  timer: Timer,
  view_agenda: LayoutList,
  visibility: Eye,
  wifi_off: WifiOff,
} satisfies Record<string, LucideIcon>;

export type CandidateIconName = keyof typeof CANDIDATE_ICONS;

/** The markup of every icon: decorative, resizable through `.ic` (width and height). */
export function drawIcon(Svg: LucideIcon, size = 24, className?: string) {
  return <Svg size={size} strokeWidth={1.75} className={className ? `ic ${className}` : "ic"} aria-hidden="true" focusable="false" />;
}

/** `Icon` for the candidate pages, limited to their icons. */
export function CandidateIcon({ name, size, className }: { name: CandidateIconName; size?: number; className?: string }) {
  return drawIcon(CANDIDATE_ICONS[name], size, className);
}
