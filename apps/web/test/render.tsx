import { MantineProvider, type MantineThemeOverride } from "@mantine/core";
import { render, screen, type RenderOptions, type RenderResult } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { theme } from "../src/theme/mantine";

// jsdom measures every box as 0x0, so Mantine would hide a dropdown or tooltip as "detached"; keep them shown (Select and Tooltip).
const testTheme: MantineThemeOverride = {
  ...theme,
  components: {
    ...theme.components,
    Select: { defaultProps: { size: "md", comboboxProps: { hideDetached: false } } },
    MultiSelect: { defaultProps: { size: "md", comboboxProps: { hideDetached: false } } },
    Tooltip: { defaultProps: { hideDetached: false } },
    Popover: { defaultProps: { hideDetached: false } },
  },
};

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <MantineProvider theme={testTheme} env="test">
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
