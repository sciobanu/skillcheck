import { LegalPage } from "./LegalPage";
import { regionLabel } from "./region";

export function PrivacyPolicy({ subprocessorsHref = "/subprocessors" }: { subprocessorsHref?: string }) {
  return (
    <LegalPage title="Privacy policy" updated="December 2026">
      <h2>Who we are</h2>
      <p>
        Vettora is run by [Legal entity], [Country]. You can reach us at [contact address]. Vettora lets hiring teams send timed
        skill tests to candidates.
      </p>

      <h2>Data of people with an account</h2>
      <p>
        When you create an account we keep your name, your email address, a hash of your password and your sign-in sessions. For
        this data Vettora is the controller. We use it to run your account and to keep it safe.
      </p>

      <h2>Data of candidates</h2>
      <p>
        Companies invite candidates to take tests. For the data of those candidates, such as name, email address and answers, the
        company is the controller and Vettora is its processor. The terms are in the data-processing agreement. A candidate who
        has questions should write to the company that sent the invitation.
      </p>

      <h2>Where data is stored</h2>
      <p>Data is stored in {regionLabel(import.meta.env.VITE_DATA_REGION)}. It is encrypted in transit and at rest.</p>

      <h2>How long we keep data</h2>
      <ul>
        <li>Account data is kept until the account is deleted.</li>
        <li>Candidate data is kept for the time the company chose, between 1 and 24 months. After that it is deleted.</li>
        <li>Backups are kept for up to 30 days.</li>
      </ul>

      <h2>Your rights</h2>
      <p>
        You can ask to see, correct or delete your data, to limit how we use it, or to receive a copy. Write to [contact address].
        If you are a candidate, write to the company first. You can also complain to your data-protection authority.
      </p>

      <h2>Sub-processors</h2>
      <p>
        We use a few other companies to run Vettora. See the <a href={subprocessorsHref}>list of sub-processors</a>.
      </p>

      <h2>Changes</h2>
      <p>If we change this policy in a way that matters, we will tell account holders by email before the change starts.</p>
    </LegalPage>
  );
}
