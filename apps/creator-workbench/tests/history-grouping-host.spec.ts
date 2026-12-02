import { expect, test, type Locator } from '@playwright/test';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnectionHostFixture } from './support/agent-connection-host.js';
import { historyDetailResponse, historyListResponse } from './support/history-backend.js';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const evidence = path.join(repository, 'artifacts/history-grouping-browser-20261202');

async function visibleGroups(list: Locator) {
  return list.locator('[data-slot="aui_thread-list-items"]').evaluate(element => {
    const groups: Record<string, string[]> = {};
    let current: string[] = [];
    for (const child of element.children) {
      if (child.matches('[data-slot="aui_thread-list-group-label"]')) {
        current = [];
        groups[child.textContent ?? ''] = current;
      } else {
        const title = child.querySelector('[data-slot="aui_thread-list-item-title"]')?.textContent;
        // Local unsaved threads remain visible, but are not HTTP fixture records.
        if (title && title !== '新会话' && title !== 'New Chat') current.push(title);
      }
    }
    return groups;
  });
}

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
