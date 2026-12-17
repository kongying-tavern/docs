import { png } from '../../../fixtures/images.ts'
import { expect, test } from '../../support/test.ts'

for (const width of [1440, 390]) {
  test(`Markdown demos render typed props and independent spoiler attributes at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    // Keep external images and analytics independent of the Markdown regression.
    await page.route(url => !['127.0.0.1', 'localhost'].includes(url.hostname), async (route) => {
      if (route.request().resourceType() === 'image')
        await route.fulfill({ contentType: 'image/png', body: png })
      else if (new URL(route.request().url()).hostname === 'scripts.clarity.ms')
        await route.fulfill({ contentType: 'application/javascript', body: '' })
      else
        await route.fallback()
    })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error' || message.text().startsWith('[Vue warn]'))
        errors.push(message.text())
    })
    await page.goto('md-enhance-guide')
    await expect(page).toHaveTitle('Markdown 增强语法指南 | 空荧酒馆')
    const demo = page.locator('.vp-md-demo').first()
    await demo.locator('summary').click()
    await expect(demo).toHaveAttribute('open', '')
    await page.locator('.vp-md-demo').evaluateAll(demos => demos.forEach(demo => (demo as HTMLDetailsElement).open = true))

    const spoiler = (text: string) => page.locator('.inline-spoiler').filter({ hasText: text }).first()
    await expect(spoiler('自定义宽度')).toHaveCSS('width', '200px')
    await expect(spoiler('更长的内容')).toHaveCSS('width', '300px')
    await expect(spoiler('宽度和对齐')).toHaveCSS('width', '250px')
    await expect(spoiler('宽度和对齐')).toHaveCSS('text-align', 'center')
    await expect(spoiler('右对齐')).toHaveCSS('text-align', 'right')

    const mdcDemo = page.locator('.vp-md-demo-display').filter({ hasText: '默认刮刮卡' })
    const mdcSpoiler = mdcDemo.locator(':has(> canvas)').filter({ hasText: '自定义宽度' })
    await expect(mdcSpoiler).toHaveCSS('width', '200px')
    await expect(page.locator('.card.mt-4').getByText('YAML 标题', { exact: true })).toBeVisible()

    const slotContent = page.locator('[data-slot="accordion-content"]')
    await page.getByRole('button', { name: '默认插槽', exact: true }).click()
    await expect(slotContent.getByText('的内容，会显示在第一个面板里。')).toBeVisible()
    const namedSlot = page.getByRole('button', { name: '命名插槽', exact: true })
    await expect(namedSlot).toHaveAttribute('aria-expanded', 'false')
    await namedSlot.click()
    await expect(namedSlot).toHaveAttribute('aria-expanded', 'true')
    await expect(slotContent.getByText('插槽的内容，会显示在第二个面板里。')).toBeVisible()
    await namedSlot.click()
    await expect(namedSlot).toHaveAttribute('aria-expanded', 'false')

    const canvas = spoiler('自定义宽度').locator('canvas')
    await canvas.scrollIntoViewIfNeeded()
    const box = (await canvas.boundingBox())!
    await page.mouse.move(box.x + 5, box.y + 5)
    await page.mouse.down()
    for (let y = 5; y < box.height; y += 15) {
      for (let x = 5; x < box.width; x += 15)
        await page.mouse.move(box.x + x, box.y + y)
    }
    await page.mouse.up()
    await expect(canvas).toBeHidden()
    await expect(page.locator('vite-error-overlay')).toHaveCount(0)
    expect(errors).toEqual([])
  })
}
