import type { Page } from '@playwright/test'
import type { ForumScenario } from '../../support/forum-api.ts'
import { writeFile } from 'node:fs/promises'
import { issue } from '../../../fixtures/gitee.ts'
import { expect, test } from '../../support/test.ts'

const topics = Array.from({ length: 5000 }, (_, index) => issue({
  id: 990000 + index,
  number: `IB${index}`,
  title: `FEAT: Render buffer topic ${index}`,
  body: `${'用于验证完整卡片的提前渲染与回收。'.repeat(5 + index % 35)}\n![buffer image ${index}](https://example.com/buffer-${index}.svg){thumbhash:"1fsrB38I9wiIh4hwj3CI+AiIgIAICIgA",width:"640",height:"360"}`,
  comments: 0,
}))
test.use({ scenario: { topics, comments: [] }, trace: 'off', channel: 'chromium' })

async function openFeed(page: Page, scenario: ForumScenario): Promise<void> {
  scenario.handle = request => request.path.endsWith('/Feedback/issues') && request.query.get('per_page') === '20'
    ? { data: topics, headers: { 'Total_count': '5000', 'Total_page': '1', 'Access-Control-Expose-Headers': 'Total_count, Total_page' } }
    : undefined
  await page.route(/https:\/\/[^/]*clarity\.ms\//, route => route.abort())
  await page.route('https://example.com/buffer-*.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#4686a0"/></svg>',
  }))
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('feedback')
  await expect(page.locator('.topic-list')).toHaveAttribute('data-total-items', '5000', { timeout: 30_000 })
  await expect(page.locator('.topic-list')).toHaveAttribute('data-windowed', 'true')
  await page.waitForLoadState('networkidle')
  await expect(page.locator('[data-forum-topic="IB0"] h4')).toBeVisible()
  // Install any idle control after initial interaction preloads have been scheduled.
  await page.waitForTimeout(1000)
}

test('behavior: deferred reclamation retains row identity, reverses and remains bounded', async ({ page, scenario }, info) => {
  test.setTimeout(90_000)
  await openFeed(page, scenario)
  await page.evaluate(() => window.scrollTo({ top: 30_000, behavior: 'instant' }))
  await page.waitForTimeout(500)
  await page.evaluate(() => {
    const requestIdle = window.requestIdleCallback.bind(window)
    const cancelIdle = window.cancelIdleCallback.bind(window)
    const pending = new Map<number, IdleRequestCallback>()
    let nextId = 1_000_000
    const originalY = scrollY
    const originalRow = [...document.querySelectorAll<HTMLElement>('.topic-list > li[data-topic-id]')]
      .find(row => row.getBoundingClientRect().bottom > 90 && row.getBoundingClientRect().top < innerHeight)!
    const control = {
      originalY,
      originalRow,
      originalId: originalRow.dataset.topicId,
      pending: () => pending.size,
      flush: () => {
        const batch = [...pending.values()]
        pending.clear()
        for (const callback of batch)
          callback({ didTimeout: false, timeRemaining: () => 50 })
        return batch.length
      },
      restore: () => {
        window.requestIdleCallback = requestIdle
        window.cancelIdleCallback = cancelIdle
        pending.clear()
      },
    }
    window.requestIdleCallback = (callback) => {
      const id = nextId++
      pending.set(id, callback)
      return id
    }
    window.cancelIdleCallback = (id) => {
      if (!pending.delete(id))
        cancelIdle(id)
    }
    Object.assign(window, { bufferIdleControl: control })
  })
  interface IdleControl {
    bufferIdleControl: { originalY: number, originalRow: HTMLElement, originalId: string, pending: () => number, flush: () => number, restore: () => void }
  }
  const inspect = () => page.evaluate(() => {
    const control = (window as unknown as IdleControl).bufferIdleControl
    const current = document.querySelector(`li[data-topic-id="${control.originalId}"]`)
    const rect = control.originalRow.getBoundingClientRect()
    return {
      retained: control.originalRow.isConnected,
      sameNode: current === control.originalRow,
      visible: control.originalRow.isConnected && rect.bottom > 70 && rect.top < innerHeight,
      pending: control.pending(),
      mounted: document.querySelectorAll('.topic-list > li[data-topic-id]').length,
    }
  })
  const snapshots: Array<{ phase: string } & Awaited<ReturnType<typeof inspect>>> = []
  try {
    // A nearby row leaves the render buffer while staying eligible for short
    // retention. Far-away rows are tested separately through repeated teleports.
    await page.evaluate(async () => {
      const control = (window as unknown as IdleControl).bufferIdleControl
      for (let step = 1; step <= 6; step++) {
        window.scrollTo({ top: control.originalY + innerHeight * 1.75 * step / 6, behavior: 'instant' })
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      }
    })
    await expect.poll(async () => (await inspect()).pending).toBeGreaterThan(0)
    snapshots.push({ phase: 'idle-held', ...await inspect() })
    expect(snapshots.at(-1)?.sameNode).toBe(true)
    expect(snapshots.at(-1)?.retained).toBe(true)
    await page.evaluate(() => window.scrollTo({ top: (window as unknown as IdleControl).bufferIdleControl.originalY, behavior: 'instant' }))
    await expect.poll(async () => (await inspect()).sameNode).toBe(true)
    await expect.poll(async () => (await inspect()).visible).toBe(true)
    snapshots.push({ phase: 'reversed', ...await inspect() })
    await page.evaluate(() => {
      const control = (window as unknown as IdleControl).bufferIdleControl
      // Clear the resting 0.75-viewport buffer even after row-height anchoring.
      window.scrollTo({ top: control.originalY + innerHeight * 1.75, behavior: 'instant' })
    })
    await page.waitForTimeout(350)
    await expect.poll(async () => (await inspect()).pending).toBeGreaterThan(0)
    const flushed = await page.evaluate(() => (window as unknown as IdleControl).bufferIdleControl.flush())
    expect(flushed).toBeGreaterThan(0)
    await expect.poll(async () => (await inspect()).retained).toBe(false)
    snapshots.push({ phase: 'idle-reclaimed', ...await inspect() })
    for (const fraction of [0.8, 0.1, 0.95, 0.3, 0.7, 0.05]) {
      await page.evaluate(async (fraction) => {
        window.scrollTo({ top: (document.documentElement.scrollHeight - innerHeight) * fraction, behavior: 'instant' })
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      }, fraction)
      const snapshot = { phase: `teleport-${fraction}`, ...await inspect() }
      snapshots.push(snapshot)
      expect(snapshot.mounted).toBeLessThanOrEqual(64)
      const visible = await page.locator('.topic-list > li[data-topic-id]').evaluateAll(rows => rows.filter((row) => {
        const rect = row.getBoundingClientRect()
        return rect.bottom > 70 && rect.top < innerHeight && row.querySelector('h4 a') && row.querySelector('.forum-image-source')
      }).length)
      expect(visible).toBeGreaterThan(0)
    }
  }
  finally {
    await writeFile(info.outputPath('render-buffer-reclamation.json'), JSON.stringify(snapshots, null, 2))
    await page.evaluate(() => (window as unknown as IdleControl).bufferIdleControl.restore())
  }
})
