import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createConnectionHostFixture } from './support/agent-connection-host.js';

for (const mode of ['platform', 'assistant', 'embedded'] as const) {
  test(`${mode} scrolls messages above the composer`, async ({ page }) => {
    // Exercise the product layout without preview-driven project reloads.
    const fixture = await createConnectionHostFixture({ mode, hostPreview: false, prepareHost: async hostRoot => {
      await writeFile(path.join(hostRoot, 'src/main.tsx'), `
import {createRoot} from 'react-dom/client';
import {Agent} from './agent-ui';
import './host.css';
createRoot(document.getElementById('root')!).render(<Agent endpoint="http://scroll.test/agent"/>);
`);
    } });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.route('http://scroll.test/agent', async route => {
        const input: unknown = route.request().postDataJSON();
        if (typeof input !== 'object' || input === null || !('threadId' in input) || !('runId' in input)) {
          throw new Error('Missing AG-UI test request identity');
        }
        const events = [
          { type: 'RUN_STARTED', threadId: input.threadId, runId: input.runId },
          { type: 'TEXT_MESSAGE_START', messageId: 'answer', role: 'assistant' },
          { type: 'TEXT_MESSAGE_CONTENT', messageId: 'answer', delta: 'wire:finished' },
          { type: 'TEXT_MESSAGE_END', messageId: 'answer' },
          { type: 'RUN_FINISHED', threadId: input.threadId, runId: input.runId },
        ];
        await route.fulfill({ contentType: 'text/event-stream', headers: { 'Access-Control-Allow-Origin': '*' },
          body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') });
      });
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(fixture.hostOrigin);
      if (mode === 'assistant') await page.getByRole('button', { name: '打开助手', exact: true }).click();
      const surface = page.locator('[data-ui-plugin="conversation-surface"]');
      const input = surface.locator('[data-ui-plugin="composer"] textarea');
      const viewport = surface.locator('[data-slot="aui_thread-viewport"]');
      const footer = surface.locator('[data-slot="agent-ui-thread-footer"]');
      await expect(input).toBeVisible();
      await expect(viewport).toBeVisible();
      await expect(footer).toBeVisible();
      const checkBoundary = async () => {
        const area = await viewport.boundingBox();
        const bottom = await footer.boundingBox();
        expect(area).not.toBeNull();
        expect(bottom).not.toBeNull();
        expect(area!.y + area!.height).toBeLessThanOrEqual(bottom!.y + 1);
        expect(await viewport.locator('textarea').count()).toBe(0);
      };
      await checkBoundary();
      // Force a visible scrollbar, including on systems with overlay scrollbars.
      await viewport.evaluate(element => { element.style.overflowY = 'scroll'; element.style.scrollbarGutter = 'stable'; });
      await input.fill(Array.from({ length: 70 }, (_, i) => `Message line ${i}`).join('\n'));
      await surface.locator('.aui-composer-send').click();
      await expect(surface).toContainText('wire:finished');
      await checkBoundary();
      await expect.poll(() => viewport.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
      await viewport.evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event('scroll')); });
      const scrollButton = surface.locator('.aui-thread-scroll-to-bottom');
      await expect(scrollButton).toBeEnabled();
      await scrollButton.click();
      await expect.poll(() => viewport.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
      const originalHeight = (await viewport.boundingBox())!.height;
      await input.fill('Draft\nwith\nseveral\nextra\nlines\nfor resizing');
      await expect.poll(async () => (await viewport.boundingBox())!.height).toBeLessThan(originalHeight);
      await checkBoundary();
      await expect.poll(() => viewport.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
      await page.setViewportSize({ width: 390, height: 720 });
      await checkBoundary();
      await expect(surface).toContainText('wire:finished');
      expect(errors).toEqual([]);
    } finally {
      await fixture.close();
    }
  });
}
