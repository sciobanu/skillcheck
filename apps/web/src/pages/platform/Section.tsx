import { Box } from "@mantine/core";
import type { ReactNode } from "react";
import { Fold } from "../../ui/Fold";

/**
 * A Platform section that opens and closes; closed at first. The header shows the title and a one-line summary, so the
 * page reads at a glance. The body stays mounted while closed (its search and page are kept).
 */
export function Section({ title, summary, children }: { title: string; summary?: ReactNode; children: ReactNode }) {
  return (
    <Box mb="sm">
      <Fold title={title} summary={summary}>
        {children}
      </Fold>
    </Box>
  );
}
