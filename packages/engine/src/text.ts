/**
 * Preformatted text (a question's `code`) as it should be shown. AI-written files sometimes escape line breaks
 * twice, so the text holds the two characters `\` `n` instead of a line break. Text with no real line break but
 * such pairs gets them back as line breaks (and `\t` as tabs); text that already has line breaks is left alone.
 */
export function preformatted(text: string): string {
  if (text.includes("\n") || !text.includes("\\n")) return text;
  return text.replace(/\\r\\n|\\n/g, "\n").replace(/\\t/g, "\t");
}
