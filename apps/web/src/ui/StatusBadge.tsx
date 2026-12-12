import { Badge, type MantineColor } from "@mantine/core";
import type { ReactNode } from "react";

export function StatusBadge({
  status,
  color,
  variant = "light",
  icon,
  title,
  children,
}: {
  status: string;
  color: MantineColor;
  variant?: "light" | "outline";
  icon?: ReactNode;
  title?: string;
  children: ReactNode;
}) {
  return (
    <Badge data-testid="status" data-status={status} color={color} variant={variant} leftSection={icon} title={title}>
      {children}
    </Badge>
  );
}
