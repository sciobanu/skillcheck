import { Alert, Box, Center, Group, Loader, Paper, Text, Title, VisuallyHidden } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate, useParams } from "react-router-dom";
import { getTake } from "../api";
import { BrandScope } from "../theme/BrandScope";
import { PoweredBy } from "../ui/PoweredBy";
import { Intro } from "./take/Intro";
import "./take/take.css";
import { ThankYou } from "./take/ThankYou";
import { forgetStored, hasStored, refused, sendStored, serverDriver } from "./take/useAttempt";

const UNAVAILABLE = "This assessment isn't available right now. The hiring team has been told.";

/** The candidate's pages in the company's brand colour. */
export function TakePage() {
  const { token = "" } = useParams();
  const take = useQuery({ queryKey: ["take", token], queryFn: () => getTake(token), retry: false });
  return (
    <BrandScope brand={take.data?.brandColor}>
      <TakeBody />
    </BrandScope>
  );
}

function TakeBody() {
  const { token = "" } = useParams();
  const driver = useMemo(() => serverDriver(token), [token]);
  const take = useQuery({ queryKey: ["take", token], queryFn: () => getTake(token), retry: false });

  // A retake allowed within the grace minute: the earlier attempt's answers still on this device go out before the
  // new intro. Those the server answered leave the device; those that could not reach it stay for the next visit.
  const [earlier, setEarlier] = useState(() => hasStored(token));
  const available = take.data?.state === "available";
  useEffect(() => {
    if (!available || !earlier) return;
    let live = true;
    driver
      .load()
      .then(
        (v) => sendStored(driver, v.startedAt),
        (err: unknown) => {
          if (refused(err)) forgetStored(token);
        },
      )
      .finally(() => {
        if (live) setEarlier(false);
      });
    return () => {
      live = false;
    };
  }, [available, earlier, driver, token]);

  if (take.isError) {
    return (
      <StateCard title="Assessment">
        <Alert color="red" role="alert">
          {take.error.message}
        </Alert>
      </StateCard>
    );
  }
  if (!take.data || (available && earlier)) {
    return (
      <StateCard title="Assessment">
        <Center role="status">
          <Loader />
          <VisuallyHidden>Loading…</VisuallyHidden>
        </Center>
      </StateCard>
    );
  }
  const view = take.data;
  const { projectName, workspaceName, state } = view;
  if (state === "in_progress") return <Navigate to={`/a/${encodeURIComponent(token)}/test`} replace />;
  if (state === "submitted") {
    return (
      <ThankYou
        company={workspaceName}
        logoUrl={view.logoUrl}
        candidateName={view.candidateName}
        autoSubmitted={view.autoSubmitted}
        // Closed while offline and reopened after the time ran out: what the device still holds goes out now.
        stored={view.startedAt === null ? undefined : { driver, attempt: view.startedAt }}
      />
    );
  }
  if ((state === "available" || state === "waiting") && view.intro) return <Intro token={token} take={{ ...view, intro: view.intro }} />;

  // `available` without an intro has nothing to start.
  const text = {
    available: UNAVAILABLE,
    waiting: "This assessment hasn't opened yet. Come back to the same link later.",
    paused: `${workspaceName} has paused this assessment for now. Your link stays valid, so try again later.`,
    expired: `This link has expired. Ask ${workspaceName} for a new one.`,
    closed: "This assessment is closed.",
    unavailable: UNAVAILABLE,
  }[state];
  return (
    <StateCard title={projectName} company={workspaceName} logoUrl={view.logoUrl}>
      <Text fz={16}>{text}</Text>
    </StateCard>
  );
}

/**
 * A link state without the test (paused, expired, …), the error and the loading card: a card on the brand gradient
 * headed by the company's logo and name (nothing until the company is known); Vettora shows only in the footer.
 */
function StateCard({
  title,
  company,
  logoUrl,
  children,
}: {
  title: string;
  company?: string;
  logoUrl?: string | null;
  children: ReactNode;
}) {
  return (
    <Box component="main" className="take-states">
      <Paper data-testid="state-card" radius="lg" p={36} w={420} maw="100%" shadow="xl">
        {company && (
          <Group data-testid="company-mark" className="take-states-mark" gap={10} mb={24} wrap="nowrap">
            {logoUrl && <img src={logoUrl} alt="" />}
            <Text fz={15} fw={600} truncate>
              {company}
            </Text>
          </Group>
        )}
        <Title order={1} fz={28} lh={1.25} mb={12}>
          {title}
        </Title>
        {children}
      </Paper>
      <PoweredBy onGradient />
    </Box>
  );
}
