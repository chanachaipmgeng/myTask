import { PdfTrueTypeFont } from '@syncfusion/ej2-pdf-export';
import type { PdfTheme } from '@syncfusion/ej2-angular-grids';

let themePromise: Promise<PdfTheme | undefined> | null = null;

/** Sarabun covers Thai and Latin, which the PDF standard fonts do not. */
export function pdfExportTheme(): Promise<PdfTheme | undefined> {
  themePromise ??= loadTheme();
  return themePromise;
}

async function loadTheme(): Promise<PdfTheme | undefined> {
  try {
    const response = await fetch('/fonts/Sarabun-Regular.ttf');
    if (!response.ok) return undefined;
    const bytes = new Uint8Array(await response.arrayBuffer());
    const base64 = bytesToBase64(bytes);
    const record = new PdfTrueTypeFont(base64, 8);
    const header = new PdfTrueTypeFont(base64, 9);
    return {
      header: { font: header, bold: true },
      record: { font: record },
      caption: { font: record },
    };
  } catch {
    themePromise = null;
    return undefined;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
