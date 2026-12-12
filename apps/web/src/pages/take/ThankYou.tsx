import { Alert, Box } from "@mantine/core";
import { PoweredBy } from "../../ui/PoweredBy";
import { Hero } from "./Hero";
import { useStoredAnswers, type AttemptDriver } from "./useAttempt";

/**
 * The end screen. With `stored` (the link reopened after the submission) it also sends the answers this device
 * still holds for that attempt and names those that arrived too late.
 */
export function ThankYou({
  company,
  candidateName,
  autoSubmitted,
  logoUrl,
  stored,
}: {
  company: string;
  logoUrl: string | null;
  candidateName: string;
  autoSubmitted: boolean;
  stored?: { driver: AttemptDriver; attempt: number };
}) {
  const late = useStoredAnswers(stored?.driver, stored?.attempt);
  const first = candidateName.trim().split(/\s+/)[0] ?? "";
  return (
    <>
      <Hero company={company} logoUrl={logoUrl}>
        <h1>Thank you, {first}!</h1>
        <p>
          {`Your answers were submitted${autoSubmitted ? " when the time ran out" : ""}. The hiring team will review them and contact you.`}
        </p>
      </Hero>
      {late && (
        <Box component="main" maw={760} mx="auto" px={16} pt={24}>
          <Alert color="yellow" role="status">
            {late}
          </Alert>
        </Box>
      )}
      <PoweredBy />
    </>
  );
}
