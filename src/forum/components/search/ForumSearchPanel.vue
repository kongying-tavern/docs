<script setup lang="ts">
import type { SearchPageController } from './useSearchPageController.ts'
import type { ForumSearchFacet } from '@/src/forum/services/forumSearchQuery.ts'
import { Button } from '@theme/components/ui/button/index.ts'
import { SearchFieldTransition } from '@theme/components/ui/search-field/index.ts'
import { ContentSwap, MorphFrame } from '@theme/components/ui/swap-motion/index.ts'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useForumSearchToken } from '@/src/forum/hooks/view/useForumSearchToken.ts'
import { parseForumSearchQuery } from '@/src/forum/services/forumSearchQuery.ts'
import ForumTopicResults from '../list/ForumTopicResults.vue'
import ForumSearchFilterPicker from './ForumSearchFilterPicker.vue'
import ForumSearchInput from './ForumSearchInput.vue'
import ForumSearchSettingsDrawer from './ForumSearchSettingsDrawer.vue'
import ForumTopicSearchInfo from './ForumTopicSearchInfo.vue'

const props = defineProps<{
  searchModel: SearchPageController['searchModel']
  results: SearchPageController['results']
  actions: SearchPageController['actions']
}>()
const { queryDraft, list, recentSearches, hasCriteria, suggestionMode } = props.searchModel
const { topics, suggestionTopics, loadStateMessage } = props.results
const { toggleFacet, login } = props.actions
const { t } = useI18n({ useScope: 'global' })
const { formatSearchQuery } = useForumSearchToken()
const activeFacet = ref<ForumSearchFacet | null>(null)
const filterStage = useTemplateRef<HTMLElement>('filterStage')
watch(activeFacet, async (facet, previous) => {
  await nextTick()
  const panel = filterStage.value?.querySelector<HTMLElement>('.forum-filter-picker:not([inert])')
  const target = facet === 'author'
    ? panel?.querySelector<HTMLInputElement>('input')
    : facet
      ? panel?.querySelector<HTMLButtonElement>('button')
      : panel?.querySelector<HTMLButtonElement>(`[data-facet="${previous}"]`)
  target?.focus({ preventScroll: true })
})
const historyExpanded = ref(false)
const historyCleared = ref(false)
const visibleSearches = computed(() => historyExpanded.value ? recentSearches.value : recentSearches.value.slice(0, 6))
const sectionTitle = computed(() => {
  if (activeFacet.value === 'state')
    return t('forum.topic.searchFacets.stateTab')
  if (activeFacet.value === 'tags')
    return t('forum.topic.searchFacets.tagsTab')
  if (activeFacet.value === 'author')
    return t('forum.topic.searchFacets.authorTab')
  return t('forum.header.search.searchContent')
})
function hideLeavingFilter(element: Element): void {
  element.setAttribute('inert', '')
  element.setAttribute('aria-hidden', 'true')
}
function runSearch(value: string): void {
  activeFacet.value = null
  if (value.trim())
    historyCleared.value = false
  void props.actions.runSearch(value)
}
function applySettings(settings: Parameters<SearchPageController['actions']['applySettings']>[0]): void {
  activeFacet.value = null
  if (settings.query.trim())
    historyCleared.value = false
  void props.actions.applySettings(settings)
}
function clearRecentSearches(): void {
  props.actions.clearRecentSearches()
  historyCleared.value = true
  historyExpanded.value = false
}
</script>

<template>
  <div class="forum-search-page">
    <header class="forum-search-page-header">
      <ForumSearchInput
        v-model:query="queryDraft"
        class="flex-1 min-w-0"
        :suggestions="suggestionTopics.rows.value"
        :suggestion-mode="suggestionMode"
        :suggestion-loading="suggestionTopics.isLoading.value"
        :suggestion-error="Boolean(suggestionTopics.error.value)"
        autofocus
        page
        @submit="runSearch"
      />
      <ForumSearchSettingsDrawer
        :query="queryDraft"
        :filter="list?.filter ?? 'all'"
        :topic-type="list?.topicType ?? 'all'"
        :sort="list?.sort ?? 'created'"
        @search="applySettings"
      />
    </header>

    <template v-if="!hasCriteria && !suggestionMode">
      <section class="forum-search-section" :aria-label="sectionTitle">
        <h2 class="forum-search-section-title">
          <ContentSwap :swap-key="sectionTitle">
            {{ sectionTitle }}
          </ContentSwap>
        </h2>
        <MorphFrame :morph-key="activeFacet ?? 'root'">
          <div ref="filterStage" class="forum-search-filter-stage">
            <SearchFieldTransition @before-leave="hideLeavingFilter">
              <ForumSearchFilterPicker
                :key="activeFacet ?? 'root'"
                :query="parseForumSearchQuery(queryDraft)"
                :facet="activeFacet"
                :users="suggestionTopics.rows.value.map(topic => topic.user)"
                inline
                @back="activeFacet = null"
                @choose-facet="activeFacet = $event"
                @toggle="toggleFacet"
              />
            </SearchFieldTransition>
          </div>
        </MorphFrame>
      </section>

      <section v-if="!activeFacet && (recentSearches.length || historyCleared)" class="forum-search-section" :aria-label="t('forum.header.search.recentSearches')">
        <div class="forum-search-history-heading">
          <h2 class="forum-search-section-title">
            {{ t('forum.header.search.recentSearches') }}
          </h2>
          <div class="flex gap-1 items-center">
            <Button
              v-if="recentSearches.length"
              type="button"
              variant="ghost"
              size="icon-sm"
              :aria-label="t('forum.header.search.clearRecentSearches')"
              @click="clearRecentSearches"
            >
              <span class="i-lucide-trash-2 size-4" aria-hidden="true" />
            </Button>
            <Button
              v-if="recentSearches.length > 6"
              type="button"
              variant="ghost"
              size="sm"
              :aria-expanded="historyExpanded"
              @click="historyExpanded = !historyExpanded"
            >
              {{ historyExpanded ? t('forum.header.search.collapseRecentSearches') : t('forum.header.search.expandRecentSearches') }}
              <span class="i-lucide-chevron-down size-4" :class="{ 'rotate-180': historyExpanded }" aria-hidden="true" />
            </Button>
          </div>
        </div>
        <div v-if="recentSearches.length" class="forum-search-history-grid">
          <Button
            v-for="item in visibleSearches"
            :key="item"
            type="button"
            variant="ghost"
            class="forum-search-history-item"
            :title="formatSearchQuery(item)"
            @click="runSearch(item)"
          >
            <span class="i-lucide-history shrink-0 size-4" aria-hidden="true" />
            <span class="truncate">{{ formatSearchQuery(item) }}</span>
          </Button>
        </div>
        <p v-else class="forum-search-history-empty" role="status">
          {{ t('forum.header.search.noRecentSearches') }}
        </p>
      </section>
    </template>

    <template v-if="hasCriteria && !suggestionMode">
      <ForumTopicSearchInfo :loading="topics.isLoading.value" :total="topics.total.value" />
      <ForumTopicResults
        :data="topics.rows.value" :loading="topics.isLoading.value" :loading-more="topics.loadingMore.value"
        :page-load-duration="topics.pageLoadDuration.value"
        :list-key="topics.listKey.value"
        :list-placeholder="topics.isPlaceholderData.value"
        :error="topics.error.value" :can-load-more="topics.canLoadMore.value"
        :sort="list?.sort ?? 'created'" :query="list?.q ?? ''"
        :load-more="topics.loadMore" :refresh-data="topics.refetch" :text="loadStateMessage"
        @login="login"
      />
    </template>
  </div>
</template>

<style scoped>
.forum-search-page {
  --forum-search-content-width: min(688px, calc(100vw - 32px));

  width: min(720px, 100%);
  min-height: calc(100vh - var(--vp-nav-height) - 96px);
  margin: 0 auto;
  padding: 0 16px;
}

.forum-search-page-header {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 14px 0 12px;
  background: var(--vp-c-bg);
}

.forum-search-section {
  padding: 16px 0 20px;
}

.forum-search-filter-stage {
  position: relative;
  width: 100%;
}

.forum-search-filter-stage :deep(.search-panel-leave-active) {
  position: absolute;
  inset: 0 0 auto;
}

.forum-search-section-title {
  margin: 0 0 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--vp-c-divider);
  color: var(--vp-c-text-1);
  @apply text-ui-14;
  font-weight: 600;
}

.forum-search-history-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--vp-c-divider);
  padding-bottom: 8px;
}

.forum-search-history-heading .forum-search-section-title {
  margin: 0;
  border: 0;
  padding: 0;
}

.forum-search-history-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 12px;
}

.forum-search-history-item {
  justify-content: flex-start;
  min-width: 0;
  color: var(--vp-c-text-2);
  font-weight: 400;
}

.forum-search-history-empty {
  margin: 24px 0;
  color: var(--vp-c-text-2);
  @apply text-ui-14;
  text-align: center;
}

@media (max-width: 767px) {
  .forum-search-page-header {
    gap: 4px;
    padding: 12px 0 8px;
  }

  .forum-search-page-header :deep(.forum-filter-drawer-trigger) {
    width: 40px;
    height: 40px;
    color: var(--vp-c-text-2);
  }

  .forum-search-page-header :deep(.forum-filter-drawer-trigger > span) {
    width: 18px;
    height: 18px;
  }

  .forum-search-section {
    padding: 16px 0;
  }

  .forum-search-section-title {
    margin-bottom: 12px;
    padding-bottom: 10px;
    @apply text-ui-13;
  }

  .forum-search-section :deep(.forum-filter-picker-category) {
    min-height: 80px;
    gap: 8px;
    font-weight: 400;
  }

  .forum-search-section :deep(.forum-filter-picker-category-icon) {
    width: 20px;
    height: 20px;
  }

  .forum-search-history-grid {
    column-gap: 8px;
  }

  .forum-search-history-item {
    padding-inline: 8px;
  }
}
</style>
