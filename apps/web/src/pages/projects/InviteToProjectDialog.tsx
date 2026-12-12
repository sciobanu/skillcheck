import { Button, Collapse, Group, MultiSelect, Pill, Select, Text, TextInput } from "@mantine/core";
import { useMutation } from "@tanstack/react-query";
import { useId, useRef, useState, type FormEvent } from "react";
import { createCandidate, deleteCandidate, inviteCandidate, type CandidateView, type ExtraTime, type InviteOptions } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { FormError } from "../AuthCard";
import { inviteOptionsOf, StartOptions, useStartForm } from "../candidates/StartOptions";

const EXTRA_TIME: { value: string; label: string }[] = [
  { value: "0", label: "None" },
  { value: "25", label: "+25%" },
  { value: "50", label: "+50%" },
  { value: "100", label: "+100%" },
];

const people = (n: number) => (n === 1 ? "1 candidate" : `${n} candidates`);

/**
 * Invites candidates to one project: picked existing candidates, and optionally a new one, who is created first.
 * Mounted only while open.
 */
export function InviteToProjectDialog({
  projectId,
  projectName,
  candidates,
  onClose,
  onDone,
}: {
  projectId: string;
  projectName: string;
  /** Candidates not yet invited to this project. */
  candidates: CandidateView[];
  onClose: () => void;
  /** `problem` is set when some invitations went out but a later one failed. */
  onDone: (text: string, problem?: string) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [extraTime, setExtraTime] = useState<ExtraTime>(0);
  const [error, setError] = useState<string>();
  const [start, setStart] = useStartForm();
  const newId = useId();
  // The new-candidate field a failed submit is about, once per submit (a new object each time, so the same mistake
  // again focuses again). The section may still be unfolding, so the field takes the focus from its ref as soon as
  // it is in the page; then the request is done with, and later renders leave the focus alone.
  const [missing, setMissing] = useState<{ field: "name" | "email" }>();
  const focused = useRef<object>(undefined);
  const focusWhenShown = (field: "name" | "email") => (el: HTMLInputElement | null) => {
    if (!el || missing?.field !== field || focused.current === missing) return;
    focused.current = missing;
    el.focus();
  };

  // Typed values count even while the section is folded away: folding it doesn't clear them.
  const withNew = name.trim() !== "" || email.trim() !== "";

  const send = useMutation({
    mutationFn: async (options: InviteOptions) => {
      const ids = [...picked];
      // The new candidate first: a taken email stops everything before any invitation goes out.
      const added = withNew ? (await createCandidate({ name: name.trim(), email: email.trim(), extraTime })).id : undefined;
      if (added) ids.push(added);
      let sent = 0;
      try {
        for (const id of ids) {
          await inviteCandidate(id, projectId, options);
          sent++;
        }
      } catch (e) {
        // The new candidate goes again if their invitation didn't, so trying again doesn't meet "email already taken".
        if (added && sent < ids.length) await deleteCandidate(added).catch(() => {});
        if (sent === 0) throw e;
        return { sent, problem: `${people(sent)} invited, then an invitation failed: ${(e as Error).message}` };
      }
      return { sent, problem: undefined };
    },
    onSuccess: ({ sent, problem }) => onDone(`${people(sent)} invited to ${projectName}.`, problem),
    onError: (e) => setError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // A field the error is about may be folded away: open the section and go to it.
    const ask = (field: "name" | "email", text: string) => {
      setAdding(true);
      setMissing({ field });
      setError(text);
    };
    if (withNew && !name.trim()) return ask("name", "Enter the new candidate's name.");
    if (withNew && !email.trim()) return ask("email", "Enter the new candidate's email.");
    if (!withNew && picked.length === 0) return setError("Tick a candidate or add a new one.");
    const options = inviteOptionsOf(start);
    if (typeof options === "string") return setError(options);
    setError(undefined);
    send.mutate(options);
  };

  const byId = new Map(candidates.map((c) => [c.id, c]));
  const count = picked.length + (withNew ? 1 : 0);

  return (
    <Dialog open title="Invite candidates" ariaLabel={`Invite candidates to ${projectName}`} size="lg" onClose={onClose}>
      <Text c="dimmed" size="sm" mt={-4} mb="lg">
        {projectName} · Each candidate gets an email with a personal link to this project only.
      </Text>
      <form onSubmit={submit} noValidate>
        {candidates.length > 0 && (
          <MultiSelect
            searchable
            hidePickedOptions
            // It has the focus when the dialog opens; the list opens on typing, a click or the Down arrow, so it
            // doesn't cover the rest of the dialog straight away.
            openOnFocus={false}
            label="Your candidates"
            placeholder="Filter by name or email"
            nothingFoundMessage="No one found"
            data-autofocus
            mb="xs"
            data={candidates.map((c) => ({ value: c.id, label: `${c.name} ${c.email}` }))}
            value={picked}
            onChange={setPicked}
            renderOption={({ option }) => {
              const c = byId.get(option.value);
              return (
                <div>
                  <Text size="sm">{c?.name}</Text>
                  <Text size="xs" c="dimmed">{c?.email}</Text>
                </div>
              );
            }}
            renderPill={({ value, onRemove }) => {
              const who = byId.get(value ?? "")?.name ?? value ?? "";
              return (
                <Pill
                  withRemoveButton
                  onRemove={onRemove}
                  // Mantine hides the × from keyboard and screen readers; here it is a named button. (aria-hidden="false"
                  // would still count as hidden to the dialog's focus trap, so the attribute is left out.)
                  removeButtonProps={{ tabIndex: 0, "aria-hidden": undefined, "aria-label": `Remove ${who}` }}
                >
                  {who}
                </Pill>
              );
            }}
          />
        )}
        <Button
          variant="subtle"
          leftSection={<Icon name="person_add" size={18} />}
          rightSection={<Icon name="chevron_down" size={16} />}
          aria-expanded={adding}
          aria-controls={adding ? newId : undefined}
          onClick={() => setAdding((a) => !a)}
          mb="xs"
          {...(candidates.length === 0 ? { "data-autofocus": true } : {})}
        >
          Add a new candidate
        </Button>
        <Collapse expanded={adding} keepMounted={false} id={newId}>
          <TextInput ref={focusWhenShown("name")} label="Full name" value={name} maxLength={80} onChange={(e) => setName(e.currentTarget.value)} mb="md" />
          <TextInput ref={focusWhenShown("email")} label="Email" type="email" value={email} maxLength={254} onChange={(e) => setEmail(e.currentTarget.value)} mb="md" />
          <Select
            label="Extra time"
            allowDeselect={false}
            data={EXTRA_TIME}
            value={String(extraTime)}
            onChange={(v) => setExtraTime(Number(v ?? 0) as ExtraTime)}
            mb="md"
          />
        </Collapse>
        <StartOptions form={start} onChange={setStart} withCalendarInvite />
        <FormError message={error} />
        <Group justify="flex-end" gap="xs" mt="lg">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={send.isPending} leftSection={<Icon name="send" size={18} />}>
            {count >= 1 ? `Invite ${count}` : "Invite"}
          </Button>
        </Group>
      </form>
    </Dialog>
  );
}
