import { Group, Pagination, Select, Text } from "@mantine/core";
import { Icon } from "./Icon";

/** The page numbers the pager shows: all up to 7 pages, else the first, the last and the current ±1, gaps as null. */
export function pageWindow(pages: number, current: number): Array<number | null> {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const keep = [...new Set([1, current - 1, current, current + 1, pages])].filter((n) => n >= 1 && n <= pages);
  return keep.flatMap((n, i) => (i > 0 && n - keep[i - 1]! > 1 ? [null, n] : [n]));
}

/** Pages navigation: an optional rows-per-page choice, the summary text and previous / numbers / next. */
export function Pager({
  label,
  page,
  pages,
  onPage,
  perPage,
  perPageOptions,
  onPerPage,
  summary,
}: {
  label: string;
  page: number;
  pages: number;
  onPage: (p: number) => void;
  perPage?: number;
  perPageOptions?: number[];
  onPerPage?: (n: number) => void;
  summary?: string;
}) {
  return (
    <Group component="nav" aria-label={label} justify="flex-end" gap="lg" pt="sm">
      {perPage !== undefined && perPageOptions && onPerPage && (
        <Group gap="xs" wrap="nowrap">
          <Text size="sm" c="dimmed" aria-hidden>
            Rows per page
          </Text>
          <Select
            aria-label="Rows per page"
            w={84}
            size="xs"
            allowDeselect={false}
            data={perPageOptions.map(String)}
            value={String(perPage)}
            onChange={(v) => v && onPerPage(Number(v))}
          />
        </Group>
      )}
      {summary && (
        <Text size="sm" c="dimmed">
          {summary}
        </Text>
      )}
      <Pagination.Root total={pages} value={page} onChange={onPage} radius="md">
        <Group gap={4} wrap="nowrap">
          <Pagination.Previous aria-label="Previous page" icon={() => <Icon name="arrow_back" size={18} />} />
          {pageWindow(pages, page).map((n, i) =>
            n === null ? (
              <Pagination.Dots key={`gap${i}`} aria-hidden="true" />
            ) : (
              <Pagination.Control key={n} active={n === page} aria-label={`Page ${n}`} aria-current={n === page ? "page" : undefined} onClick={() => onPage(n)}>
                {n}
              </Pagination.Control>
            ),
          )}
          <Pagination.Next aria-label="Next page" icon={() => <Icon name="arrow_forward" size={18} />} />
        </Group>
      </Pagination.Root>
    </Group>
  );
}
