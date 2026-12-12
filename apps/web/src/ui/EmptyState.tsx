import { Paper, Stack, Text, ThemeIcon } from "@mantine/core";
import type { ReactNode } from "react";

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <Paper p="xl" style={{ borderStyle: "dashed" }}>
      <Stack align="center" gap="xs" ta="center">
        {icon && (
          <ThemeIcon variant="subtle" size="xl" radius="xl" aria-hidden>
            {icon}
          </ThemeIcon>
        )}
        <Text fw={600}>{title}</Text>
        {children && (
          <Text c="dimmed" size="sm">
            {children}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}
