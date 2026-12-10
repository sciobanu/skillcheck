import { LegalPage } from "./LegalPage";

export function TermsOfService() {
  return (
    <LegalPage title="Terms of service" updated="December 2026">
      <h2>Early access</h2>
      <p>
        Vettora is in early access and is free. We may add paid plans later. We will tell you before anything you use starts to
        cost money.
      </p>

      <h2>Monthly limit</h2>
      <p>Each organization can test a limited number of candidates each month. The limit is shown in the app.</p>

      <h2>Acceptable use</h2>
      <ul>
        <li>Use Vettora only for fair hiring assessments.</li>
        <li>Do not try to break, overload or get around the service.</li>
        <li>Do not upload anything unlawful or anything you have no right to use.</li>
      </ul>

      <h2>Your responsibility for candidate data</h2>
      <p>
        You decide which candidates to invite and why. You must have a legal basis to process their data and you must tell them
        about it. Vettora gives you a privacy notice that candidates see before the test.
      </p>

      <h2>No warranty</h2>
      <p>Vettora is provided as it is. We do not promise that it will always be available or free of errors.</p>

      <h2>Suspension and deletion</h2>
      <p>
        We may suspend an account that breaks these terms. You can delete your organization at any time. When an organization is deleted,
        its data is deleted too.
      </p>

      <h2>Governing law</h2>
      <p>
        These terms are governed by [governing law]. They are offered by [Legal entity], [Country]. Questions: [contact address].
      </p>
    </LegalPage>
  );
}
