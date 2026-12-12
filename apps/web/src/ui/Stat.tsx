import { Group, Paper, Text } from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";

/**
 * A tile with a small label (and an optional icon before it); `hero` paints it on the brand gradient, with the
 * dimmed text turned light.
 */
export function Stat({ label, hero, icon, children }: { label: string; hero?: boolean; icon?: ReactNode; children: ReactNode }) {
  const title = (
    <Text size="sm" fw={500} c="dimmed">
      {label}
    </Text>
  );
  return (
    <Paper
      data-testid="stat"
      p="md"
      style={
        hero
          ? ({
              background: "linear-gradient(120deg, var(--hero1), var(--hero2))",
              color: "var(--mantine-color-white)",
              borderColor: "transparent",
              "--mantine-color-dimmed": "color-mix(in srgb, var(--mantine-color-white) 85%, transparent)",
            } as CSSProperties)
          : undefined
      }
    >
      {icon ? (
        <Group gap="sm" wrap="nowrap">
          {icon}
          {title}
        </Group>
      ) : (
        title
      )}
      {children}
    </Paper>
  );
}

/** The big number of a tile; `of` is the smaller "/ total" after it. */
export const Figure = ({ value, of, size = 32 }: { value: ReactNode; of?: ReactNode; size?: number }) => (
  <Text fz={size} lh={1.15} style={{ fontVariantNumeric: "tabular-nums" }}>
    {value}
    {of !== undefined && (
      <Text component="span" fz={18} c="dimmed" ml={4}>
        {of}
      </Text>
    )}
  </Text>
);
