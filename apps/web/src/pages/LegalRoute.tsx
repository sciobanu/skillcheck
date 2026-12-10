import { Navigate, useParams } from "react-router-dom";
import { DataProcessingAgreement } from "../legal/DataProcessingAgreement";
import { LegalHome } from "../legal/LegalPage";
import { PrivacyPolicy } from "../legal/PrivacyPolicy";
import { SubProcessors } from "../legal/SubProcessors";
import { TermsOfService } from "../legal/TermsOfService";

const SUBPROCESSORS = "/legal/subprocessors";

/** /legal/:doc in the app: the same texts as the public site, linking back to the app. */
export function LegalRoute() {
  return (
    <LegalHome.Provider value="/app">
      <LegalDoc />
    </LegalHome.Provider>
  );
}

function LegalDoc() {
  const { doc } = useParams();
  switch (doc) {
    case "privacy":
      return <PrivacyPolicy subprocessorsHref={SUBPROCESSORS} />;
    case "terms":
      return <TermsOfService />;
    case "dpa":
      return <DataProcessingAgreement subprocessorsHref={SUBPROCESSORS} />;
    case "subprocessors":
      return <SubProcessors />;
    default:
      return <Navigate to="/app" replace />;
  }
}
