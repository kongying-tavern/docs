import { issue } from '../../../fixtures/gitee.ts'
import { expect, test } from '../../support/test.ts'
import { installFastTagResponses } from './tag-filter-response.ts'

const topics = Array.from({ length: 120 }, (_, index) => issue({
  id: 931000 + index,
  number: String(4000 + index),
  comments: 0,
  labels: [{ name: 'TYP-FEAT' }, { name: index % 2 ? 'CATA-LOGIN' : 'CATA-DOCS' }],
}))

test.use({ scenario: { topics, comments: [] } })

test('filtering a loaded virtual list into a full list avoids mixed-position FLIP', async ({ page }) => {
  await page.goto('feedback')
  const list = page.locator('.topic-list')
  await expect(list).toHaveAttribute('data-total-items', '20', { timeout: 30_000 })
  const loadMore = page.getByRole('button', { name: '加载更多', exact: true })
  for (const count of [40, 60, 80, 100]) {
    await loadMore.evaluate(element => (element as HTMLButtonElement).click())
    await expect(list).toHaveAttribute('data-total-items', String(count))
  }
  await expect(list).toHaveAttribute('data-windowed', 'true')
  await installFastTagResponses(page, topics)

  await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('.topic-list')!
    const state = { modeAnimated: false, rowReads: 0, track: true }
    Object.assign(window, { __thresholdTransition: state })
    const originalRect = Element.prototype.getBoundingClientRect
    const originalAnimate = Element.prototype.animate
    Element.prototype.getBoundingClientRect = function () {
      if (state.track && this.matches('.topic-list > li[data-topic-id]'))
        state.rowReads++
      return originalRect.call(this)
    }
    Element.prototype.animate = function (keyframes, options) {
      if (state.track
        && this.matches('.topic-list > li[data-topic-id]')
        && Array.isArray(keyframes)
        && keyframes.some(keyframe => 'transform' in keyframe)) {
        state.modeAnimated = true
      }
      return originalAnimate.call(this, keyframes, options)
    }
    new MutationObserver(() => {
      if (root.dataset.totalItems === '20' && root.dataset.windowed === 'false')
        state.track = false
    }).observe(root, { attributes: true, attributeFilter: ['data-total-items', 'data-windowed'] })
    const filter = [...document.querySelectorAll<HTMLButtonElement>('.aside-tag-filter button')]
      .find(button => button.textContent?.includes('文档问题'))
    filter!.click()
  })

  await expect(list).toHaveAttribute('data-total-items', '20')
  await expect(list).toHaveAttribute('data-windowed', 'false')
  const transition = await page.evaluate(() => (window as unknown as {
    __thresholdTransition: { modeAnimated: boolean, rowReads: number }
  }).__thresholdTransition)
  expect(transition.modeAnimated).toBe(true)
  // Hover and layout helpers contribute incidental reads. Keep this bounded
  // well below the logical list size to catch a return to the virtual-list FLIP
  // path without making the assertion depend on one exact implementation count.
  expect(transition.rowReads).toBeLessThan(40)
  expect(await list.evaluate(element => ({
    height: (element as HTMLElement).style.height,
    minHeight: (element as HTMLElement).style.minHeight,
  }))).toEqual({ height: '', minHeight: '' })
  expect(await list.locator(':scope > li.topic-list-leave-active').count()).toBe(0)

  const geometry = await list.locator(':scope > li[data-topic-id]').evaluateAll(rows => rows.map(row => ({
    position: (row as HTMLElement).style.position,
    top: (row as HTMLElement).style.top,
    y: row.getBoundingClientRect().top,
  })))
  expect(geometry).toHaveLength(20)
  expect(geometry.every(row => !row.position && !row.top)).toBe(true)
  expect(geometry.slice(1).every((row, index) => row.y > geometry[index]!.y)).toBe(true)
})

test('filtering a loaded virtual list to empty preserves height while rows leave', async ({ page }) => {
  await page.goto('feedback')
  const list = page.locator('.topic-list')
  await expect(list).toHaveAttribute('data-total-items', '20', { timeout: 30_000 })
  const loadMore = page.getByRole('button', { name: '加载更多', exact: true })
  for (const count of [40, 60, 80, 100]) {
    await loadMore.evaluate(element => (element as HTMLButtonElement).click())
    await expect(list).toHaveAttribute('data-total-items', String(count))
  }
  await expect(list).toHaveAttribute('data-windowed', 'true')
  await installFastTagResponses(page, topics)
  const previousHeight = await list.evaluate(element => (element as HTMLElement).offsetHeight)
  await list.evaluate((element) => {
    const root = element as HTMLElement
    root.dataset.holdLeaves = 'true'
    root.dataset.pausedLeaves = '0'
    const originalAnimate = Element.prototype.animate
    Element.prototype.animate = function (keyframes, options) {
      const animation = originalAnimate.call(this, keyframes, options)
      if (root.dataset.holdLeaves === 'true'
        && this.parentElement === root
        && this.matches('li[data-topic-id]')
        && Array.isArray(keyframes)
        && keyframes.length === 2
        && keyframes.every(keyframe => 'opacity' in keyframe && !('transform' in keyframe))) {
        animation.pause()
        root.dataset.pausedLeaves = String(Number(root.dataset.pausedLeaves) + 1)
      }
      return animation
    }
  })

  await page.locator('.aside-tag-filter button').filter({ hasText: '错别字' }).click()
  await expect(list).toHaveAttribute('data-total-items', '0')
  await expect(list).toHaveAttribute('data-windowed', 'false')
  await expect(list.locator(':scope > li.topic-list-leave-active')).not.toHaveCount(0)
  await expect.poll(async () => list.evaluate(element => Number((element as HTMLElement).dataset.pausedLeaves))).toBeGreaterThan(0)
  const retained = await list.evaluate((element) => {
    const root = element as HTMLElement
    return {
      height: root.offsetHeight,
      minHeight: Number.parseFloat(root.style.minHeight),
    }
  })
  expect(retained.minHeight).toBeGreaterThan(0)
  expect(retained.minHeight).toBeGreaterThanOrEqual(previousHeight * 0.95)
  expect(retained.height).toBeGreaterThanOrEqual(previousHeight * 0.95)
  await expect(page.getByTestId('feedback-empty-state')).toHaveCount(0)

  await list.evaluate((element) => {
    const root = element as HTMLElement
    root.dataset.holdLeaves = 'false'
    for (const row of root.querySelectorAll<HTMLElement>(':scope > li[data-topic-id]')) {
      for (const animation of row.getAnimations())
        animation.play()
    }
  })
  await expect(list.locator('.topic-list-leave-active')).toHaveCount(0)
  await expect.poll(() => list.evaluate(element => (element as HTMLElement).style.minHeight)).toBe('')
  await expect(page.getByTestId('feedback-empty-state')).toHaveCount(1)
})
