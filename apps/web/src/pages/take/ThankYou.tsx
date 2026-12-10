import { Hero } from "./Hero";

export function ThankYou({
  company,
  candidateName,
  autoSubmitted,
  logoUrl,
}: {
  company: string;
  logoUrl: string | null;
  candidateName: string;
  autoSubmitted: boolean;
}) {
  const first = candidateName.trim().split(/\s+/)[0] ?? "";
  return (
    <Hero company={company} logoUrl={logoUrl}>
      <h1>Thank you, {first}!</h1>
      <p>
        {`Your answers were submitted${autoSubmitted ? " when the time ran out" : ""}. The hiring team will review them and contact you.`}
      </p>
    </Hero>
  );
}
