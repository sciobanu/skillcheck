import { LegalPage } from "./LegalPage";

export function DataProcessingAgreement({ subprocessorsHref = "/subprocessors" }: { subprocessorsHref?: string }) {
  return (
    <LegalPage title="Data-processing agreement" updated="December 2026">
      <p>
        This agreement is between the company that uses Vettora (the controller) and [Legal entity], [Country] (the processor).
        Contact: [contact address].
      </p>

      <h2>Roles</h2>
      <p>The company is the controller of its candidates' data. Vettora processes that data on the company's behalf.</p>

      <h2>Instructions</h2>
      <p>We process candidate data only to run the service as the company uses it, and on its other written instructions.</p>

      <h2>Confidentiality</h2>
      <p>Everyone who can reach candidate data on our side is bound to keep it confidential.</p>

      <h2>Security</h2>
      <ul>
        <li>Data is encrypted in transit and at rest.</li>
        <li>Each company's data is kept apart from the others with row-level isolation in the database.</li>
        <li>Access for operators is limited, and operators cannot see candidates' answers.</li>
      </ul>

      <h2>Sub-processors</h2>
      <p>
        The company agrees to the <a href={subprocessorsHref}>listed sub-processors</a>. We will tell the company about a change
        before it starts, and the company may object.
      </p>

      <h2>Help with requests</h2>
      <p>
        We help the company answer requests from candidates. In the app the company can delete a candidate, or delete all data
        linked to an email address.
      </p>

      <h2>Deletion</h2>
      <p>
        Candidate data is deleted when the organization is deleted and when the retention period the company chose has passed.
        Backups expire within 30 days. If a backup is restored, the deletions are run again before the data is used.
      </p>

      <h2>Breach notice</h2>
      <p>We will tell the company about a personal-data breach [within N hours] of becoming aware of it.</p>

      <h2>Audits</h2>
      <p>The company may check our compliance. How this works: [to agree].</p>
    </LegalPage>
  );
}
