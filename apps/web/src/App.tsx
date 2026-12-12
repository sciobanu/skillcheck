import { Center, Loader, VisuallyHidden } from "@mantine/core";
import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { ErrorBoundary } from "./ui/ErrorBoundary";

// Every route is its own chunk: candidate pages do not load the workspace pages (and their date, dropzone and
// schedule components).
const DashboardPage = lazy(() => import("./pages/dashboard/DashboardPage").then((m) => ({ default: m.DashboardPage })));
const ChooseWorkspace = lazy(() => import("./pages/ChooseWorkspace").then((m) => ({ default: m.ChooseWorkspace })));
const Join = lazy(() => import("./pages/Join").then((m) => ({ default: m.Join })));
const LegalRoute = lazy(() => import("./pages/LegalRoute").then((m) => ({ default: m.LegalRoute })));
const Members = lazy(() => import("./pages/Members").then((m) => ({ default: m.Members })));
const PreviewPage = lazy(() => import("./pages/projects/PreviewPage").then((m) => ({ default: m.PreviewPage })));
const ResetConfirm = lazy(() => import("./pages/ResetConfirm").then((m) => ({ default: m.ResetConfirm })));
const ResetRequest = lazy(() => import("./pages/ResetRequest").then((m) => ({ default: m.ResetRequest })));
const SignIn = lazy(() => import("./pages/SignIn").then((m) => ({ default: m.SignIn })));
const SignUp = lazy(() => import("./pages/SignUp").then((m) => ({ default: m.SignUp })));
const TakePage = lazy(() => import("./pages/TakePage").then((m) => ({ default: m.TakePage })));
const Verify = lazy(() => import("./pages/Verify").then((m) => ({ default: m.Verify })));
const TestPage = lazy(() => import("./pages/take/TestPage").then((m) => ({ default: m.TestPage })));
const CandidatesPage = lazy(() => import("./pages/candidates/CandidatesPage").then((m) => ({ default: m.CandidatesPage })));
const EvaluationPage = lazy(() => import("./pages/evaluations/EvaluationPage").then((m) => ({ default: m.EvaluationPage })));
const PlatformPage = lazy(() => import("./pages/platform/PlatformPage").then((m) => ({ default: m.PlatformPage })));
const ProjectPage = lazy(() => import("./pages/projects/ProjectPage").then((m) => ({ default: m.ProjectPage })));
const ProjectsPage = lazy(() => import("./pages/projects/ProjectsPage").then((m) => ({ default: m.ProjectsPage })));
const SettingsPage = lazy(() => import("./pages/settings/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const AppShell = lazy(() => import("./shell/AppShell").then((m) => ({ default: m.AppShell })));

function RouteLoader() {
  return (
    <Center mih="50vh" role="status">
      <Loader />
      <VisuallyHidden>Loading…</VisuallyHidden>
    </Center>
  );
}

export function App() {
  // A page that fails to render (or whose chunk fails to load) shows a Reload card rather than a blank page.
  return (
    <ErrorBoundary>
      <Suspense fallback={<RouteLoader />}>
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
      </Suspense>
    </ErrorBoundary>
  );
}
