import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { pageFor } from "./pages";

const root = document.getElementById("root")!;
const page = <StrictMode>{pageFor(location.pathname).render()}</StrictMode>;

// The built page arrives prerendered; the dev server serves it empty.
if (root.firstElementChild) hydrateRoot(root, page);
else createRoot(root).render(page);
