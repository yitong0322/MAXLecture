// Builds tiny valid PDFs in memory for parser tests (Helvetica, ASCII text only).
// Each page is a list of lines; an empty list makes a page with no text layer (like a blank scan).

function escapePdfText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/** `drawing`: page operators (1-based page number → content stream) drawn after the page's text. */
export function makePdf(pages: string[][], drawing: Record<number, string> = {}): Buffer {
  const objects: string[] = [];
  // 1: catalog, 2: pages, 3: font, then per page: page object + content stream
  const pageObjNums: number[] = [];
  let next = 4;
  const pageObjs: { pageNum: number; contentNum: number; lines: string[] }[] = [];
  for (const lines of pages) {
    const pageNum = next++;
    const contentNum = next++;
    pageObjNums.push(pageNum);
    pageObjs.push({ pageNum, contentNum, lines });
  }
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  for (const [index, p] of pageObjs.entries()) {
    let stream = '';
    if (p.lines.length) {
      stream = 'BT /F1 12 Tf 14 TL 72 720 Td\n';
      for (const line of p.lines) stream += line === '' ? 'T*\n' : `(${escapePdfText(line)}) Tj T*\n`;
      stream += 'ET';
    }
    if (drawing[index + 1]) stream += `\n${drawing[index + 1]}`;
    objects[p.pageNum] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${p.contentNum} 0 R >>`;
    objects[p.contentNum] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
  }

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = Buffer.byteLength(out);
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
