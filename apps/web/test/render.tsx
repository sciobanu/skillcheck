import { MantineProvider } from "@mantine/core";
import { render, screen, type RenderOptions, type RenderResult } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { theme } from "../src/theme/mantine";

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <MantineProvider theme={theme} env="test">
      {children}
    </MantineProvider>
  );
}

/** Testing Library's render inside the app's MantineProvider; `rerender` keeps the provider (via `wrapper`). */
export function renderWithTheme(ui: ReactElement, options?: RenderOptions): RenderResult {
  return render(ui, { wrapper: Wrapper, ...options });
}

/** Opens a Mantine Select or MultiSelect and picks the option with that name. */
export async function chooseOption(user: UserEvent, field: HTMLElement, option: string | RegExp): Promise<void> {
  await user.click(field);
  await user.click(await screen.findByRole("option", { name: option }));
}
