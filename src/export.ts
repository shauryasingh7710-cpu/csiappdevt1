import type { ListInfo, ParticipantEntry } from './types';

export type ExportData = {
  list: ListInfo;
  entries: ParticipantEntry[];
  link: string;
};

export function splitEntries(entries: ParticipantEntry[]): { confirmed: ParticipantEntry[]; waitlisted: ParticipantEntry[] } {
  return {
    confirmed: entries.filter((entry) => entry.status === 'confirmed'),
    waitlisted: entries.filter((entry) => entry.status === 'waitlisted'),
  };
}

export function whatsappText({ list, entries, link }: ExportData): string {
  const { confirmed, waitlisted } = splitEntries(entries);
  const lines: string[] = [`*${list.title}*`];
  if (list.description) lines.push(list.description);
  lines.push('');
  lines.push(`*Confirmed* (${confirmed.length}${list.capacity !== null ? `/${list.capacity}` : ''})`);
  if (confirmed.length === 0) lines.push('No one yet.');
  confirmed.forEach((entry, index) => lines.push(`${index + 1}. ${entry.name}`));

  if (waitlisted.length > 0) {
    lines.push('');
    lines.push(`*Waitlist* (${waitlisted.length})`);
    waitlisted.forEach((entry, index) => lines.push(`${index + 1}. ${entry.name}`));
  }

  lines.push('', `Join or view the live list: ${link}`);
  return lines.join('\n');
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvText({ list, entries }: ExportData): string {
  const { confirmed, waitlisted } = splitEntries(entries);
  const rows: Array<Array<string | number>> = [['Status', 'Position', 'Name', 'Joined at', 'Confirmed at']];
  confirmed.forEach((entry, index) => {
    rows.push(['Confirmed', index + 1, entry.name, new Date(entry.createdAt).toISOString(), entry.promotedAt ? new Date(entry.promotedAt).toISOString() : '']);
  });
  waitlisted.forEach((entry, index) => {
    rows.push(['Waitlist', index + 1, entry.name, new Date(entry.createdAt).toISOString(), '']);
  });

  const meta = [
    ['List', list.title],
    ['Exported at', new Date().toISOString()],
    ['Capacity', list.capacity === null ? 'No limit' : String(list.capacity)],
    [],
  ];
  const allRows: Array<Array<string | number>> = [...meta, ...rows];
  return `\uFEFF${allRows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export function fileSlug(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'rollcall-list';
}

export function downloadBlob(filename: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadWhatsApp(data: ExportData): void {
  downloadBlob(`${fileSlug(data.list.title)}-whatsapp.txt`, whatsappText(data), 'text/plain;charset=utf-8');
}

export function downloadCsv(data: ExportData): void {
  downloadBlob(`${fileSlug(data.list.title)}.csv`, csvText(data), 'text/csv;charset=utf-8');
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the older copy path.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

// Standard PDF fonts cover Latin scripts. Replace characters outside that set
// with a visible question mark so a name never turns into broken glyphs.
function pdfSafe(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC\u2122]/g, '?');
}

export async function downloadPdf(data: ExportData): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const { list, entries } = data;
  const { confirmed, waitlisted } = splitEntries(entries);
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 52;
  const contentWidth = pageWidth - margin * 2;
  const ink: [number, number, number] = [21, 53, 44];
  const muted: [number, number, number] = [92, 108, 100];
  const orange: [number, number, number] = [225, 89, 43];
  const line: [number, number, number] = [213, 206, 191];
  let y = 56;

  doc.setFillColor(...orange);
  doc.roundedRect(margin, y - 9, 10, 10, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...ink);
  doc.text('ROLLCALL', margin + 18, y);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...muted);
  doc.text('Shared sign-up list', pageWidth - margin, y, { align: 'right' });
  y += 36;

  doc.setTextColor(...ink);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(24);
  const titleLines = doc.splitTextToSize(pdfSafe(list.title), contentWidth);
  doc.text(titleLines, margin, y);
  y += titleLines.length * 28 + 4;

  if (list.description) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(...muted);
    const descLines = doc.splitTextToSize(pdfSafe(list.description), contentWidth);
    doc.text(descLines, margin, y);
    y += descLines.length * 15 + 8;
  }

  doc.setDrawColor(...line);
  doc.setLineWidth(0.8);
  doc.line(margin, y, pageWidth - margin, y);
  y += 20;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(...muted);
  const exported = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  const capacityText = list.capacity === null ? 'No limit' : `${list.capacity} ${list.capacity === 1 ? 'spot' : 'spots'}`;
  doc.text(`Exported ${exported}`, margin, y);
  doc.text(`Capacity: ${capacityText}`, pageWidth - margin, y, { align: 'right' });
  y += 30;

  const ensureRoom = (needed: number) => {
    if (y + needed <= pageHeight - 64) return;
    doc.addPage();
    y = 64;
  };

  const drawSection = (heading: string, rows: ParticipantEntry[], accent: [number, number, number], startAt = 1) => {
    ensureRoom(58);
    doc.setFillColor(...accent);
    doc.circle(margin + 4, y - 4, 3, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...ink);
    doc.text(pdfSafe(`${heading} (${rows.length})`), margin + 16, y);
    y += 10;
    doc.setDrawColor(...line);
    doc.setLineWidth(0.6);
    doc.line(margin, y, pageWidth - margin, y);
    y += 20;

    if (rows.length === 0) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(10.5);
      doc.setTextColor(...muted);
      doc.text(heading === 'Confirmed' ? 'No confirmed names yet.' : 'No one is waiting.', margin, y);
      y += 28;
      return;
    }

    rows.forEach((entry, index) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10.5);
      const nameLines = doc.splitTextToSize(pdfSafe(entry.name), contentWidth - 42) as string[];
      ensureRoom(24 + (nameLines.length - 1) * 14);
      doc.setFillColor(...accent);
      doc.circle(margin + 10, y - 4, 10, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(255, 253, 248);
      doc.text(String(startAt + index), margin + 10, y - 1, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(11);
      doc.setTextColor(...ink);
      doc.text(nameLines, margin + 30, y);
      y += nameLines.length * 14 + 12;
    });
    y += 26;
  };

  drawSection('Confirmed', confirmed, ink);
  if (waitlisted.length > 0) drawSection('Waitlist', waitlisted, orange);

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(...line);
    doc.setLineWidth(0.6);
    doc.line(margin, pageHeight - 46, pageWidth - margin, pageHeight - 46);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...muted);
    doc.text('Made with Rollcall', margin, pageHeight - 30);
    doc.text(`${page} / ${pages}`, pageWidth - margin, pageHeight - 30, { align: 'right' });
  }

  doc.save(`${fileSlug(list.title)}.pdf`);
}

