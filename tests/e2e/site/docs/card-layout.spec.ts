import { png } from '../../../fixtures/images.ts'
import { expect, test } from '../../support/test.ts'

for (const width of [320, 390, 1440]) {
  test(`Markdown card icons and image logos align at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.route(url => !['127.0.0.1', 'localhost'].includes(url.hostname), async (route) => {
      if (route.request().resourceType() === 'image')
        await route.fulfill({ contentType: 'image/png', body: png })
      else
        await route.fallback()
    })
    await page.goto('md-enhance-guide')
    const cards = page.locator('.card-theme-medium')
    const iconCard = cards.filter({ has: page.locator('.card-icon') }).first()
    const imageCard = cards.filter({ has: page.locator('.card-logo') }).first()
    await expect(iconCard).toBeVisible()
    await expect(imageCard).toBeVisible()
    await expect(iconCard.locator('.card-footer')).toHaveCSS('padding', '8px 12px')
    await expect(imageCard.locator('.card-footer')).toHaveCSS('padding', '8px 12px')
    const measurements = await page.locator('.card-theme-medium').evaluateAll(elements => elements
      .filter(element => element.querySelector('.card-media'))
      .map((element) => {
        const card = element.getBoundingClientRect()
        const media = element.querySelector('.card-media')!.getBoundingClientRect()
        const content = element.querySelector('.card-content')!.getBoundingClientRect()
        const graphic = element.querySelector('.card-icon, .card-logo')!
        const graphicStyle = getComputedStyle(graphic)
        const arrow = element.querySelector('.card-external-icon')?.getBoundingClientRect()
        return {
          offset: content.left - card.left,
          mediaWidth: media.width,
          mediaHeight: media.height,
          graphicMargin: graphicStyle.margin,
          arrowContained: !arrow || (arrow.left >= content.right && arrow.right <= card.right),
          overflow: element.scrollWidth > element.clientWidth + 1,
        }
      }))
    expect(measurements.length).toBeGreaterThanOrEqual(2)
    for (const measurement of measurements) {
      expect(Math.abs(measurement.offset - measurements[0]!.offset)).toBeLessThan(1)
      expect(measurement.mediaWidth).toBe(measurements[0]!.mediaWidth)
      expect(measurement.mediaHeight).toBe(measurement.mediaWidth)
      expect(measurement.graphicMargin).toBe('0px')
      expect(measurement.arrowContained).toBe(true)
      expect(measurement.overflow).toBe(false)
    }
    const cover = page.locator('.card-theme-normal .card-cover-img').first()
    await expect(cover).toBeVisible()
    await expect(cover).toHaveCSS('margin', '0px')
    await expect(cover).toHaveCSS('object-fit', 'cover')
  })
}
