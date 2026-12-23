// PDF's built-in Courier needs no font files. Represent unsupported characters
// as escapes so every log character can still be recovered from the export.
function printable(line: string): string {
  return line.replace(/[^ -~]/gu, (ch) => ch === "\t" ? "    " : `\\u{${ch.codePointAt(0)?.toString(16)}}`);
}

const literal = (text: string) => text.replace(/[\\()]/g, "\\$&");
const width = 100;
const rows = 60;

export function textPdf(title: string, sections: Iterable<readonly [string, string]>): Buffer {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>"];
  const pages: string[] = [];
  let lines: string[] = [];
  const flush = () => {
    const page = objects.length + 1;
    pages.push(`${page} 0 R`);
    const stream = `BT /F1 12 Tf 48 747 Td (${literal(printable(title))}) Tj ET\n` +
      `BT /F1 8 Tf 11 TL 48 724 Td ${lines.map((line) => `(${literal(line)}) Tj T*`).join("\n")} ET\n` +
      `BT /F1 8 Tf 48 38 Td (Page ${pages.length}) Tj ET\n`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${page + 1} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`);
    lines = [];
  };
  const push = (line: string) => {
    lines.push(line);
    if (lines.length === rows) flush();
  };
  for (const [heading, text] of sections) {
    if (lines.length > rows - 3) flush();
    push(printable(heading));
    push("");
    for (const line of text.split(/\r?\n/)) {
      const value = printable(line);
      for (let i = 0; i < Math.max(value.length, 1); i += width) push(value.slice(i, i + width));
    }
    push("");
  }
  if (lines.length > 0 || pages.length === 0) flush();
  objects[1] = `<< /Type /Pages /Kids [${pages.join(" ")}] /Count ${pages.length} >>`;

  const parts = ["%PDF-1.4\n"];
  const offsets = ["0000000000 65535 f \n"];
  let bytes = Buffer.byteLength(parts[0] ?? "");
  for (const [i, object] of objects.entries()) {
    offsets.push(`${String(bytes).padStart(10, "0")} 00000 n \n`);
    const part = `${i + 1} 0 obj\n${object}\nendobj\n`;
    parts.push(part);
    bytes += Buffer.byteLength(part);
  }
  parts.push(`xref\n0 ${offsets.length}\n${offsets.join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${bytes}\n%%EOF\n`);
  return Buffer.from(parts.join(""));
}
