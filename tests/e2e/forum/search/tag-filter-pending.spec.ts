import type { Page } from '@playwright/test'
import { comment, issue } from '../../../fixtures/gitee.ts'
import { expect, test } from '../../support/test.ts'
import { clickTagFilter } from './tag-filter-response.ts'

const topics = Array.from({ length: 40 }, (_, index) => issue({
  id: 930000 + index,
  number: String(3000 + index),
  comments: index === 0 ? 1 : 0,
  labels: [{ name: 'TYP-FEAT' }, { name: index % 2 ? 'CATA-LOGIN' : 'CATA-DOCS' }],
}))

const virtualTopics = Array.from({ length: 120 }, (_, index) => issue({
  id: 931000 + index,
  number: String(4000 + index),
  comments: 0,
  labels: [{ name: 'TYP-FEAT' }, { name: index % 2 ? 'CATA-LOGIN' : 'CATA-DOCS' }],
}))

const leavingTopics = Array.from({ length: 40 }, (_, index) => issue({
  id: 932000 + index,
  number: String(5000 + index),
  comments: 0,
  labels: [
    { name: 'TYP-FEAT' },
    ...(index % 2 === 0 ? [{ name: 'CATA-DOCS' }] : []),
    ...(index % 2 === 1 || index % 4 === 0 ? [{ name: 'CATA-LOGIN' }] : []),
  ],
}))

function deferred() {
  let release: () => void = () => {}
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

async function pauseClock(page: Page): Promise<void> {
  await page.clock.install()
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1_000)
}

test.use({ scenario: { topics, comments: [comment({ body: 'Retained comment summary' }, topics[0])] } })

test('slow tag filtering keeps rows for 199ms, then swaps them for an accessible skeleton', async ({ page, scenario }) => {
  const pending = deferred()
  scenario.handle = async (request) => {
    if (request.query.get('labels')?.includes('CATA-DOCS'))
      await pending.promise
    return undefined
  }
  await page.goto('feedback')
  const rows = page.locator('.topic-list > li[data-topic-id]')
  await expect(rows).toHaveCount(20, { timeout: 30_000 })
  await expect(page.locator('[data-topic-id="3000"] .topic-comment')).toContainText('Retained comment summary')
  await pauseClock(page)
  const skeleton = page.locator('[data-forum-list-skeleton]')
  try {
    await clickTagFilter(page, '文档问题')
    await expect(page).toHaveURL(/tags/)
    await page.clock.runFor(199)
    await expect(skeleton).toHaveCount(0)
    await expect(rows).toHaveCount(20)
    await expect(page.locator('[data-topic-id="3000"]')).toBeVisible()

    await page.clock.runFor(1)
    await expect(skeleton).toBeVisible()
    await expect(skeleton).toHaveAttribute('data-skeleton-state', 'pending')
    await expect(skeleton).toHaveAttribute('role', 'status')
    await expect(skeleton).toHaveAttribute('aria-busy', 'true')
    await expect(skeleton.locator('[data-slot="skeleton"]').first()).toBeVisible()
    await expect(page.locator('.topic-list')).toHaveCount(0)
    pending.release()
  }
  finally {
    pending.release()
    await page.clock.resume()
  }

  await expect(skeleton).toHaveCount(0)
  const list = page.locator('.topic-list')
  await expect(list).toHaveAttribute('data-total-items', '20')
  await expect(list).toHaveAttribute('data-windowed', 'false')
  await expect(list.locator(':scope > li[data-topic-id]')).toHaveCount(20)
  await expect(list.locator('[data-topic-id="3001"]')).toHaveCount(0)
  expect(await list.evaluate((element) => {
    const { height, minHeight } = (element as HTMLElement).style
    return { height, minHeight }
  })).toEqual({ height: '', minHeight: '' })
  expect(await list.locator(':scope > li[data-topic-id]').evaluateAll(elements => elements.every((element) => {
    const { position, top } = (element as HTMLElement).style
    return !position && !top
  }))).toBe(true)
})

test('a slow filter to an empty result shows the skeleton before the empty state', async ({ page, scenario }) => {
  const pending = deferred()
  scenario.handle = async (request) => {
    if (request.query.get('labels')?.includes('CATA-TYPOS'))
      await pending.promise
    return undefined
  }
  await page.goto('feedback')
  await expect(page.locator('.topic-list > li[data-topic-id]')).toHaveCount(20, { timeout: 30_000 })
  await pauseClock(page)
  const skeleton = page.locator('[data-forum-list-skeleton]')
  try {
    await clickTagFilter(page, '错别字')
    await page.clock.runFor(200)
    await expect(skeleton).toHaveAttribute('data-skeleton-state', 'pending')
    await expect(page.getByTestId('feedback-empty-state')).toHaveCount(0)
    pending.release()
  }
  finally {
    pending.release()
    await page.clock.resume()
  }

  await expect(skeleton).toHaveCount(0)
  await expect(page.locator('.topic-list')).toHaveAttribute('data-total-items', '0')
  await expect(page.locator('.topic-list > li[data-topic-id]')).toHaveCount(0)
  await expect(page.getByTestId('feedback-empty-state')).toBeVisible()
})

test('loading another page keeps the list mounted beyond the skeleton delay', async ({ page, scenario }) => {
  const pending = deferred()
  let requestedPage = false
  scenario.handle = async (request) => {
    if (request.query.get('page') === '2') {
      requestedPage = true
      await pending.promise
    }
    return undefined
  }
  await page.goto('feedback')
  const rows = page.locator('.topic-list > li[data-topic-id]')
  await expect(rows).toHaveCount(20, { timeout: 30_000 })
  await pauseClock(page)
  try {
    await page.getByRole('button', { name: '加载更多', exact: true })
      .evaluate(element => (element as HTMLButtonElement).click())
    await expect.poll(() => requestedPage).toBe(true)
    await page.clock.runFor(250)
    await expect(page.locator('[data-forum-list-skeleton]')).toHaveCount(0)
    await expect(rows).toHaveCount(20)
    pending.release()
  }
  finally {
    pending.release()
    await page.clock.resume()
  }

  await expect(page.locator('.topic-list')).toHaveAttribute('data-total-items', '40')
  await expect(rows).toHaveCount(40)
})

test('reversing a pending filter cancels the skeleton delay', async ({ page, scenario }) => {
  const pending = deferred()
  scenario.handle = async (request) => {
    if (request.query.get('labels')?.includes('CATA-DOCS'))
      await pending.promise
    return undefined
  }
  await page.goto('feedback')
  const rows = page.locator('.topic-list > li[data-topic-id]')
  await expect(rows).toHaveCount(20, { timeout: 30_000 })
  await pauseClock(page)
  const filter = page.locator('.aside-tag-filter button').filter({ hasText: '文档问题' })
  try {
    await clickTagFilter(page, '文档问题')
    await expect(filter).toHaveAttribute('aria-pressed', 'true')
    await page.clock.runFor(150)
    await expect(page.locator('[data-forum-list-skeleton]')).toHaveCount(0)

    await clickTagFilter(page, '文档问题')
    await expect(filter).toHaveAttribute('aria-pressed', 'false')
    await page.clock.runFor(300)
    await expect(page.locator('[data-forum-list-skeleton]')).toHaveCount(0)
    await expect(rows).toHaveCount(20)
    pending.release()
  }
  finally {
    pending.release()
    await page.clock.resume()
  }

  await expect(page.locator('[data-forum-list-skeleton]')).toHaveCount(0)
  await expect(rows).toHaveCount(20)
})

test.describe('retained-row exit', () => {
  test.use({ scenario: { topics: leavingTopics, comments: [] } })

  test('a slow filter during exit clears leave state before showing the skeleton', async ({ page, scenario }) => {
    const pending = deferred()
    scenario.handle = async (request) => {
      if (request.query.get('labels')?.includes('CATA-LOGIN'))
        await pending.promise
      return undefined
    }
    await page.goto('feedback')
    const rows = page.locator('.topic-list > li[data-topic-id]')
    await expect(rows).toHaveCount(20, { timeout: 30_000 })
    await pauseClock(page)
    await page.evaluate(() => {
      const originalAnimate = Element.prototype.animate
      Element.prototype.animate = function (keyframes, options) {
        const animation = originalAnimate.call(this, keyframes, options)
        if (this.matches('.topic-list > li[data-topic-id]')
          && Array.isArray(keyframes)
          && keyframes.length === 2
          && keyframes.every(keyframe => 'opacity' in keyframe && !('transform' in keyframe))) {
          animation.pause()
        }
        return animation
      }
    })
    try {
      await clickTagFilter(page, '文档问题')
      await expect(page.locator('.topic-list > li.topic-list-leave-active')).toHaveCount(10)
      await clickTagFilter(page, '登录问题')
      await page.clock.runFor(199)
      await expect(page.locator('[data-forum-list-skeleton]')).toHaveCount(0)
      await page.clock.runFor(1)
      await expect(page.locator('[data-forum-list-skeleton]')).toHaveAttribute('data-skeleton-state', 'pending')
      await expect(page.locator('.topic-list')).toHaveCount(0)
      pending.release()
    }
    finally {
      pending.release()
      await page.clock.resume()
    }

    const list = page.locator('.topic-list')
    await expect(list).toHaveAttribute('data-total-items', '10')
    const filteredRows = list.locator(':scope > li[data-topic-id]')
    await expect(filteredRows).toHaveCount(10)
    await expect(list.locator('.topic-list-leave-active')).toHaveCount(0)
    await expect(list.locator('[data-topic-id="5002"]')).toHaveCount(0)
    expect(await list.evaluate(element => ({
      minHeight: (element as HTMLElement).style.minHeight,
      height: (element as HTMLElement).style.height,
    }))).toEqual({ minHeight: '', height: '' })
    expect(await filteredRows.evaluateAll(elements => elements.every((element) => {
      const { position, top, left, width } = (element as HTMLElement).style
      return !position && !top && !left && !width
    }))).toBe(true)
  })
})

test.describe('virtual list', () => {
  test.use({ scenario: { topics: virtualTopics, comments: [] } })

  test('a slow filter from 100 virtual rows to 20 rows clears virtual geometry before rendering', async ({ page, scenario }) => {
    const pending = deferred()
    scenario.handle = async (request) => {
      if (request.query.get('labels')?.includes('CATA-DOCS'))
        await pending.promise
      return undefined
    }
    await page.goto('feedback')
    const list = page.locator('.topic-list')
    await expect(list).toHaveAttribute('data-total-items', '20', { timeout: 30_000 })
    const loadMore = page.getByRole('button', { name: '加载更多', exact: true })
    for (const count of [40, 60, 80, 100]) {
      await loadMore.evaluate(element => (element as HTMLButtonElement).click())
      await expect(list).toHaveAttribute('data-total-items', String(count))
    }
    await expect(list).toHaveAttribute('data-windowed', 'true')
    await pauseClock(page)
    const skeleton = page.locator('[data-forum-list-skeleton]')
    try {
      await clickTagFilter(page, '文档问题')
      await page.clock.runFor(199)
      await expect(skeleton).toHaveCount(0)
      await expect(list).toHaveAttribute('data-windowed', 'true')
      expect(Number.parseFloat(await list.evaluate(element => (element as HTMLElement).style.height))).toBeGreaterThan(0)

      await page.clock.runFor(1)
      await expect(skeleton).toHaveAttribute('data-skeleton-state', 'pending')
      await expect(list).toHaveCount(0)
      pending.release()
    }
    finally {
      pending.release()
      await page.clock.resume()
    }

    await expect(skeleton).toHaveCount(0)
    const filteredList = page.locator('.topic-list')
    await expect(filteredList).toHaveAttribute('data-total-items', '20')
    await expect(filteredList).toHaveAttribute('data-windowed', 'false')
    expect(await filteredList.evaluate(element => ({
      height: (element as HTMLElement).style.height,
      minHeight: (element as HTMLElement).style.minHeight,
    }))).toEqual({ height: '', minHeight: '' })
    const geometry = await filteredList.locator(':scope > li[data-topic-id]').evaluateAll(elements =>
      elements.map((element) => {
        const { position, top } = (element as HTMLElement).style
        return { position, top, y: element.getBoundingClientRect().top }
      }))
    expect(geometry).toHaveLength(20)
    expect(geometry.every(row => !row.position && !row.top)).toBe(true)
    expect(geometry.slice(1).every((row, index) => row.y > geometry[index]!.y)).toBe(true)
  })
})
