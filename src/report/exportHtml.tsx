import { renderToStaticMarkup } from 'react-dom/server';
import { I18nContext, type I18n } from '../i18n/index.ts';
import { ReportDoc, type ReportInput } from './ReportDoc.tsx';
import reportCss from './report.css?raw';

/** Самодостатній файл: без скриптів і зовнішніх адрес, з власною забороною на мережу. */
export function exportHtml(input: ReportInput, i18n: I18n): string {
  const body = renderToStaticMarkup(<I18nContext.Provider value={i18n}><ReportDoc {...input} /></I18nContext.Provider>);
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<!doctype html>\n<html lang="${i18n.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${esc(input.title)}</title><style>body{margin:0;background:#fff}${reportCss}</style></head><body>${body}</body></html>`;
}
