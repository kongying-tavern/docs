<script setup lang="ts">
import type { EmojiItem } from '@theme/components/ui/emoji/index.ts'
import type { JSONContent, Editor as TiptapEditor } from '@tiptap/core'
import type { HTMLAttributes } from 'vue'
import type ForumAPI from '@/src/forum/api/types.d.ts'
import type { ImageAttachment } from '@/src/forum/services/form/imageAttachment.ts'
import { useQueryCache } from '@pinia/colada'
import { EmojiPicker } from '@theme/components/ui/emoji/index.ts'
import { InputPlaceholders } from '@theme/components/ui/input-placeholders/index.ts'
import { cn } from '@theme/lib/tailwind.ts'
import CharacterCount from '@tiptap/extension-character-count'
import { Editor, EditorContent } from '@tiptap/vue-3'
import { createReusableTemplate, onClickOutside } from '@vueuse/core'
import { isEqual } from 'lodash-es'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useForumEditorShortcuts } from '@/src/forum/hooks/view/useForumEditorShortcuts.ts'
import { useForumImageDropZone } from '@/src/forum/hooks/view/useForumImageDropZone.ts'
import { useForumMentionCandidates } from '@/src/forum/hooks/view/useForumMentionCandidates.ts'
import { useMobileEditorMention } from '@/src/forum/hooks/view/useMobileEditorMention.ts'
import { IMAGE_UPLOAD_POLICY } from '@/src/forum/services/forumConfig.ts'
import { collectForumTopics, forumKeys } from '@/src/forum/services/forumQueryContracts.ts'
import { createForumContentExtensions } from '@/src/forum/services/forumTiptapExtensions.ts'
import { createForumSuggestionRenderer } from '@/src/forum/tiptap/forumSuggestionRenderer.ts'
import { useEmojiPreload } from '@/src/hooks/useGlobalEmojiPreloader.ts'
import { useSitePreferences } from '@/src/hooks/useSitePreferences.ts'
import ForumEditorTools from './ForumEditorTools.vue'
import ForumImageUpload from './ForumImageUpload.vue'
import ForumMentionRecommendations from './ForumMentionRecommendations.vue'

type SupportFeature = 'Upload' | 'Emoji' | 'Mention' | 'Submit'

interface Props {
  attachments?: ImageAttachment[]
  placeholders?: string[] | string
  replyTarget?: string
  collapse?: boolean
  maxTextLength?: number
  disabled?: boolean
  features?: SupportFeature[]
  class?: HTMLAttributes['class']
  containerClass?: HTMLAttributes['class']
  toolbarPosition?: 'inner' | 'bottom'
  loading?: boolean
  showCharacterCounter?: boolean
  autoHideFooter?: boolean
  autofocus?: boolean
  entryAnimation?: boolean
  /** 无可见标签场景（评论框）下的可访问名称 */
  ariaLabel?: string
  mobile?: boolean
  borderless?: boolean
  active?: boolean
  mentionUsers?: ForumAPI.User[]
}

defineOptions({
  inheritAttrs: false,
})

const { attachments = [], replyTarget = '', collapse = true, features = ['Upload', 'Emoji', 'Mention', 'Submit'], maxTextLength = 500, disabled = false, toolbarPosition = 'bottom', loading = false, showCharacterCounter = false, autoHideFooter = true, entryAnimation = true, active = true, mentionUsers = [], mobile, class: className, ariaLabel, autofocus } = defineProps<Props>()

const emit = defineEmits<{
  'focus': [event: FocusEvent]
  'blur': [event: FocusEvent]
  'input': [value: string]
  'emoji:select': [emoji: EmojiItem]
  'mention:select': [user: ForumAPI.User]
  'files-selected': [files: File[]]
  'remove-attachment': [id: string]
  'retry-attachment': [id: string]
  'submit': []
}>()

const modelValue = defineModel<JSONContent | null>({ default: null })

const { t } = useI18n({ useScope: 'global' })
const container = useTemplateRef('textarea-container')
const imageUpload = useTemplateRef<InstanceType<typeof ForumImageUpload>>('imageUpload')
const [ImageAttachments, AttachmentContent] = createReusableTemplate()
const hideFooter = ref(collapse)
const editor = shallowRef<TiptapEditor | null>(null)
const isEditorFocused = ref(false)
const mentionDrawerOpen = ref(false)
const showMentionPicker = ref(false)
const showEmojiPicker = ref(false)
const tools = useTemplateRef<InstanceType<typeof ForumEditorTools>>('tools')
const mentionCandidates = useForumMentionCandidates(() => mentionUsers)
const mobileMention = useMobileEditorMention(editor, () => mentionCandidates.users.value, (user) => {
  mentionCandidates.remember(user)
  emit('mention:select', user)
}, () => !!mobile)
let savedSelection: { from: number, to: number } | undefined
const text = ref('')
const uploadBusy = computed(() => attachments.some(item => item.status === 'queued' || item.status === 'processing' || item.status === 'uploading'))
const uploadFailed = computed(() => attachments.some(item => item.status === 'failed'))
const submitBlocked = computed(() => loading || uploadBusy.value || uploadFailed.value || !text.value.trim())
const uploadStatus = computed(() => uploadFailed.value
  ? t('forum.publish.feedbackForm.uploadFailed')
  : uploadBusy.value
    ? t('forum.publish.feedbackForm.uploadingImages', { settled: String(attachments.filter(item => item.status === 'uploaded').length), total: String(attachments.length) })
    : '')
const queryCache = useQueryCache()
const emojiPreload = useEmojiPreload()

// ProseMirror 深代理是性能陷阱，编辑器勿改回深响应式 ref；统计值在文档变更时显式同步
const charCount = ref(0)
const percentage = computed(() => Math.round((100 / maxTextLength) * charCount.value))
const { reducedMotion } = useSitePreferences()

function syncEditorStats(ed: TiptapEditor): void {
  charCount.value = ed.storage.characterCount.characters()
  text.value = ed.getText({ blockSeparator: '\n' }) || ''
}

let autofocusTimer: ReturnType<typeof setTimeout> | undefined
const shortcutExtension = useForumEditorShortcuts({
  enabled: () => !disabled && !loading,
  send: () => {
    if (!features.includes('Submit') || charCount.value === 0)
      return false
    handleSubmit()
    return true
  },
})

function emptyDoc(): JSONContent {
  return { type: 'doc', content: [{ type: 'paragraph' }] }
}

onMounted(() => {
  editor.value = new Editor({
    extensions: [
      ...createForumContentExtensions({
        getTopics: () => collectForumTopics(queryCache.getEntries({ key: forumKeys.topics() }).map(entry => entry.state.value.data)),
        suggestionRender: createForumSuggestionRenderer(),
        mentionSuggestionRender: mobile ? mobileMention.render : undefined,
        getMentionUsers: () => mentionCandidates.users.value,
      }),
      shortcutExtension,
      CharacterCount.configure({ limit: maxTextLength }),
    ],
    content: modelValue.value ?? emptyDoc(),
    editable: !disabled,
    autofocus: false,
    enableInputRules: ['topicReference'],
    enablePasteRules: ['topicReference'],
    coreExtensionOptions: {
      clipboardTextSerializer: {
        blockSeparator: '\n',
      },
    },
    onUpdate: ({ editor: currentEditor }) => {
      syncEditorStats(currentEditor)
      modelValue.value = currentEditor.getJSON()
      emit('input', currentEditor.getText({ blockSeparator: '\n' }))
    },
    onFocus: () => {
      isEditorFocused.value = true
      hideFooter.value = false
      emit('focus', new FocusEvent('focus'))
    },
    onBlur: () => {
      isEditorFocused.value = false
      if (mobile && !mentionDrawerOpen.value)
        mobileMention.close()
      emit('blur', new FocusEvent('blur'))
    },
    editorProps: {
      attributes: {
        'class': cn('outline-none', className),
        // contenteditable div 不是 labelable 元素，<label for> 关联不上，需要显式补语义
        'role': 'textbox',
        'aria-multiline': 'true',
        ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
      },
    },
  })

  syncEditorStats(editor.value)

  // 按需聚焦输入框（不触发浏览器滚动到该元素；延迟避开 Dialog 打开动画的焦点接管）
  if (autofocus) {
    nextTick(() => {
      autofocusTimer = setTimeout(() => {
        editor.value?.view.dom.focus({ preventScroll: true })
      }, 160)
    })
  }
})

onClickOutside(container, () => {
  if (autoHideFooter && charCount.value === 0 && !showMentionPicker.value && !showEmojiPicker.value)
    hideFooter.value = true
})

function handleEmojiSelect(emoji: EmojiItem): void {
  if (disabled || loading)
    return
  hideFooter.value = false
  restoreSelection()
  editor.value?.chain().insertContent({
    type: 'emoji',
    attrs: {
      emoji: emoji.emoji,
      width: emoji.width,
      height: emoji.height,
    },
  }).run()
  savedSelection = undefined
  emit('emoji:select', emoji)
}

function handleMentionSelect(user: ForumAPI.User): void {
  if (disabled || loading)
    return
  hideFooter.value = false
  restoreSelection()
  editor.value?.chain().insertContent([{
    type: 'mention',
    attrs: {
      id: user.id,
      label: user.login,
    },
  }, { type: 'text', text: ' ' }]).run()
  mentionCandidates.remember(user)
  savedSelection = undefined
  emit('mention:select', user)
}

function emitFiles(files: File[]): void {
  if (files.length)
    emit('files-selected', files)
}

function handlePaste(event: ClipboardEvent): void {
  // The existing attachment component handles paste inside its own drop zone.
  if (event.target instanceof Element && event.target.closest('.forum-image-upload'))
    return
  if (!disabled && !loading && features.includes('Upload') && event.clipboardData)
    emitFiles([...event.clipboardData.files])
}

const { isOverDropZone } = useForumImageDropZone(container, {
  disabled: computed(() => disabled || loading || !features.includes('Upload')),
  onFiles: emitFiles,
})

function handleSubmit(): void {
  if (!disabled && !submitBlocked.value)
    emit('submit')
}

watch(modelValue, (value) => {
  if (!editor.value)
    return
  const nextValue = value ?? emptyDoc()
  if (!isEqual(editor.value.getJSON(), nextValue)) {
    editor.value.commands.setContent(nextValue)
    syncEditorStats(editor.value)
  }
}, { deep: true })

watch(() => disabled, (disabled) => {
  editor.value?.setEditable(!disabled)
})

watch(() => [disabled, loading], () => {
  if (disabled || loading) {
    showEmojiPicker.value = false
    showMentionPicker.value = false
  }
})

function restoreEditorFocus(event: Event): void {
  event.preventDefault()
  if (!disabled && !loading)
    editor.value?.view.dom.focus({ preventScroll: true })
}

function focus(): void {
  if (!disabled && active)
    editor.value?.view.dom.focus({ preventScroll: true })
}
function restoreSelection(): void {
  if (savedSelection && editor.value) {
    const max = editor.value.state.doc.content.size
    editor.value.commands.setTextSelection({ from: Math.min(savedSelection.from, max), to: Math.min(savedSelection.to, max) })
  }
}
function openTool(tool: 'emoji' | 'mention'): void {
  if (mobile && tool === 'mention') {
    mobileMention.begin()
    return
  }
  if (mobile)
    mobileMention.close()
  if (editor.value)
    savedSelection = { from: editor.value.state.selection.from, to: editor.value.state.selection.to }
  if (mobile) {
    editor.value?.commands.blur()
  }
}
function closeTool(restoreFocus = true): void {
  if (restoreFocus)
    restoreSelection()
  savedSelection = undefined
  if (restoreFocus)
    focus()
}
watch(() => active, (active) => {
  if (!active) {
    tools.value?.close()
    mobileMention.close()
    editor.value?.commands.blur()
  }
})
function activateTool(tool: 'emoji' | 'mention' | 'upload'): void {
  if (disabled || loading || !mobile)
    return
  hideFooter.value = false
  if (tool === 'upload')
    imageUpload.value?.open()
  else
    tools.value?.open(tool)
}
defineExpose({ focus, activateTool })

onBeforeUnmount(() => {
  clearTimeout(autofocusTimer)
  editor.value?.destroy()
})
</script>

<template>
  <ImageAttachments>
    <ForumImageUpload
      v-if="active && features.includes('Upload')"
      ref="imageUpload"
      :attachments="attachments"
      :disabled="disabled || loading"
      :hide-default-trigger="true"
      :card-preview="mobile"
      :hide-hint="mobile"
      :preview-max-height="mobile ? 128 : undefined"
      size="lg"
      :class="{ 'hidden': attachments.length === 0, 'mobile-image-attachments': mobile }"
      @files-selected="emitFiles"
      @remove="$emit('remove-attachment', $event)"
      @retry="$emit('retry-attachment', $event)"
    />
  </ImageAttachments>
  <div
    ref="textarea-container"
    class="forum-rich-textarea flex relative"
    :class="cn('w-full flex', containerClass, { 'comment-editor-mobile': mobile, 'comment-editor-borderless': borderless, 'content-enter': entryAnimation && !reducedMotion })"
    @paste="handlePaste"
  >
    <div class="comment-area w-full">
      <Transition name="mobile-mention">
        <div v-if="mobile && mobileMention.active.value" class="mobile-mention-region">
          <div class="mobile-mention-content">
            <ForumMentionRecommendations
              :items="mobileMention.items.value"
              :selected-index="mobileMention.selectedIndex.value" :selected-user-ids="mobileMention.selectedUserIds.value"
              :query="mobileMention.query.value"
              :groups="mentionCandidates.groups.value"
              :disabled="disabled || loading"
              @select="mobileMention.select"
              @drawer-open="mentionDrawerOpen = $event; !$event && nextTick(focus)"
            />
          </div>
        </div>
      </Transition>
      <div class="body rich-editor-scroll relative">
        <div
          class="px-2 pt-2 border border-input rounded-md border-solid bg-background h-fit min-h-48px w-full transition-colors focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20"
          :class="{ 'pb-2': attachments.length > 0 }"
          @click="hideFooter = false"
          @focus="emojiPreload.smartPreload"
        >
          <div v-if="toolbarPosition === 'inner'" class="right-12px absolute">
            <EmojiPicker v-if="features.includes('Emoji')" v-model:open="showEmojiPicker" :disabled="disabled || loading" @close-auto-focus="restoreEditorFocus" @select="handleEmojiSelect" />
          </div>

          <InputPlaceholders
            v-if="active && !isEditorFocused && attachments.length === 0"
            :text="text"
            :align="mobile ? 'start' : 'center'"
            class="pl-2"
            :placeholders="replyTarget
              ? [`${t('forum.comment.reply')} @${replyTarget}:`]
              : placeholders"
          />
          <EditorContent
            v-if="editor"
            data-clarity-mask="true"
            class="editor bg-transparent h-auto max-w-none min-h-32px w-full cursor-text prose prose-sm prose-p:my-0 dark:prose-invert"
            :editor="(editor as InstanceType<typeof Editor>)"
          />
          <span v-if="mobile && mobileMention.showHint.value" class="mobile-mention-hint text-muted-foreground" :style="mobileMention.hintStyle.value">
            {{ t('forum.comment.mentionPlaceholder') }}
          </span>

          <AttachmentContent v-if="!mobile" />

          <div
            v-if="showCharacterCounter || (mobile && charCount >= maxTextLength * 0.9)"
            class="character-count font-size-sm flex scale-80 items-center bottom-0 right-0 absolute"
            :class="{ 'character-count--warning': charCount === maxTextLength }"
          >
            <svg height="20" width="20" viewBox="0 0 20 20" class="mr-6px">
              <circle r="10" cx="10" cy="10" fill="var(--vp-c-bg-soft)" />
              <circle
                r="5"
                cx="10"
                cy="10"
                fill="transparent"
                stroke="currentColor"
                stroke-width="10"
                :stroke-dasharray="`calc(${percentage} * 31.4 / 100) 31.4`"
                transform="rotate(-90) translate(-20)"
              />
              <circle r="6" cx="10" cy="10" fill="var(--vp-c-bg-soft)" />
            </svg>

            {{ charCount }} / {{ maxTextLength }}
          </div>

          <div v-if="isOverDropZone" class="comment-drop-overlay" aria-hidden="true">
            <span class="i-lucide-images size-5" />
            <span>{{ t('forum.publish.feedbackForm.addImages') }}</span>
          </div>
        </div>
      </div>
      <AttachmentContent v-if="mobile" />
      <ForumEditorTools
        v-if="features.length !== 0 && toolbarPosition === 'bottom'"
        v-show="!collapse || !hideFooter"
        ref="tools"
        class="footer mt-2.5"
        :features="features"
        :mobile="mobile"
        :mention-active="mobileMention.active.value"
        :disabled="disabled || loading"
        :submitting="loading"
        :submit-disabled="submitBlocked"
        :upload-disabled="attachments.length >= IMAGE_UPLOAD_POLICY.MAX_COUNT"
        :upload-failed="uploadFailed"
        :image-count="attachments.length"
        :mention-users="mentionCandidates.users.value"
        :status="active ? uploadStatus : ''"
        @tool-open="openTool"
        @tool-close="closeTool"
        @emoji="handleEmojiSelect"
        @mention="handleMentionSelect"
        @upload="imageUpload?.open()"
        @show-failed="imageUpload?.focusFailed()"
        @submit="handleSubmit"
      />
    </div>
  </div>
</template>

<style scoped>
@import '@theme/styles/media.css';
.comment-drop-overlay {
  position: absolute;
  z-index: 20;
  border: 2px dashed oklch(var(--ring));
  border-radius: 0.5rem;
  background: color-mix(in srgb, var(--vp-c-bg-elv) 86%, transparent);
  color: var(--vp-c-brand-1);
  display: flex;
  gap: 0.5rem;
  align-items: center;
  justify-content: center;
  inset: 0;
  font-size: var(--text-ui-14-fontSize);
  font-weight: 600;
  pointer-events: none;
}

.character-count {
  font-variant-numeric: tabular-nums;

  svg {
    color: var(--vp-c-green-3);
  }
}
.character-count--warning,
.character-count--warning svg {
  color: var(--vp-c-red-3);
}
.comment-editor-mobile,
.comment-editor-mobile .comment-area {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}
.comment-editor-mobile .rich-editor-scroll {
  @apply scrollbar-none;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scroll-padding-block: 12px;
}
.comment-editor-borderless .body > div {
  border: 0;
  padding: 0;
  background: transparent;
  box-shadow: none;
}
.comment-editor-mobile .editor {
  position: relative;
  font-size: var(--text-ui-16-fontSize);
  line-height: 1.625;
  min-height: 100px;
}
.comment-editor-mobile:has(.editor-tool-panel) .editor {
  min-height: 32px;
}
.mobile-mention-hint {
  position: absolute;
  right: 0;
  pointer-events: none;
  font-size: var(--text-ui-16-fontSize);
  line-height: 1.625;
  white-space: normal;
  overflow-wrap: break-word;
  word-break: normal;
}
.comment-editor-mobile .body > div:has(.mobile-mention-hint) {
  padding-bottom: calc(78px * var(--site-ui-scale));
}
.comment-editor-mobile .footer {
  margin-top: 12px;
}
.mobile-image-attachments {
  flex-shrink: 0;
}

.comment-editor-mobile :deep(.image-preview-list) {
  @apply scrollbar-none;
  flex-wrap: nowrap;
  overflow-x: auto;
  overscroll-behavior-x: contain;
}
.comment-editor-mobile :deep(.image-preview) {
  flex-shrink: 0;
}
.comment-editor-mobile :deep(.image-action),
.comment-editor-mobile :deep(.image-preview-list button) {
  min-width: 44px;
  min-height: 44px;
}
.mobile-mention-region {
  display: grid;
  grid-template-rows: 1fr;
  flex-shrink: 0;
}
.mobile-mention-content {
  min-height: 0;
  overflow: hidden;
}
.mobile-mention-enter-active {
  transition:
    grid-template-rows 220ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 160ms ease,
    transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}
.mobile-mention-leave-active {
  transition:
    grid-template-rows 160ms ease-in,
    opacity 120ms ease,
    transform 160ms ease-in;
  pointer-events: none;
}
.mobile-mention-enter-from,
.mobile-mention-leave-to {
  grid-template-rows: 0fr;
  opacity: 0;
  transform: translateY(-4px);
}
@media (--motion-reduce) {
  .mobile-mention-enter-active,
  .mobile-mention-leave-active {
    transition: none;
  }
}
</style>
