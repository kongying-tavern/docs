import type { Page } from '@playwright/test'

export function clickTagFilter(page: Page, label: string): Promise<void> {
  return page.evaluate((text) => {
    const button = [...document.querySelectorAll<HTMLButtonElement>('.aside-tag-filter button')]
      .find(item => item.textContent?.includes(text))
    if (!button)
      throw new Error(`Missing tag filter: ${text}`)
    button.click()
  }, label)
}

/** Answer tag-list requests inside the page so transition tests do not depend on browser-route timing. */
export async function installFastTagResponses(page: Page, topics: readonly GITEE.IssueInfo[]): Promise<void> {
  await page.evaluate((allTopics) => {
    const originalFetch = window.fetch
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href)
      const labels = (url.searchParams.get('labels') ?? url.searchParams.get('label') ?? '')
        .split(',')
        .filter(Boolean)
      if (!url.pathname.endsWith('/api/v5/repos/KYJGYSDT/Feedback/issues') || !labels.length)
        return originalFetch(input, init)

      const state = url.searchParams.get('state')
      const creator = url.searchParams.get('creator')
      const sort = url.searchParams.get('sort') ?? 'created'
      const selected = allTopics
        .filter(topic => (!state || state === 'all' || topic.state === state)
          && (!creator || topic.user?.login === creator)
          && labels.every(label => topic.labels?.some(item => item?.name === label)))
        .toSorted((left, right) => Date.parse(sort.startsWith('updated') ? right.updated_at : right.created_at)
          - Date.parse(sort.startsWith('updated') ? left.updated_at : left.created_at))
      const page = Number(url.searchParams.get('page') ?? 1)
      const size = Number(url.searchParams.get('per_page') ?? 20)
      const data = selected.slice((page - 1) * size, page * size)
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Total_count': String(selected.length),
          'Total_page': String(Math.ceil(selected.length / size)),
          'Access-Control-Expose-Headers': 'Total_count, Total_page',
        },
      })
    }
  }, topics)
}
