import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { Landing } from "../pages/landing/Landing";
import { APP_URL } from "./appUrl";

const root = document.getElementById("root")!;
const page = (
  <StrictMode>
    <Landing appUrl={APP_URL} />
  </StrictMode>
);

// The built page arrives prerendered; the dev server serves it empty.
if (root.firstElementChild) hydrateRoot(root, page);
else createRoot(root).render(page);
