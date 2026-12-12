import { Alert, Center, Loader, Paper, Title, VisuallyHidden } from "@mantine/core";
import type { ReactNode } from "react";
import { CandidateIcon as Icon } from "./CandidateIcon";

/** A plain centred card for a page's loading, failed or empty state (no brand panel, no Vettora mark). */
export function StateCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Center component="main" mih="100vh" p="md">
      <Paper p="xl" w={440} maw="100%">
        <Title order={1} fz={28} mb="md">
          {title}
        </Title>
        {children}
      </Paper>
    </Center>
  );
}

/** A spinner that screen readers announce as `text`. */
export function StateLoading({ text }: { text: string }) {
  return (
    <Center role="status">
      <Loader />
      <VisuallyHidden>{text}</VisuallyHidden>
    </Center>
  );
}

/** A red alert (role alert) with the message. */
export function StateError({ message }: { message: string }) {
  return (
    <Alert color="red" variant="light" role="alert" icon={<Icon name="error" size={18} />}>
      {message}
    </Alert>
  );
}
