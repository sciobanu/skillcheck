import { Navigate, Route, Routes } from "react-router-dom";
import { DashboardPage } from "./pages/dashboard/DashboardPage";
import { ChooseWorkspace } from "./pages/ChooseWorkspace";
import { Join } from "./pages/Join";
import { LegalRoute } from "./pages/LegalRoute";
import { Members } from "./pages/Members";
import { PreviewPage } from "./pages/projects/PreviewPage";
import { ResetConfirm } from "./pages/ResetConfirm";
import { ResetRequest } from "./pages/ResetRequest";
import { SignIn } from "./pages/SignIn";
import { SignUp } from "./pages/SignUp";
import { TakePage } from "./pages/TakePage";
import { Verify } from "./pages/Verify";
import { TestPage } from "./pages/take/TestPage";
import { CandidatesPage } from "./pages/candidates/CandidatesPage";
import { EvaluationPage } from "./pages/evaluations/EvaluationPage";
import { PlatformPage } from "./pages/platform/PlatformPage";
import { ProjectPage } from "./pages/projects/ProjectPage";
import { ProjectsPage } from "./pages/projects/ProjectsPage";
import { SettingsPage } from "./pages/settings/SettingsPage";
import { AppShell } from "./shell/AppShell";

export function App() {
  return (
    <Routes>
      {/* The landing page is a separate static site (src/site); the app starts at /app. */}
      <Route path="/" element={<Navigate to="/app" replace />} />
      <Route path="/signup" element={<SignUp />} />
      <Route path="/signin" element={<SignIn />} />
      <Route path="/choose" element={<ChooseWorkspace />} />
      <Route path="/verify" element={<Verify />} />
      <Route path="/reset" element={<ResetRequest />} />
      <Route path="/reset/confirm" element={<ResetConfirm />} />
      <Route path="/join" element={<Join />} />
      <Route path="/legal/:doc" element={<LegalRoute />} />
      <Route path="/a/:token" element={<TakePage />} />
      <Route path="/a/:token/test" element={<TestPage />} />
      <Route path="/app/projects/:projectId/preview" element={<PreviewPage />} />
      <Route path="/app" element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="projects" element={<ProjectsPage />} />
        <Route path="projects/:projectId" element={<ProjectPage />} />
        <Route path="evaluations/:attemptId" element={<EvaluationPage />} />
        <Route path="candidates" element={<CandidatesPage />} />
        <Route path="members" element={<Members />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="platform" element={<PlatformPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/app" replace />} />
    </Routes>
  );
}
