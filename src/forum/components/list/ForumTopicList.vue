<script setup lang="ts">
import type { TopicTranslationSnapshot } from '../topic/ForumTopicTranslator.vue'
import type ForumAPI from '@/src/forum/api/types.d.ts'
import { Divider } from '@theme/components/ui/divider/index.ts'
import { FluidHoverList } from '@theme/components/ui/fluid-hover/index.ts'
import { Separator } from '@theme/components/ui/separator/index.ts'
import { useMediaQuery } from '@vueuse/core'
import { computed, nextTick, onActivated, onBeforeUpdate, onDeactivated, onScopeDispose, onUpdated, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useForumListPrefetch } from '@/src/forum/hooks/view/useForumListPrefetch.ts'
import { provideForumTopicPresentation } from '@/src/forum/hooks/view/useForumTopicPresentation.ts'
import { useForumTopicWindow } from '@/src/forum/hooks/view/useForumTopicWindow.ts'
import { useIdlePreload } from '@/src/forum/hooks/view/useIdlePreload.ts'
import { FORUM_MOBILE_MEDIA_QUERY } from '@/src/forum/services/forumConfig.ts'
import { beginForumVisit, findLastVisitedDividerIndex } from '@/src/forum/services/forumLastVisit.ts'
import { useTopicPreviewPrefetch } from '../composables/useTopicPreviewPrefetch.ts'
import ForumTopicPreviewDialog from '../topic/ForumTopicPreviewDialog.vue'
import { preloadForumCommentArea } from '../utils/forumComponentPreload.ts'
import ForumTopic from './ForumTopic.vue'
import ForumTopicEntry from './ForumTopicEntry.vue'
import ForumTopicListEmpty from './ForumTopicListEmpty.vue'
import ForumTopicListSkeletons from './ForumTopicListSkeletons.vue'

const props = defineProps<{
  data: ForumAPI.Topic[]
  loadMore?: () => Promise<unknown> | unknown
  refreshData?: () => Promise<unknown> | unknown
  loading?: boolean
  pageLoadDuration?: number
  error?: Error | null
  query?: string
  canLoadMore?: boolean
  sort?: ForumAPI.SortMethod
  listKey?: string
  listPending?: boolean
  listPlaceholder?: boolean
}>()

const active = ref(true)
provideForumTopicPresentation(() => props.data)
const listHost = useTemplateRef<HTMLElement>('listHost')
const { rows, windowed, height, setRoot, measureRow } = useForumTopicWindow(() => props.data, active, () => props.listKey, () => props.listPending)
onActivated(() => active.value = true)
const hasRenderedTopics = ref(props.data.length > 0)
const leavingRows = ref(0)
let pendingLeaves = 0

interface RowRect {
  top: number
  left: number
}

interface DataChange {
  nextIds: Set<string>
  appended: boolean
}

interface PendingTransition {
  modeChanged: boolean
  suppressLeaves: boolean
  oldRects: Map<string, RowRect>
  appended: boolean
}

let dataChange: DataChange | undefined
let pendingTransition: PendingTransition | undefined
let leavePositions = new WeakMap<Element, { top: number, left: number, width: number }>()
const activeLeaves = new Set<Element>()
const leaveAnimations = new WeakMap<Element, Animation>()
const moveAnimations = new WeakMap<Element, Animation>()
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
// Keep the retained rows briefly so fast responses never flash a skeleton. Once
// a replacement query stays pending, make the wait visible in the list area.
const PENDING_SKELETON_DELAY_MS = 200
const pendingSkeletonVisible = ref(false)
const showSkeleton = computed(() =>
  pendingSkeletonVisible.value
  || (props.data.length === 0 && leavingRows.value === 0 && Boolean(props.loading)),
)
let pendingSkeletonTimer: ReturnType<typeof setTimeout> | undefined
const enterDelays = ref(new Map<string, number>())

function reducedMotion(): boolean {
  return document.documentElement.dataset.reducedMotion === 'true'
}

function playMotion(element: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions, animations: WeakMap<Element, Animation>): void {
  animations.get(element)?.cancel()
  const animation = element.animate(keyframes, { ...options, fill: options.fill ?? 'backwards' })
  animations.set(element, animation)
  void animation.finished.catch(() => {}).finally(() => {
    if (animations.get(element) === animation)
      animations.delete(element)
  })
}

function animateMoves(root: HTMLElement, transition: PendingTransition): void {
  const elements = [...root.querySelectorAll<HTMLElement>(':scope > li[data-topic-id]')]
  // Read every new position before starting any animation, so moves cannot
  // interleave layout reads with style writes.
  const nextRects = new Map<string, RowRect>()
  for (const element of elements) {
    const id = element.dataset.topicId!
    const rect = element.getBoundingClientRect()
    nextRects.set(id, { top: rect.top, left: rect.left })
  }
  const reduced = reducedMotion()
  for (const [index, element] of elements.entries()) {
    const id = element.dataset.topicId!
    const previous = transition.oldRects.get(id)
    const next = nextRects.get(id)!
    if (previous) {
      const dx = previous.left - next.left
      const dy = previous.top - next.top
      if (!reduced && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
        playMotion(element, [
          { transform: `translate3d(${dx}px, ${dy}px, 0)` },
          { transform: 'translate3d(0, 0, 0)' },
        ], { duration: 420, easing: EASE }, moveAnimations)
      }
      continue
    }
    if (transition.appended)
      continue
    playMotion(element, reduced
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ opacity: 0, transform: 'translate3d(24px, 0, 0)' }, { opacity: 1, transform: 'translate3d(0, 0, 0)' }], {
      duration: reduced ? 120 : 280,
      delay: Math.min(index, 5) * 24,
      easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
    }, moveAnimations)
  }
}

function animateModeChange(root: HTMLElement): void {
  if (reducedMotion())
    return
  for (const [index, element] of [...root.querySelectorAll<HTMLElement>(':scope > li[data-topic-id]')].entries()) {
    playMotion(element, [
      { opacity: 0.65, transform: 'translate3d(0, 8px, 0)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ], {
      duration: 220,
      delay: Math.min(index, 5) * 12,
      easing: EASE,
    }, moveAnimations)
  }
}

function finishReturnedLeaves(nextIds: Set<string>): void {
  for (const element of [...activeLeaves]) {
    const id = (element as HTMLElement).dataset.topicId
    if (id && nextIds.has(id))
      finishLeave(element)
  }
}

function prepareTransition(): void {
  const root = listHost.value?.querySelector<HTMLElement>('.topic-list')
  if (!root) {
    dataChange = undefined
    return
  }
  const change = dataChange
  dataChange = undefined
  const modeChanged = root.dataset.windowed !== undefined
    && (root.dataset.windowed === 'true') !== windowed.value
  if (!change && !modeChanged)
    return

  if (change)
    finishReturnedLeaves(change.nextIds)
  // Unlike a virtual-to-full swap, an empty result has no entering rows to
  // animate and must keep its height while the remaining rows fade in place.
  const emptyListExit = root.dataset.windowed === 'true' && props.data.length === 0
  const emptyModeExit = modeChanged && emptyListExit
  if (modeChanged && !emptyModeExit) {
    root.style.removeProperty('min-height')
    leavePositions = new WeakMap()
    pendingTransition = {
      modeChanged: true,
      suppressLeaves: true,
      oldRects: new Map(),
      appended: false,
    }
    return
  }

  const rootRect = root.getBoundingClientRect()
  const oldRects = new Map<string, RowRect>()
  const positions = new WeakMap<Element, { top: number, left: number, width: number }>()
  let removed = 0
  for (const row of root.querySelectorAll<HTMLElement>(':scope > li[data-topic-id]')) {
    const id = row.dataset.topicId!
    const rect = row.getBoundingClientRect()
    oldRects.set(id, { top: rect.top, left: rect.left })
    if (emptyModeExit || (change && !change.nextIds.has(id))) {
      positions.set(row, {
        top: rect.top - rootRect.top,
        left: rect.left - rootRect.left,
        width: rect.width,
      })
      removed++
    }
  }
  leavePositions = positions
  if (removed && (emptyListExit || !windowed.value))
    root.style.minHeight = `${rootRect.height}px`
  pendingTransition = {
    modeChanged: false,
    suppressLeaves: false,
    oldRects,
    appended: change?.appended ?? false,
  }
}

onBeforeUpdate(prepareTransition)
onUpdated(() => {
  const root = listHost.value?.querySelector<HTMLElement>('.topic-list')
  const transition = pendingTransition
  pendingTransition = undefined
  if (!root || !transition)
    return
  if (transition.modeChanged)
    animateModeChange(root)
  else
    animateMoves(root, transition)
})

function beforeLeave(element: Element): void {
  // The scroll placeholder leaves during mode switches but owns no topic-row
  // height or position lifecycle.
  if (!(element as HTMLElement).dataset.topicId)
    return
  if (activeLeaves.has(element))
    return
  activeLeaves.add(element)
  const position = leavePositions.get(element)
  if (position && !pendingTransition?.suppressLeaves) {
    Object.assign((element as HTMLElement).style, {
      top: `${position.top}px`,
      left: `${position.left}px`,
      width: `${position.width}px`,
    })
  }
  pendingLeaves++
  // Only the empty/loading state needs this count; updating it for a nonempty
  // result rerenders TransitionGroup mid-patch and overwrites its old positions.
  if (props.data.length === 0)
    leavingRows.value = pendingLeaves
}

function leaveRow(element: Element, done: () => void): void {
  if (pendingTransition?.suppressLeaves || !leavePositions.has(element)) {
    done()
    return
  }
  const htmlElement = element as HTMLElement
  htmlElement.classList.add('topic-list-leave-active')
  const animation = htmlElement.animate([
    { opacity: 1 },
    { opacity: 0 },
  ], {
    duration: reducedMotion() ? 120 : 150,
    easing: 'cubic-bezier(0.33, 1, 0.68, 1)',
  })
  leaveAnimations.set(element, animation)
  void animation.finished.then(() => done(), () => {})
}

function finishLeave(element: Element): void {
  leaveAnimations.get(element)?.cancel()
  leaveAnimations.delete(element)
  leavePositions.delete(element)
  if (!activeLeaves.delete(element))
    return
  const htmlElement = element as HTMLElement
  htmlElement.classList.remove('topic-list-leave-active')
  for (const property of ['position', 'top', 'left', 'width', 'z-index'])
    htmlElement.style.removeProperty(property)
  pendingLeaves = Math.max(0, pendingLeaves - 1)
  if (leavingRows.value > 0)
    leavingRows.value = pendingLeaves
  if (pendingLeaves === 0)
    listHost.value?.querySelector<HTMLElement>('.topic-list')?.style.removeProperty('min-height')
}

function clearPendingSkeletonTimer(): void {
  if (pendingSkeletonTimer === undefined)
    return
  clearTimeout(pendingSkeletonTimer)
  pendingSkeletonTimer = undefined
}

function resetTransitionState(): void {
  for (const element of activeLeaves) {
    leaveAnimations.get(element)?.cancel()
    leaveAnimations.delete(element)
    leavePositions.delete(element)
    const htmlElement = element as HTMLElement
    htmlElement.classList.remove('topic-list-leave-active')
    for (const property of ['position', 'top', 'left', 'width', 'z-index'])
      htmlElement.style.removeProperty(property)
  }
  activeLeaves.clear()
  pendingLeaves = 0
  leavingRows.value = 0
  pendingTransition = undefined
  dataChange = undefined
  enterDelays.value.clear()
  const root = listHost.value?.querySelector<HTMLElement>('.topic-list')
  if (!root)
    return
  root.style.removeProperty('min-height')
  for (const row of root.querySelectorAll<HTMLElement>(':scope > li[data-topic-id]'))
    moveAnimations.get(row)?.cancel()
}

watch(
  [() => Boolean(props.listPlaceholder), () => props.data.length, active],
  ([placeholderPending, dataCount, isActive]) => {
    if (!placeholderPending) {
      clearPendingSkeletonTimer()
      pendingSkeletonVisible.value = false
      return
    }
    if (import.meta.env.SSR || !isActive || dataCount === 0) {
      clearPendingSkeletonTimer()
      pendingSkeletonVisible.value = false
      return
    }
    if (pendingSkeletonVisible.value || pendingSkeletonTimer !== undefined)
      return
    pendingSkeletonTimer = setTimeout(() => {
      pendingSkeletonTimer = undefined
      if (!props.listPlaceholder || !active.value || props.data.length === 0)
        return
      resetTransitionState()
      pendingSkeletonVisible.value = true
    }, PENDING_SKELETON_DELAY_MS)
  },
  { immediate: true },
)
onScopeDispose(clearPendingSkeletonTimer)

watch(() => props.data.length, (length) => {
  if (length > 0)
    hasRenderedTopics.value = true
})

const translations = new Map<string, TopicTranslationSnapshot>()
function saveTranslation(id: string, snapshot: TopicTranslationSnapshot | undefined): void {
  if (snapshot)
    translations.set(id, snapshot)
  else
    translations.delete(id)
}
watch(() => props.data.map(topic => topic.id), (ids, previousIds) => {
  const current = new Set(ids)
  for (const id of translations.keys()) {
    if (!current.has(id))
      translations.delete(id)
  }
  const delays = new Map<string, number>()
  const previous = previousIds ?? []
  const appended = previous.length > 0 && ids.length > previous.length && previous.every((id, index) => ids[index] === id)
  if (previousIds !== undefined)
    dataChange = { nextIds: current, appended }
  if (appended) {
    for (const [index, id] of ids.slice(previous.length).entries())
      delays.set(id, Math.min(index, 5) * 80)
  }
  enterDelays.value = delays
  // Only rows mounted by this append commit can animate; later window remounts cannot.
  void nextTick(() => enterDelays.value.clear())
}, { immediate: true })

const preparePreview = useTopicPreviewPrefetch()

const mobile = useMediaQuery(FORUM_MOBILE_MEDIA_QUERY)
useIdlePreload(preloadForumCommentArea, () => props.data.length > 0 && !mobile.value)
useIdlePreload(() => import('../topic/ForumTopicPage.vue'), () => props.data.length > 0 && mobile.value)

const { t } = useI18n({ useScope: 'global' })
const previousVisitAt = beginForumVisit()
const lastVisitedDividerIndex = computed(() =>
  findLastVisitedDividerIndex(props.data, previousVisitAt, props.sort ?? 'created'),
)

useForumListPrefetch({
  get itemCount() { return props.data.length },
  get loadMore() { return props.loadMore },
  get loading() { return props.loading },
  get error() { return props.error },
  get canLoadMore() { return props.canLoadMore },
  get pageLoadDuration() { return props.pageLoadDuration },
}, listHost, active)

const previewTopic = ref<ForumAPI.Topic | null>(null)
const previewOpen = ref(false)
const previewFocusComment = ref(false)
onDeactivated(() => {
  active.value = false
  previewOpen.value = false
})

function openPreview(topic: ForumAPI.Topic, focusComment: boolean) {
  preparePreview(topic)
  previewTopic.value = topic
  previewFocusComment.value = focusComment
  previewOpen.value = true
}
</script>

<template>
  <div ref="listHost">
    <FluidHoverList
      v-if="hasRenderedTopics && !pendingSkeletonVisible"
      :indicator-class="windowed ? 'rounded-xl bg-[var(--vp-c-default-soft)] z-1' : 'rounded-xl bg-[var(--vp-c-default-soft)]'"
    >
      <!-- Only measure moves when rows or their layout change, not for loading/animation bookkeeping. -->
      <TransitionGroup
        :ref="setRoot"
        v-memo="[rows, windowed, height, lastVisitedDividerIndex]"
        tag="ul"
        name="topic-list"
        :css="false"
        class="topic-list"
        :style="height === undefined ? undefined : { height: `${height}px` }"
        :data-total-items="data.length"
        :data-windowed="windowed"
        @before-leave="beforeLeave"
        @leave="leaveRow"
        @after-leave="finishLeave"
        @leave-cancelled="finishLeave"
      >
        <li v-if="windowed" key="scroll-placeholder" class="topic-scroll-placeholder" aria-hidden="true">
          <ForumTopicListSkeletons viewport-only />
        </li>
        <li
          v-for="{ item, index, start } in rows"
          :ref="measureRow"
          :key="item.id"
          :data-topic-id="item.id"
          :data-index="index"
          :aria-posinset="index + 1"
          :aria-setsize="data.length"
          :style="start === undefined ? undefined : { position: 'absolute', top: `${start}px`, left: 0, width: '100%' }"
        >
          <Divider
            v-if="index === lastVisitedDividerIndex"
            variant="center"
            class="last-visited-divider py-3"
          >
            {{ t('forum.lastVisited') }}
          </Divider>
          <ForumTopicEntry :delay="enterDelays.get(item.id)" @entered="enterDelays.delete(item.id)">
            <ForumTopic
              :topic="item"
              :translation-snapshot="translations.get(item.id)"
              @prepare-preview="preparePreview(item)"
              @preview="openPreview"
              @translation-snapshot="saveTranslation(item.id, $event)"
            />
          </ForumTopicEntry>
          <Separator
            v-if="index < data.length - 1 && index + 1 !== lastVisitedDividerIndex"
            class="h-1px"
          />
        </li>
      </TransitionGroup>
    </FluidHoverList>

    <div
      v-if="showSkeleton"
      data-forum-list-skeleton
      :data-skeleton-state="pendingSkeletonVisible ? 'pending' : 'initial'"
      role="status"
      aria-busy="true"
      :aria-label="t('ui.button.loading')"
    >
      <ForumTopicListSkeletons />
    </div>

    <ForumTopicListEmpty
      v-else-if="data.length === 0 && leavingRows === 0"
      class="my-8"
      :error="props.error"
      :query="props.query"
      :refresh-data="props.refreshData"
    />

    <ForumTopicPreviewDialog
      v-if="previewTopic"
      v-model:open="previewOpen"
      :topic="previewTopic"
      :focus-comment="previewFocusComment"
    />
  </div>
</template>

<style scoped>
.last-visited-divider {
  color: var(--vp-c-text-3);
}

.topic-list {
  position: relative;
}

/* A single viewport-sized paint layer remains available while the compositor
   scrolls ahead of the main thread. Rich rows cover it once their window lands. */
.topic-scroll-placeholder {
  position: sticky;
  top: calc(var(--vp-nav-height) + 8px);
  height: calc(100dvh - var(--vp-nav-height) - 8px);
  overflow-anchor: none;
  overflow: clip;
  pointer-events: none;
  will-change: transform;
}

.topic-scroll-placeholder :deep([data-slot='skeleton']) {
  animation: none;
}

.topic-list[data-windowed='true'] > li {
  background: var(--vp-c-bg);
}

.topic-list[data-windowed='true'] :deep(.topic-entry-boundary) {
  position: relative;
  z-index: 2;
}

.topic-list-leave-active {
  position: absolute;
  width: 100%;
  z-index: 1;
  pointer-events: none;
}
</style>
