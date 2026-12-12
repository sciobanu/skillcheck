import { Accordion, Group, Text } from "@mantine/core";
import { useId, type ReactNode } from "react";

/** One contained, collapsible section. The heading's name is `title`; `summary` and `right` only describe it. */
export function Fold({
  title,
  summary,
  order = 2,
  defaultOpen = false,
  icon,
  danger,
  right,
  id,
  onToggle,
  children,
}: {
  title: string;
  summary?: ReactNode;
  order?: 2 | 3;
  defaultOpen?: boolean;
  icon?: ReactNode;
  danger?: boolean;
  right?: ReactNode;
  id?: string;
  /** Called when the user opens or closes it. */
  onToggle?: (open: boolean) => void;
  children: ReactNode;
}) {
  const uid = useId();
  const summaryId = `${uid}-summary`;
  const rightId = `${uid}-right`;
  const describedBy = [summary != null && summaryId, right != null && rightId].filter(Boolean).join(" ") || undefined;
  return (
    <Accordion variant="contained" radius="lg" order={order} defaultValue={defaultOpen ? "fold" : null} keepMounted onChange={(v) => onToggle?.(v === "fold")}>
      <Accordion.Item value="fold" style={danger ? { borderColor: "light-dark(var(--mantine-color-red-3), var(--mantine-color-red-8))" } : undefined}>
        <Accordion.Control icon={icon} aria-describedby={describedBy} {...(id ? { "aria-controls": id } : {})}>
          {/* On a phone the summary goes under the title rather than squeezing it. */}
          <Group gap="sm" style={{ rowGap: 2 }}>
            <Text fw={600} component="span" c={danger ? "light-dark(var(--mantine-color-red-9), var(--mantine-color-red-4))" : undefined}>
              {title}
            </Text>
            {summary != null && (
              <Text c="dimmed" size="sm" component="span" id={summaryId} aria-hidden>
                {summary}
              </Text>
            )}
            {right != null && (
              <span id={rightId} aria-hidden style={{ marginInlineStart: "auto" }}>
                {right}
              </span>
            )}
          </Group>
        </Accordion.Control>
        <Accordion.Panel id={id}>{children}</Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}
