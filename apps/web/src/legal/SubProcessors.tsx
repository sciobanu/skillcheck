import { LegalPage } from "./LegalPage";
import { regionLabel } from "./region";

export function SubProcessors() {
  return (
    <LegalPage title="Sub-processors" updated="December 2026">
      <p>These companies help us run Vettora.</p>
      <table>
        <thead>
          <tr>
            <th>Company</th>
            <th>What it does</th>
            <th>Where</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Google Cloud</td>
            <td>Hosting, database, logs, error reporting and monitoring</td>
            <td>{regionLabel(import.meta.env.VITE_DATA_REGION)}</td>
          </tr>
          <tr>
            <td>Firebase Hosting</td>
            <td>Serves the public website only. It holds no candidate data.</td>
            <td>Global</td>
          </tr>
          <tr>
            <td>[Email provider]</td>
            <td>Sends emails. It sees names, email addresses and the links in the emails.</td>
            <td>[location]</td>
          </tr>
        </tbody>
      </table>
    </LegalPage>
  );
}
