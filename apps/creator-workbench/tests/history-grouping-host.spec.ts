import { expect, test, type Locator } from '@playwright/test';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnectionHostFixture } from './support/agent-connection-host.js';
import { createEmptyHistoryHost } from './support/empty-history-host.js';
import { historyDetailResponse, historyListResponse } from './support/history-backend.js';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const evidence = path.join(repository, 'artifacts/history-grouping-browser-20261202');

async function visibleGroups(list: Locator) {
  return list.locator('[data-slot="aui_thread-list-items"]').evaluate(element => {
    const groups: Record<string, string[]> = {};
    for (const group of element.querySelectorAll('[data-slot="aui_thread-list-group"]')) {
      const label = group.querySelector('[data-slot="aui_thread-list-group-label"]')?.textContent ?? '';
      // Local unsaved threads remain visible, but are not HTTP fixture records.
      groups[label] = [...group.querySelectorAll('[data-slot="aui_thread-list-item-title"]')]
        .map(node => node.textContent ?? '').filter(title => title && title !== '新会话' && title !== 'New Chat');
    }
    return groups;
  });
}

test('overflowing history titles scroll to the end on hover or keyboard focus', async ({ page }) => {
  const fixture = await createEmptyHistoryHost();
  const records = [
    { id: 'long', title: '历史：已完成前端工具调用，查看最终结果' },
    { id: 'short', title: '历史：基础会话' },
  ];
  try {
    await page.route(`${fixture.hostOrigin}history/**`, route => route.fulfill({ json: historyListResponse(records) }));
    await page.goto(fixture.hostOrigin);
    const titles = page.locator('[data-slot="aui_thread-list-item-title"]');
    const long = titles.filter({ hasText: records[0]!.title });
    const short = titles.filter({ hasText: records[1]!.title });
    const animationsAfterLayout = (title: Locator) => title.evaluate(async element => {
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return element.getAnimations({ subtree: true }).length;
    });
    const offset = () => long.evaluate(element => {
      return element.getBoundingClientRect().left - element.firstElementChild!.getBoundingClientRect().left;
    });
    await expect(long).toBeVisible();
    await long.hover();
    const overflow = await long.evaluate(element => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeGreaterThan(0);
    await expect.poll(() => animationsAfterLayout(long)).toBe(1);
    // 让动画自然滚完，逐帧确认文字没有回跳或突然移到末尾。
    const positions = await long.evaluate(async element => {
      const text = element.firstElementChild!;
      const animation = text.getAnimations()[0]!;
      const frames: number[] = [];
      do {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        frames.push(element.getBoundingClientRect().left - text.getBoundingClientRect().left);
      } while (animation.playState === 'running' && frames.length < 1200);
      return frames;
    });
    expect(positions.length).toBeGreaterThan(10);
    for (let i = 1; i < positions.length; i++) {
      const step = positions[i]! - positions[i - 1]!;
      expect(step).toBeGreaterThanOrEqual(-0.1);
      expect(step).toBeLessThan(overflow / 4);
    }
    expect(Math.abs(await offset() - overflow)).toBeLessThan(1);
    await short.hover();
    await expect.poll(offset).toBe(0);
    expect(await animationsAfterLayout(short)).toBe(0);

    const trigger = page.locator('[data-slot="aui_thread-list-item-trigger"]').filter({ has: long });
    await page.keyboard.press('Tab');
    await trigger.focus();
    await expect.poll(offset).toBeGreaterThan(0);
    await trigger.blur();
    await expect.poll(offset).toBe(0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await long.hover();
    expect(await animationsAfterLayout(long)).toBe(0);
  } finally {
    await page.goto('about:blank');
    await fixture.close();
  }
});

test('group headers toggle across the full row and keep other groups independent', async ({ page }) => {
  const fixture = await createEmptyHistoryHost();
  const screenshots = path.join(repository, 'artifacts/history-group-collapse-20261205');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const records = [
    { id: 'today-plan', title: '帮我整理本周工作计划', updatedAt: '2026-12-05T09:00:00+08:00' },
    { id: 'today-dashboard', title: '设计一个数据看板', updatedAt: '2026-12-05T08:00:00+08:00' },
    { id: 'yesterday-review', title: '检查项目的页面布局', updatedAt: '2026-12-04T15:00:00+08:00' },
    { id: 'yesterday-notes', title: '整理会议记录', updatedAt: '2026-12-04T10:00:00+08:00' },
    { id: 'older-guide', title: '编写产品使用说明', updatedAt: '2026-12-01T12:00:00+08:00' },
  ];
  try {
    await page.clock.setFixedTime(new Date('2026-12-05T12:00:00+08:00'));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route(`${fixture.hostOrigin}history/**`, route => route.fulfill({ json: historyListResponse(records) }));
    await page.goto(fixture.hostOrigin);
    const list = page.locator('[data-ui-plugin="conversation-thread-list"]');
    await expect(list).toBeVisible();
    const today = list.getByRole('button', { name: '今天', exact: true });
    const yesterday = list.getByRole('button', { name: '昨天', exact: true });
    const earlier = list.getByRole('button', { name: '更早', exact: true });
    await expect(today).toHaveAttribute('aria-expanded', 'true');
    const header = await today.boundingBox();
    const group = await list.locator('[data-slot="aui_thread-list-group"]').first().boundingBox();
    if (!header || !group) throw new Error('Missing visible group header');
    expect(Math.abs(header.width - group.width)).toBeLessThan(1);

    // Check blank space in the middle and both edges, as well as the label.
    for (const x of [header.width / 2, 3, header.width - 3]) {
      await today.click({ position: { x, y: header.height / 2 } });
      await expect(today).toHaveAttribute('aria-expanded', 'false');
      await expect(list.getByText(records[0]!.title, { exact: true })).not.toBeVisible();
      await expect(yesterday).toHaveAttribute('aria-expanded', 'true');
      await today.getByText('今天', { exact: true }).click();
      await expect(today).toHaveAttribute('aria-expanded', 'true');
    }
    await today.focus();
    await today.press('Space');
    await expect(today).toHaveAttribute('aria-expanded', 'false');
    await today.press('Enter');
    await expect(today).toHaveAttribute('aria-expanded', 'true');
    await mkdir(screenshots, { recursive: true });
    await page.mouse.move(600, 400);
    await page.screenshot({ path: path.join(screenshots, 'expanded.png'), fullPage: true });
    await yesterday.click({ position: { x: header.width / 2, y: header.height / 2 } });
    await earlier.click({ position: { x: header.width / 2, y: header.height / 2 } });
    await expect(yesterday).toHaveAttribute('aria-expanded', 'false');
    await expect(earlier).toHaveAttribute('aria-expanded', 'false');
    await expect(list.getByText(records[0]!.title, { exact: true })).toBeVisible();
    await expect(list.getByText(records[2]!.title, { exact: true })).not.toBeVisible();
    await expect(list.getByText(records[4]!.title, { exact: true })).not.toBeVisible();
    await page.mouse.move(600, 400);
    await page.screenshot({ path: path.join(screenshots, 'collapsed.png'), fullPage: true });
    const sidebar = await page.locator('.app-ui-layout-collapsible-panel').first().boundingBox();
    if (!sidebar) throw new Error('Missing visible sidebar');
    await page.screenshot({ path: path.join(screenshots, 'sidebar-collapsed.png'), clip: { ...sidebar, height: 440 } });
    expect(errors).toEqual([]);
  } finally {
    await page.goto('about:blank');
    await fixture.close();
  }
});

for (const loadMoreMode of ['manual', 'scroll'] as const) {
  test(`history pagination ${loadMoreMode} keeps search and navigation fixed`, async ({ page }) => {
    const fixture = await createEmptyHistoryHost({ prepareHost: async root => {
      const entry = path.join(root, 'src/agent-ui/plugins/conversation-thread-list/index.tsx');
      const original = await readFile(entry, 'utf8');
      expect(original).toContain('<Implementation');
      // Omission exercises the default; scroll is a direct component prop.
      if (loadMoreMode === 'scroll') await writeFile(entry, original.replace('<Implementation', '<Implementation loadMoreMode="scroll"'));
    } });
    const cursors: string[] = [];
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    let releaseFailure: (() => void) | undefined;
    const pendingFailure = new Promise<void>(resolve => { releaseFailure = resolve; });
    const records = (start: number, count: number) => Array.from({ length: count }, (_, index) => ({
      id: `history-${start + index}`, title: `历史会话 ${start + index}`, updatedAt: '2026-12-05T09:00:00+08:00',
    }));
    const frame = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    try {
      await page.clock.setFixedTime(new Date('2026-12-05T12:00:00+08:00'));
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.route(`${fixture.hostOrigin}history/**`, async route => {
        const cursor = new URL(route.request().url()).searchParams.get('cursor');
        if (cursor) cursors.push(cursor);
        if (cursor === 'page-two' && cursors.length === 1) {
          await pendingFailure;
          return route.fulfill({ status: 503, body: 'Page unavailable' });
        }
        const result = historyListResponse(cursor === 'page-three' ? records(53, 12) : cursor ? records(41, 12) : records(1, 40));
        // Both supported end markers: explicit null and an omitted cursor.
        const pagination = cursor === 'page-three'
          ? loadMoreMode === 'scroll' ? {} : { next_cursor: null }
          : { next_cursor: cursor ? 'page-three' : 'page-two' };
        return route.fulfill({ json: { ...result, body: { ...result.body, ...pagination } } });
      });
      await page.goto(fixture.hostOrigin);
      const list = page.locator('[data-ui-plugin="conversation-thread-list"]');
      const scroll = list.locator('[data-slot="aui_thread-list-items"]');
      const titles = scroll.locator('[data-slot="aui_thread-list-item-title"]');
      const search = list.locator('[data-slot="aui_thread-list-search"]');
      const navigation = page.locator('[data-ui-plugin="navigation-menu"]');
      await expect(titles).toHaveCount(40);
      const before = { search: await search.boundingBox(), navigation: await navigation.boundingBox() };
      expect(await scroll.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
      await page.mouse.move(700, 150);
      await page.mouse.wheel(0, 600);
      await frame();
      expect(cursors).toEqual([]);
      await scroll.evaluate(element => { element.scrollTop = element.scrollHeight; });
      const button = list.locator('[data-slot="agent-ui-thread-list-load-more"]');
      if (loadMoreMode === 'scroll') await expect(button).toHaveCount(0);
      if (loadMoreMode === 'manual') {
        await frame();
        expect(cursors).toEqual([]);
        await button.click();
      }
      await expect.poll(() => cursors).toEqual(['page-two']);
      if (loadMoreMode === 'manual') await expect(button).toBeDisabled();
      else {
        const loading = list.locator('.conversation-thread-list-loading');
        await expect(loading).toHaveText('');
        await expect(loading.locator('svg')).toHaveCount(0);
        await expect(loading.locator('.conversation-thread-list-loading-bar')).toHaveCount(2);
        await scroll.evaluate(element => { element.scrollTop = element.scrollHeight; });
        const screenshotRoot = path.join(repository, 'artifacts/history-pagination-20261205');
        await mkdir(screenshotRoot, { recursive: true });
        await page.screenshot({ path: path.join(screenshotRoot, 'scroll-loading-skeleton.png'), fullPage: true });
        const loadingArea = await scroll.boundingBox();
        if (!loadingArea) throw new Error('Missing loading scroll area');
        await page.screenshot({ path: path.join(screenshotRoot, 'scroll-loading-skeleton-detail.png'), clip: {
          x: Math.max(0, loadingArea.x - 12), y: loadingArea.y + loadingArea.height - 270,
          width: loadingArea.width + 24, height: 270,
        } });
      }
      await scroll.evaluate(element => { element.scrollTop = 0; element.scrollTop = element.scrollHeight; });
      await frame();
      expect(cursors).toEqual(['page-two']);
      releaseFailure?.();
      await expect(list.locator('[data-slot="agent-ui-thread-list-pagination"] [role="alert"]')).toBeVisible();
      const retry = loadMoreMode === 'manual' ? button : list.locator('[data-slot="agent-ui-thread-list-retry"]');
      await expect(retry).toHaveText('重试');
      await scroll.evaluate(element => { element.scrollTop = 0; element.scrollTop = element.scrollHeight; });
      await frame();
      expect(cursors).toEqual(['page-two']);
      await retry.click();
      await expect(titles).toHaveCount(52);
      expect(cursors).toEqual(['page-two', 'page-two']);
      await scroll.evaluate(element => { element.scrollTop = element.scrollHeight; });
      if (loadMoreMode === 'manual') {
        await frame();
        expect(cursors).toEqual(['page-two', 'page-two']);
        await button.click();
      }
      await expect(titles).toHaveCount(64);
      await expect(button).toHaveCount(0);
      await expect(list.locator('[data-slot="agent-ui-thread-list-pagination"]')).toHaveCount(0);
      await expect(list.locator('.conversation-thread-list-loading')).toHaveCount(0);
      expect(cursors).toEqual(['page-two', 'page-two', 'page-three']);
      // End of pagination is final even if scrolling and layout change again.
      await scroll.evaluate(element => { element.scrollTop = 0; element.scrollTop = element.scrollHeight; });
      await list.getByRole('button', { name: '今天', exact: true }).click();
      await list.getByRole('button', { name: '今天', exact: true }).click();
      const bounds = await scroll.boundingBox();
      if (!bounds) throw new Error('Missing history scroll area');
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.wheel(0, 1800);
      await frame();
      expect(cursors).toEqual(['page-two', 'page-two', 'page-three']);
      const after = { search: await search.boundingBox(), navigation: await navigation.boundingBox() };
      expect(after).toEqual(before);
      expect(await scroll.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await expect(list).not.toHaveAttribute('loadmoremode');
      expect(errors).toEqual([]);
      const output = path.join(repository, 'artifacts/history-pagination-20261205');
      await mkdir(output, { recursive: true });
      await page.screenshot({ path: path.join(output, `${loadMoreMode}-scrolled.png`), fullPage: true });
      await writeFile(path.join(output, `${loadMoreMode}-result.json`), JSON.stringify({ cursors, before, after, errors }, null, 2));
    } finally {
      releaseFailure?.();
      await page.goto('about:blank');
      await fixture.close();
    }
  });
}

test('folding never requests a page and scroll mode has no manual load-more entry', async ({ page }) => {
  const fixture = await createEmptyHistoryHost({ prepareHost: async root => {
    const entry = path.join(root, 'src/agent-ui/plugins/conversation-thread-list/index.tsx');
    const original = await readFile(entry, 'utf8');
    await writeFile(entry, original.replace('<Implementation', '<Implementation loadMoreMode="scroll"'));
  } });
  const cursors: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let releasePage: (() => void) | undefined;
  const pendingPage = new Promise<void>(resolve => { releasePage = resolve; });
  const records = (start: number, count: number, day: number) => Array.from({ length: count }, (_, index) => ({
    id: `fold-${start + index}`, title: `会话 ${start + index}`, updatedAt: `2026-12-${String(day).padStart(2, '0')}T09:00:00+08:00`,
  }));
  const frame = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  try {
    await page.clock.setFixedTime(new Date('2026-12-05T12:00:00+08:00'));
    await page.setViewportSize({ width: 1280, height: 700 });
    await page.route(`${fixture.hostOrigin}history/**`, async route => {
      const cursor = new URL(route.request().url()).searchParams.get('cursor');
      if (cursor) cursors.push(cursor);
      if (cursor === 'page-two') await pendingPage;
      const result = historyListResponse(cursor === 'page-three' ? records(61, 10, 2) : cursor ? records(41, 20, 5) : [
        ...records(1, 12, 5), ...records(13, 14, 4), ...records(27, 14, 2),
      ]);
      return route.fulfill({ json: { ...result, body: { ...result.body, next_cursor: cursor === 'page-three' ? null : cursor ? 'page-three' : 'page-two' } } });
    });
    await page.goto(fixture.hostOrigin);
    const list = page.locator('[data-ui-plugin="conversation-thread-list"]');
    const scroll = list.locator('[data-slot="aui_thread-list-items"]');
    const search = list.locator('[data-slot="aui_thread-list-search"]');
    const today = list.getByRole('button', { name: '今天', exact: true });
    const yesterday = list.getByRole('button', { name: '昨天', exact: true });
    const earlier = list.getByRole('button', { name: '更早', exact: true });
    await expect(list.locator('[data-slot="aui_thread-list-item-title"]')).toHaveCount(40);
    const before = await search.boundingBox();
    await expect(list.locator('[data-slot="agent-ui-thread-list-load-more"]')).toHaveCount(0);
    for (const heading of [today, yesterday, earlier]) await heading.click();
    await frame();
    // Check a quiet period as well as immediate layout, so a delayed observer
    // reconnect cannot silently resume paging after the fold.
    await page.waitForTimeout(700);
    expect(cursors).toEqual([]);
    await expect(list.locator('[data-slot="aui_thread-list-item-title"]')).toHaveCount(0);
    const area = await scroll.boundingBox();
    if (!area) throw new Error('Missing list scroll area');
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.wheel(0, 600);
    await frame();
    expect(cursors).toEqual([]);
    await today.click();
    await frame();
    expect(cursors).toEqual([]);
    await page.mouse.move(700, 150);
    await page.mouse.wheel(0, 600);
    await frame();
    expect(cursors).toEqual([]);
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.wheel(0, 2000);
    await expect.poll(() => cursors).toEqual(['page-two']);
    await expect(list.locator('[data-slot="agent-ui-thread-list-pagination"] [role="status"]')).toBeVisible();
    // A request started before the next fold can finish, but its hidden rows
    // must not cause another automatic page request.
    await today.click();
    const response = page.waitForResponse(reply => new URL(reply.url()).searchParams.get('cursor') === 'page-two');
    releasePage?.();
    await response;
    await expect(list.locator('[data-slot="agent-ui-thread-list-pagination"] [role="status"]')).toHaveCount(0);
    await page.waitForTimeout(700);
    expect(cursors).toEqual(['page-two']);
    await today.focus();
    await today.press('Space');
    await expect(today).toHaveAttribute('aria-expanded', 'true');
    await today.press('Space');
    await expect(today).toHaveAttribute('aria-expanded', 'false');
    await frame();
    expect(cursors).toEqual(['page-two']);
    await today.click();
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.wheel(0, 3000);
    await expect.poll(() => cursors).toEqual(['page-two', 'page-three']);
    await expect(list.locator('[data-slot="agent-ui-thread-list-pagination"]')).toHaveCount(0);
    expect(await search.boundingBox()).toEqual(before);
    expect(errors).toEqual([]);
  } finally {
    releasePage?.();
    await page.goto('about:blank');
    await fixture.close();
  }
});

for (const mode of ['platform', 'assistant', 'embedded'] as const) {
  test(`${mode} applies the documented rules to the existing generated list`, async ({ page }) => {
    const date = (daysAgo: number, localHour = 12) => new Date(Date.UTC(2026, 11, 2 - daysAgo, localHour - 8)).toISOString();
    const firstPage = [
      { id: 'today-early', title: 'today-early', updatedAt: date(0, 8) },
      { id: 'week-boundary', title: 'week-boundary', updatedAt: date(6) },
      { id: 'month-start', title: 'month-start', updatedAt: date(7) },
      { id: 'today-late', title: 'today-late', updatedAt: date(0, 16) },
      { id: 'yesterday', title: 'yesterday', updatedAt: date(1) },
      { id: 'month-end', title: 'month-end', updatedAt: date(29) },
      { id: 'earlier', title: 'earlier', updatedAt: date(30) },
      { id: 'missing', title: 'missing' },
      { id: 'invalid', title: 'invalid', updatedAt: 'invalid' },
      { id: 'archived', title: 'archived', status: 'archived', updatedAt: date(4) },
    ];
    const secondPage = [
      { id: 'week-new', title: 'week-new', updatedAt: date(2) },
      { id: 'today-new', title: 'today-new', updatedAt: date(0, 18) },
    ];
    const fixture = await createConnectionHostFixture({ mode, hostPreview: false, prepareHost: async root => {
      // Verify the independent frontend; omit the fixture's Creator Dock client,
      // whose background project inspection can overlap this live edit.
      await writeFile(path.join(root, 'index.html'), '<div id="root"></div><script type="module" src="/src/main.tsx"></script>');
      await writeFile(path.join(root, 'src/main.tsx'), `
import { createRoot } from 'react-dom/client';
import { Agent } from './agent-ui';
import { createConversationDataSource } from './agent-ui/services/conversations';
import './host.css';
const history = createConversationDataSource({ endpoint: '/history' });
createRoot(document.getElementById('root')!).render(<Agent conversationDataSource={history} />);
`);
    } });
    const errors: string[] = [];
    const listRequests: (string | null)[] = [];
    const details: string[] = [];
    let failPage = false;
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.clock.setFixedTime(new Date('2026-12-02T12:00:00+08:00'));
      await page.route(`${fixture.hostOrigin}history/**`, async route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/history/conversations') {
          const cursor = url.searchParams.get('cursor');
          listRequests.push(cursor);
          if (cursor && failPage) return route.fulfill({ status: 503, body: 'Page unavailable' });
          const result = historyListResponse(cursor ? secondPage : firstPage);
          return route.fulfill({ json: { ...result, body: { ...result.body, next_cursor: cursor ? null : 'page-two' } } });
        }
        const id = url.pathname.split('/').at(-1)!;
        details.push(id);
        return route.fulfill({ json: historyDetailResponse({
          id, title: id, history: { messages: [{ type: 'ai', id: `message-${id}`, content: `loaded:${id}` }] },
        }) });
      });
      await page.setViewportSize({ width: 1440, height: 1100 });
      await page.goto(fixture.hostOrigin);
      const list = page.locator('[data-ui-plugin="conversation-thread-list"]');
      const showHistory = async () => {
        if (mode === 'assistant') {
          const open = page.getByRole('button', { name: '打开助手', exact: true });
          await expect.poll(async () => await open.isVisible() || await page.locator('.aui-composer-root').isVisible()).toBe(true);
          if (await open.isVisible()) await open.click();
        }
        await expect(page.locator('.aui-composer-root')).toBeVisible();
        if (!await list.isVisible()) await page.getByRole('button', { name: /^(切换侧边栏|历史会话)$/ }).click();
        await expect(list).toBeVisible();
      };
      await showHistory();
      const headings = list.locator('[data-slot="aui_thread-list-group-label"]');
      await expect(headings).toHaveText(['今天', '昨天', '更早']);
      const before = await visibleGroups(list);
      expect(before['今天']).toEqual(['missing', 'invalid', 'today-early', 'today-late']);
      expect(listRequests.filter(cursor => cursor !== null)).toEqual([]);
      const today = list.getByRole('button', { name: '今天', exact: true });
      const yesterday = list.getByRole('button', { name: '昨天', exact: true });
      await today.click();
      await expect(today).toHaveAttribute('aria-expanded', 'false');
      await expect(list.getByText('today-early', { exact: true })).not.toBeVisible();
      await expect(list.getByText('yesterday', { exact: true })).toBeVisible();
      await yesterday.click();
      await expect(yesterday).toHaveAttribute('aria-expanded', 'false');
      await expect(list.getByText('earlier', { exact: true })).toBeVisible();
      await today.focus();
      await today.press('Enter');
      await expect(list.getByText('today-early', { exact: true })).toBeVisible();
      await expect(yesterday).toHaveAttribute('aria-expanded', 'false');
      await today.press('Space');
      await expect(today).toHaveAttribute('aria-expanded', 'false');
      await today.press('Enter');
      await yesterday.click();
      expect(await visibleGroups(list)).toEqual(before);

      // Apply the exact documentation sample to the generated application entry.
      const documentation = await readFile(path.join(repository, 'website/docs/plugins/conversation-thread-list.mdx'), 'utf8');
      const section = documentation.slice(documentation.indexOf('### 自定义时间分组与业务分组'));
      const rules = section.match(/```tsx[^\n]*\n([\s\S]*?)```/)?.[1];
      const diff = section.match(/```diff[^\n]*\n([\s\S]*?)```/)?.[1];
      if (!rules || !diff) throw new Error('Missing documented grouping example');
      const attributes = diff.split('\n').filter(line => line.startsWith('+')).map(line => line.slice(1)).join('\n');
      const entry = path.join(fixture.hostRoot, 'src/agent-ui/plugins/conversation-thread-list/index.tsx');
      const original = await readFile(entry, 'utf8');
      const customized = rules.replace('import { useLocale,', 'import { useLocale as useHistoryLocale,') + '\n' + original
        .replace('  return (', "  const labels = useHistoryLocale('threadList');\n  return (")
        .replace('{...props}', `{...props}\n${attributes}`);
      expect(customized).toContain(mode === 'platform' ? '<Implementation' : '<CanonicalConversationThreadList');
      expect(customized).not.toContain('renderList=');
      await mkdir(evidence, { recursive: true });
      await writeFile(path.join(evidence, `${mode}-application.tsx`), customized);
      await writeFile(entry, customized);
      // Flush the fixture's warmed Vite graph before reloading, so the browser
      // cannot receive the pre-edit transform while the fs watcher catches up.
      await fixture.writeHostEntry(await readFile(path.join(fixture.hostRoot, 'src/main.tsx'), 'utf8'));
      const servedEntry = await page.request.get(`${fixture.hostOrigin}src/agent-ui/plugins/conversation-thread-list/index.tsx`);
      expect(await servedEntry.text()).toContain('groupRecentHistory');
      await page.reload();
      await showHistory();
      await expect(headings).toHaveText(['今天', '过去 7 天', '过去 30 天', '更早']);
      const after = await visibleGroups(list);
      expect(after).toEqual({
        '今天': ['missing', 'invalid', 'today-late', 'today-early'],
        '过去 7 天': ['yesterday', 'week-boundary'],
        '过去 30 天': ['month-start', 'month-end'],
        '更早': ['earlier'],
      });

      const loadMore = list.locator('[data-slot="agent-ui-thread-list-load-more"]');
      expect(listRequests.filter(cursor => cursor !== null)).toEqual([]);
      failPage = true;
      await loadMore.click();
      await expect(list.locator('[data-slot="agent-ui-thread-list-pagination"] [role="alert"]')).toBeVisible();
      expect(await visibleGroups(list)).toEqual(after);
      failPage = false;
      await loadMore.click();
      await expect(loadMore).toHaveCount(0);
      const afterPage = await visibleGroups(list);
      expect(afterPage).toEqual({
        ...after,
        '今天': ['missing', 'invalid', 'today-new', 'today-late', 'today-early'],
        '过去 7 天': ['yesterday', 'week-new', 'week-boundary'],
      });
      expect(listRequests.filter(cursor => cursor !== null)).toEqual(['page-two', 'page-two']);
      await mkdir(evidence, { recursive: true });
      await page.screenshot({ path: path.join(evidence, `${mode}-custom-groups.png`), fullPage: true });

      const search = list.locator('[data-slot="aui_thread-list-search"] input');
      await search.fill('week-');
      await expect(headings).toHaveText(['过去 7 天']);
      await expect(list.locator('[data-slot="aui_thread-list-item-title"]')).toHaveText(['week-new', 'week-boundary']);
      await search.fill('');
      const archive = list.locator('[data-slot="agent-ui-archived-threads"]');
      await archive.locator('summary').click();
      await expect(archive.locator('[data-slot="aui_thread-list-item-title"]')).toHaveText(['archived']);
      await list.locator('[data-slot="aui_thread-list-item-trigger"]').filter({ hasText: 'month-start' }).click();
      await expect(page.locator('[data-ui-plugin="conversation-surface"]')).toContainText('loaded:month-start');
      expect(details).toContain('month-start');
      expect(errors).toEqual([]);
      await writeFile(path.join(evidence, `${mode}-application.tsx`), customized);
      await writeFile(path.join(evidence, `${mode}-result.json`), JSON.stringify({ mode, before, after, afterPage, listRequests, details, errors }, null, 2));
    } finally {
      await page.goto('about:blank');
      try {
        await fixture.close();
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && (error.code === 'ENOTEMPTY' || error.code === 'EBUSY'))) throw error;
        // Retry removal of this test's own temporary directory after async
        // server disposal; keep the shared fixture unchanged.
        await rm(path.dirname(fixture.hostRoot), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    }
  });
}
