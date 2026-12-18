<script setup lang="ts">
import type ForumAPI from '@/src/forum/api/types.d.ts'
import type { ForumFilter, ForumSort, ForumTopicType } from '@/src/forum/services/forumRoute.ts'
import { Separator } from '@theme/components/ui/separator/index.ts'
import { computed } from 'vue'
import ForumAside from '../aside/ForumAside.vue'
import ForumTopicResults from '../list/ForumTopicResults.vue'
import ForumTopicToolbar from '../list/ForumTopicToolbar.vue'
import ForumLayout from './ForumLayout.vue'

interface Props {
  renderData: ForumAPI.Topic[]
  listKey?: string
  listPlaceholder?: boolean
  loading?: boolean
  loadingMore?: boolean
  pageLoadDuration?: number
  error?: Error | null
  canLoadMore?: boolean
  loadMore?: () => Promise<unknown> | unknown
  refreshData?: () => Promise<unknown> | unknown
  loadStateMessage?: string
  filter?: ForumFilter
  topicType?: ForumTopicType
  sort?: ForumSort
  query?: string
  onFilterChange?: (filter: ForumFilter) => Promise<unknown> | unknown
  onTypeChange?: (topicType: ForumTopicType) => Promise<unknown> | unknown
  onSortChange?: (sort: ForumSort) => Promise<unknown> | unknown
  onSearch?: (query: string) => Promise<unknown> | unknown
  showToolbar?: boolean
}

const { loading = false, loadingMore = false, canLoadMore = false, loadStateMessage = 'Loading...', filter = 'all', topicType = 'all', sort = 'created', showToolbar = true, renderData, listPlaceholder = false } = defineProps<Props>()

const emit = defineEmits<{ login: [] }>()

const isInitialLoading = computed(() => loading && renderData.length === 0)
</script>

<template>
  <ForumLayout>
    <template #header>
      <slot name="header" />
    </template>

    <template #content>
      <template v-if="showToolbar">
        <ForumTopicToolbar
          :filter="filter"
          :topic-type="topicType"
          :sort="sort"
          :query="query"
          :suggestions="renderData"
          @filter-change="onFilterChange?.($event)"
          @type-change="onTypeChange?.($event)"
          @sort-change="onSortChange?.($event)"
          @search="onSearch?.($event)"
        />
        <Separator div class="mt-2" />
      </template>

      <slot name="content-before" />

      <slot name="content-main">
        <ForumTopicResults
          :data="renderData" :loading="isInitialLoading" :loading-more="loadingMore"
          :page-load-duration="pageLoadDuration"
          :list-key="listKey" :list-pending="loading" :list-placeholder="listPlaceholder"
          :error="error" :query="query" :sort="sort" :can-load-more="canLoadMore"
          :load-more="loadMore" :refresh-data="refreshData" :text="loadStateMessage"
          @login="emit('login')"
        />
      </slot>

      <slot name="content-after" />
    </template>

    <template #aside>
      <slot name="aside">
        <ForumAside />
      </slot>
    </template>
  </ForumLayout>
</template>
