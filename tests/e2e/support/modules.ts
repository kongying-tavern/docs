import type { Page } from '@playwright/test'
import { posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = new URL('../../../', import.meta.url)

export function sourceModuleUrl(path: string): string {
  const filePath = fileURLToPath(new URL(path, repoRoot)).replaceAll('\\', '/')
  return posix.join('/@fs', filePath)
}

/** Load source modules before starting controlled clocks and synchronous assertions. */
export async function warmModules(page: Page, ...specifiers: string[]): Promise<void> {
  await page.evaluate(paths => Promise.all(paths.map(path => import(/* @vite-ignore */ path))), specifiers)
}

export const TELEMETRY_TOAST_MODULE = sourceModuleUrl('src/services/telemetry/toast.ts')
export const TOPIC_TAGS_EDITOR_MODULE = sourceModuleUrl('src/forum/composables/state/useTopicTagsEditor.ts')
