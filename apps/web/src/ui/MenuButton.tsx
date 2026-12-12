import { ActionIcon, Avatar, Badge, Button, Indicator, Menu, Text } from "@mantine/core";
import { useId, useRef, useState, type ComponentPropsWithRef, type KeyboardEvent } from "react";
import { Icon, type IconName } from "./Icon";

export type MenuItem =
  | {
      label: string;
      icon?: IconName;
      onSelect: () => void;
      checked?: boolean;
      count?: number;
      danger?: boolean;
      disabled?: boolean;
      hint?: string;
      /** A status chip at the end of the item, e.g. "On" / "Off". */
      chip?: { label: string; tone: "ok" | "warn" };
    }
  | { separator: true }
  | { heading: string; sub?: string };

const DANGER = "light-dark(var(--mantine-color-red-9), var(--mantine-color-red-3))";

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

/** On open focus goes to the checked choice, else the first enabled item (Mantine would stop on a placeholder). */
function focusInitial(dropdown: HTMLDivElement | null) {
  if (!dropdown) return;
  const items = [...dropdown.querySelectorAll<HTMLElement>("[data-menu-item]:not(:disabled)")];
  (items.find((i) => i.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
}

/** Mantine's Menu.Item fixes role="menuitem"; a filter's choices are radios, so render them through this. */
function RadioButton(props: ComponentPropsWithRef<"button">) {
  return <button {...props} role="menuitemradio" />;
}

/**
 * A button that opens a popover menu. Items with `checked` set are radio items (a filter's choices).
 * Keyboard: Enter, Space or ArrowDown opens; arrows move; Escape closes and returns focus to the button.
 */
export function MenuButton({
  label,
  icon,
  items,
  variant = "pill",
  align = "start",
  ariaLabel,
  dot,
  withinPortal = false,
}: {
  label: string;
  icon?: IconName;
  items: MenuItem[];
  variant?: "pill" | "icon" | "profile";
  align?: "start" | "end";
  ariaLabel?: string;
  /** For the profile variant: a small dot on the avatar, with this text as its tooltip (e.g. "2FA is off"). */
  dot?: string;
  /** Render the dropdown in a portal, for a button inside a scrolling area that would clip it. */
  withinPortal?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const target = useRef<HTMLButtonElement>(null);
  const onTargetKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" && !open) {
      e.preventDefault();
      setOpen(true);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
    }
  };
  // Mantine hands focus back to the button after a short delay; do it at once so Escape never drops it.
  const onDropdownKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") target.current?.focus();
  };
  const chevron = <Icon name="chevron_down" size={18} />;

  return (
    <Menu opened={open} onChange={setOpen} position={align === "end" ? "bottom-end" : "bottom-start"} withinPortal={withinPortal} hideDetached={false} transitionProps={{ duration: 0 }} withInitialFocusPlaceholder={false} loop>
      <Menu.Target>
        {variant === "icon" ? (
          <ActionIcon ref={target} onKeyDown={onTargetKey} variant="subtle" size="lg" radius="xl" aria-label={ariaLabel ?? label}>
            {icon && <Icon name={icon} />}
          </ActionIcon>
        ) : variant === "profile" ? (
          <Button
            ref={target}
            onKeyDown={onTargetKey}
            variant="default"
            radius="xl"
            aria-label={ariaLabel}
            pl={4}
            leftSection={
              <Indicator
                color="orange"
                size={10}
                withBorder
                disabled={!dot}
                label={dot ? <span title={dot} style={{ display: "block", width: "100%", height: "100%" }} /> : undefined}
              >
                <Avatar size={30} radius="xl" aria-hidden="true">{initials(label)}</Avatar>
              </Indicator>
            }
            rightSection={chevron}
          >
            <Text span visibleFrom="sm" inherit>{label}</Text>
          </Button>
        ) : (
          <Button ref={target} onKeyDown={onTargetKey} variant="default" aria-label={ariaLabel} leftSection={icon && <Icon name={icon} size={18} />} rightSection={chevron}>
            {label}
          </Button>
        )}
      </Menu.Target>
      <Menu.Dropdown onKeyDown={onDropdownKey} ref={focusInitial} miw={240} maw="min(320px, calc(100vw - 32px))">
        {items.map((item, i) => {
          if ("separator" in item) return <Menu.Divider key={i} role="separator" />;
          if ("heading" in item)
            return (
              <Menu.Label key={i} role="presentation" py="xs">
                <Text fw={500} fz="sm" c="var(--mantine-color-text)">{item.heading}</Text>
                {item.sub && <Text fz="xs" truncate title={item.sub}>{item.sub}</Text>}
              </Menu.Label>
            );
          const radio = item.checked !== undefined;
          return (
            <Menu.Item
              key={i}
              component={radio ? RadioButton : undefined}
              aria-checked={radio ? item.checked : undefined}
              aria-describedby={item.hint ? `${menuId}-h${i}` : undefined}
              aria-label={
                item.count !== undefined
                  ? `${item.label} (${item.count})`
                  : item.chip
                    ? `${item.label}: ${item.chip.label}`
                    : item.hint
                      ? item.label
                      : undefined
              }
              disabled={item.disabled}
              // Not `color="red"`: Mantine's red item text (red.6, 3.28:1 on the white dropdown) and its red focus wash
              // fail 4.5:1. A darker red on the plain grey focus reads in both schemes.
              c={item.danger && !item.disabled ? DANGER : undefined}
              leftSection={
                radio ? (
                  item.checked ? <Icon name="check" size={18} /> : <span style={{ width: 18 }} />
                ) : (
                  item.icon && <Icon name={item.icon} size={18} />
                )
              }
              rightSection={
                item.count !== undefined ? (
                  <Text span fz="xs" c="dimmed">{item.count}</Text>
                ) : item.chip ? (
                  <Badge size="sm" color={item.chip.tone === "ok" ? "green" : "yellow"}>{item.chip.label}</Badge>
                ) : undefined
              }
              onClick={item.onSelect}
            >
              {item.hint ? (
                <>
                  <Text fz="sm" inherit>{item.label}</Text>
                  <Text id={`${menuId}-h${i}`} fz="xs" c="dimmed">{item.hint}</Text>
                </>
              ) : (
                item.label
              )}
            </Menu.Item>
          );
        })}
      </Menu.Dropdown>
    </Menu>
  );
}
