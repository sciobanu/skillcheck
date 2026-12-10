import type { ReactElement } from "react";
import { DataProcessingAgreement } from "../legal/DataProcessingAgreement";
import { PrivacyPolicy } from "../legal/PrivacyPolicy";
import { SubProcessors } from "../legal/SubProcessors";
import { TermsOfService } from "../legal/TermsOfService";
import { Landing } from "../pages/landing/Landing";
import { APP_URL } from "./appUrl";

export type SitePage = { path: string; title: string; render: () => ReactElement };

export const LANDING_TITLE = "Vettora · Timed skill assessments for hiring teams";

/** Every page of the static site; each is prerendered to its own HTML file. */
export const SITE_PAGES: SitePage[] = [
  { path: "/", title: LANDING_TITLE, render: () => <Landing appUrl={APP_URL} /> },
  { path: "/privacy", title: "Privacy policy · Vettora", render: () => <PrivacyPolicy /> },
  { path: "/terms", title: "Terms of service · Vettora", render: () => <TermsOfService /> },
  { path: "/dpa", title: "Data-processing agreement · Vettora", render: () => <DataProcessingAgreement /> },
  { path: "/subprocessors", title: "Sub-processors · Vettora", render: () => <SubProcessors /> },
];

/** The page for a path; trailing slashes are ignored and unknown paths get the landing page. */
export function pageFor(path: string): SitePage {
  const clean = path.replace(/\/+$/, "") || "/";
  return SITE_PAGES.find((p) => p.path === clean) ?? SITE_PAGES[0]!;
}
