import type { Page } from '@playwright/test';
import { makeArduPilot } from '../src/synth/ardupilot.ts';
import { makeBetaflight } from '../src/synth/betaflight.ts';

export const file = (name: string, buffer: ArrayBuffer | string) => ({ name, mimeType: 'application/octet-stream', buffer: typeof buffer === 'string' ? Buffer.from(buffer) : Buffer.from(buffer) });
export const bin = (s: Parameters<typeof makeArduPilot>[0] = {}) => makeArduPilot({ seconds: 25, ...s }).buffer;
export const bbl = (s: Parameters<typeof makeBetaflight>[0] = {}) => makeBetaflight({ seconds: 25, ...s }).buffer;

/** Помилки консолі збираємо в кожному тесті: порушення CSP теж приходить туди. */
export function watch(page: Page): string[] {
  const list: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') list.push(m.text()); });
  page.on('pageerror', (e) => list.push(String(e)));
  return list;
}
export async function openFiles(page: Page, ...files: ReturnType<typeof file>[]): Promise<void> {
  await page.goto('/');
  await page.locator('.drop input[type=file]').setInputFiles(files);
}
export async function demo(page: Page, n: number): Promise<void> {
  await page.goto('/');
  await page.locator('.demo-open').nth(n).click();
  await page.locator(n === 3 ? '.compare .verdict' : '.overview .verdict').waitFor();
}
