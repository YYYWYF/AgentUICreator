import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEmptyHistoryHost } from './support/empty-history-host.js';
import { historyDetailResponse, historyListResponse } from './support/history-backend.js';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const evidence = path.join(repository, 'artifacts/empty-history-muted-20261204');

test('places the empty history title above center and only lists the initial conversation after submission', async ({ page }) => {
  const fixture = await createEmptyHistoryHost();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let releaseHistory: (() => void) | undefined;
  const historyReady = new Promise<void>(resolve => { releaseHistory = resolve; });
  let hasHistory = false;
  try {
    await page.route(`${fixture.hostOrigin}history/**`, async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/history/conversations') {
        await historyReady;
        return route.fulfill({ json: historyListResponse(hasHistory ? [{ id: 'saved', title: '已保存的会话' }] : []) });
      }
      return route.fulfill({ json: historyDetailResponse({ id: 'saved', title: '已保存的会话', history: { messages: [] } }) });
    });
    await page.goto(fixture.hostOrigin);
    await expect(page.locator('.aui-composer-root')).toBeVisible({ timeout: 30_000 });
    const list = page.locator('[data-ui-plugin="conversation-thread-list"]');
    if (!await list.isVisible()) await page.getByRole('button', { name: '切换侧边栏', exact: true }).click();
    await expect(list).toBeVisible();
    await expect(list).toHaveAttribute('data-conversation-list-status', 'loading');
    const search = list.getByRole('searchbox', { name: '搜索会话', exact: true });
    await expect(search).toBeVisible();
    const empty = list.locator('[data-slot="aui_thread-list-empty"]');
    await expect(empty).toHaveCount(0);
    releaseHistory?.();
    const title = empty.locator('[data-slot="aui_thread-list-empty-title"]');
    const hint = empty.locator('[data-slot="aui_thread-list-empty-hint"]');
    await expect(title).toHaveText('暂无会话');
    await expect(hint).toHaveCount(0);
    const items = list.locator('[data-slot="aui_thread-list-item"]');
    await expect(items).toHaveCount(0);
    await expect(search).toBeVisible();
    const geometry = await empty.evaluate(element => {
      const title = element.querySelector('[data-slot="aui_thread-list-empty-title"]')!;
      const rect = title.getBoundingClientRect();
      const area = element.parentElement!.getBoundingClientRect();
      return {
        xOffset: Math.abs(rect.x + rect.width / 2 - area.x - area.width / 2),
        topOffset: rect.y - area.y,
        titleColor: getComputedStyle(title).color,
        titleOpacity: getComputedStyle(title).opacity,
        height: area.height,
      };
    });
    expect(geometry.xOffset).toBeLessThan(2);
    expect(geometry.topOffset).toBeGreaterThan(24);
    expect(geometry.topOffset).toBeLessThan(geometry.height / 3);
    expect(geometry.height).toBeGreaterThan(300);
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: path.join(evidence, 'empty-history.png'), fullPage: true });
    await list.screenshot({ path: path.join(evidence, 'empty-history-sidebar.png') });
    const input = page.locator('.aui-composer-root').getByRole('textbox');
    await input.fill('第一条消息');
    await expect(items).toHaveCount(0);
    await expect(title).toHaveText('暂无会话');
    await expect(hint).toHaveCount(0);
    expect(fixture.runCount()).toBe(0);
    await page.locator('.aui-composer-send').click();
    await expect(items).toHaveCount(1);
    await expect(items).toContainText('第一条消息');
    await expect(empty).toHaveCount(0);
    await expect(page.locator('[data-ui-plugin="conversation-surface"]')).toContainText('wire:first');
    expect(fixture.pendingCount()).toBe(1);
    fixture.finishRun();
    await expect(page.locator('[data-ui-plugin="conversation-surface"]')).toContainText('wire:finished');
    await page.screenshot({ path: path.join(evidence, 'after-first-message.png'), fullPage: true });
    await page.getByRole('button', { name: '新建会话', exact: true }).click();
    await expect(input).toHaveValue('');
    await expect(items).toHaveCount(1);
    await expect(items).toContainText('第一条消息');

    hasHistory = true;
    await page.reload();
    await expect(items).toHaveCount(1);
    await expect(items).toContainText('已保存的会话');
    await expect(empty).toHaveCount(0);
    expect(errors).toEqual([]);
    await writeFile(path.join(evidence, 'verification.json'), JSON.stringify({ geometry, errors }, null, 2));
  } finally {
    releaseHistory?.();
    await fixture.close();
  }
});
