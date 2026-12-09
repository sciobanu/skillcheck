import { Navigate, Route, Routes } from "react-router-dom";
import { Join } from "./pages/Join";
import { Members } from "./pages/Members";
import { ResetConfirm } from "./pages/ResetConfirm";
import { ResetRequest } from "./pages/ResetRequest";
import { SignIn } from "./pages/SignIn";
import { SignUp } from "./pages/SignUp";
import { Verify } from "./pages/Verify";
import { AppShell, Projects } from "./shell/AppShell";

export function App() {
  return (
    <Routes>
      <Route path="/signup" element={<SignUp />} />
      <Route path="/signin" element={<SignIn />} />
      <Route path="/verify" element={<Verify />} />
      <Route path="/reset" element={<ResetRequest />} />
      <Route path="/reset/confirm" element={<ResetConfirm />} />
      <Route path="/join" element={<Join />} />
      <Route path="/app" element={<AppShell />}>
        <Route index element={<Projects />} />
        <Route path="members" element={<Members />} />
      </Route>
      <Route path="*" element={<Navigate to="/app" replace />} />
    </Routes>
  );
}
