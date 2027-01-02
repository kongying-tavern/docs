<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import type { ImageAttachment } from '@/src/forum/services/form/imageAttachment.ts'
import { createReusableTemplate } from '@vueuse/core'
import { computed, nextTick, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import ForumImage from '@/src/forum/components/ui/ForumImage.vue'
import { formatImageAttachmentError } from '@/src/forum/components/utils/submitFormUi.ts'
import { useForumImageDropZone } from '@/src/forum/hooks/view/useForumImageDropZone.ts'
import { IMAGE_UPLOAD_ACCEPT, IMAGE_UPLOAD_POLICY } from '@/src/forum/services/forumConfig.ts'

const { disabled = false, hideDefaultTrigger = false, size = 'xl', attachments, class: className } = defineProps<{
  attachments: ImageAttachment[]
  disabled?: boolean
  hideDefaultTrigger?: boolean
  class?: HTMLAttributes['class']
  size?: 'xl' | 'lg' | 'sm'
  cardPreview?: boolean
  hideHint?: boolean
  previewMaxHeight?: number
}>()

const emit = defineEmits<{
  'files-selected': [files: File[]]
  'remove': [id: string]
  'retry': [id: string]
}>()

const atLimit = computed(() => attachments.length >= IMAGE_UPLOAD_POLICY.MAX_COUNT)
const selectionDisabled = computed(() => disabled || atLimit.value)
const input = useTemplateRef<HTMLInputElement>('input')
const dropZone = useTemplateRef<HTMLElement>('drop-zone')
const { t } = useI18n({ useScope: 'global' })
const [DefineActions, Actions] = createReusableTemplate<{ attachment: ImageAttachment, index: number }>()
const previewImages = computed(() => attachments.map(attachment => ({
  ...attachment.savedImage,
  ...(attachment.file ? { fileName: attachment.file.name, fileSize: attachment.file.size } : {}),
  src: attachment.previewUrl,
  alt: attachment.file?.name || attachment.savedImage?.alt || '',
  width: attachment.thumbHash?.originalWidth ?? attachment.savedImage?.width,
  height: attachment.thumbHash?.originalHeight ?? attachment.savedImage?.height,
  thumbHash: attachment.thumbHash?.dataBase64 ?? attachment.savedImage?.thumbHash,
})))
const previewSizeClass = computed(() => ({
  sm: 'size-20',
  lg: 'size-28',
  xl: 'size-32',
})[size])

function emitFiles(files: File[]): void {
  if (!selectionDisabled.value && files.length)
    emit('files-selected', files)
}

function handleInput(event: Event): void {
  const target = event.target as HTMLInputElement
  emitFiles([...target.files || []])
  target.value = ''
}

function handlePaste(event: ClipboardEvent): void {
  if (event.clipboardData)
    emitFiles([...event.clipboardData.files])
}

async function removeAttachment(id: string, index: number): Promise<void> {
  emit('remove', id)
  await nextTick()

  const nextAttachment = attachments[Math.min(index, attachments.length - 1)]
  const nextButton = nextAttachment
    ? dropZone.value?.querySelector<HTMLButtonElement>(`[data-attachment-id="${CSS.escape(nextAttachment.id)}"] [data-remove-image]`)
    : undefined
  const focusTarget = nextButton ?? dropZone.value
  focusTarget?.focus({ preventScroll: true })
}

const { isOverDropZone } = useForumImageDropZone(dropZone, {
  disabled: computed(() => selectionDisabled.value || hideDefaultTrigger),
  onFiles: emitFiles,
})

function errorText(attachment: ImageAttachment): string {
  return attachment.error
    ? formatImageAttachmentError(attachment.error, t)
    : t('forum.publish.feedbackForm.uploadFailed')
}

function statusText(attachment: ImageAttachment): string {
  if (attachment.status === 'failed')
    return errorText(attachment)

  if (attachment.status === 'queued')
    return t('forum.publish.feedbackForm.imageQueued')
  if (attachment.status === 'processing')
    return t('forum.publish.feedbackForm.imageProcessing')
  return attachment.status === 'uploaded'
    ? t('forum.publish.feedbackForm.imageUploaded')
    : t('forum.publish.feedbackForm.uploadingImages', { settled: '0', total: '1' })
}

function open(): void {
  if (!selectionDisabled.value)
    input.value?.click()
}

function focusFailed(): void {
  const retry = dropZone.value?.querySelector<HTMLButtonElement>('[data-status="failed"] .image-retry')
  retry?.scrollIntoView({ block: 'nearest', inline: 'center' })
  retry?.focus({ preventScroll: true })
}

defineExpose({ open, focusFailed })
</script>

<template>
  <DefineActions v-slot="{ attachment, index }">
    <div class="image-state">
      <template v-if="attachment.status === 'failed'">
        <span class="image-error-label">{{ t('forum.publish.feedbackForm.uploadFailedShort') }}</span>
        <button
          type="button"
          class="image-action image-retry"
          :aria-label="t('forum.publish.feedbackForm.retryImage', { filename: attachment.file?.name || attachment.savedImage?.alt || '' })"
          :disabled="disabled"
          @click="emit('retry', attachment.id)"
        >
          <span class="image-retry-label">
            <span class="i-lucide-rotate-ccw size-3.5" aria-hidden="true" />
            {{ t('ui.asyncContent.retry') }}
          </span>
        </button>
      </template>
      <span v-else-if="attachment.status !== 'uploaded'" class="i-lucide-loader-circle size-6 animate-spin" aria-hidden="true" />
    </div>
    <button
      type="button"
      data-remove-image
      class="image-action image-remove"
      :aria-label="t('forum.publish.feedbackForm.removeImage', { filename: attachment.file?.name || attachment.savedImage?.alt || '' })"
      :disabled="disabled"
      @click="removeAttachment(attachment.id, index)"
    >
      <span class="image-remove-label" aria-hidden="true">
        <span class="i-lucide-x size-3.5" />
      </span>
    </button>
    <span class="sr-only" role="status">
      {{ statusText(attachment) }}
    </span>
  </DefineActions>
  <section
    ref="drop-zone"
    class="forum-image-upload mt-2"
    :class="className"
    tabindex="0"
    :aria-label="t('forum.publish.feedbackForm.attachmentsLabel')"
    @paste="handlePaste"
  >
    <input
      ref="input"
      type="file"
      :aria-label="t('forum.publish.feedbackForm.addImages')"
      :accept="IMAGE_UPLOAD_ACCEPT"
      :disabled="selectionDisabled"
      multiple hidden
      @change="handleInput"
    >
    <ForumImage
      v-if="cardPreview && attachments.length"
      :images="previewImages"
      layout="row"
      adaptive-row
      :rail-max-height="previewMaxHeight"
      :row-max-height="previewMaxHeight ?? 200"
      :max-display="IMAGE_UPLOAD_POLICY.MAX_COUNT"
      :preview-enabled="false"
      class="mt-3"
      aria-live="polite"
    >
      <template #image-overlay="{ index }">
        <div class="pointer-events-none inset-0 absolute" :data-status="attachments[index].status" :data-attachment-id="attachments[index].id">
          <Actions :attachment="attachments[index]" :index="index" />
        </div>
      </template>
    </ForumImage>
    <TransitionGroup
      v-if="!cardPreview"
      tag="ul"
      name="photo-grid"
      class="image-preview-list mt-3 flex flex-wrap gap-3 items-start"
      aria-live="polite"
    >
      <li
        v-for="(attachment, index) in attachments"
        :key="attachment.id"
        class="image-preview rounded-md relative overflow-hidden"
        :class="previewSizeClass"
        :data-status="attachment.status"
        :data-attachment-id="attachment.id"
      >
        <img
          :src="attachment.previewUrl"
          :alt="attachment.file?.name || attachment.savedImage?.alt || ''"
          class="size-full object-cover"
        >
        <Actions :attachment="attachment" :index="index" />
      </li>

      <li v-if="!hideDefaultTrigger" key="image-trigger">
        <button
          type="button"
          :disabled="selectionDisabled"
          class="image-trigger text-sm border-2 rounded-md border-dashed inline-flex flex-col gap-2 cursor-pointer transition-colors items-center justify-center"
          :class="[
            previewSizeClass,
            selectionDisabled ? 'cursor-not-allowed opacity-50' : '',
          ]"
          @click="open"
        >
          <span class="i-lucide:image-plus size-5" aria-hidden="true" />
          {{ t('forum.publish.feedbackForm.addImages') }}
        </button>
      </li>
    </TransitionGroup>

    <p v-if="!hideHint && (attachments.length || !hideDefaultTrigger)" class="text-xs c-[var(--vp-c-text-3)] mt-2">
      {{ t('forum.publish.feedbackForm.attachmentsLimit', {
        count: attachments.length,
        max: IMAGE_UPLOAD_POLICY.MAX_COUNT,
        size: IMAGE_UPLOAD_POLICY.MAX_SIZE_LABEL,
      }) }}
    </p>

    <div v-if="isOverDropZone" class="image-drop-overlay" aria-hidden="true">
      <span class="i-lucide-images size-5" />
      <span>{{ t('forum.publish.feedbackForm.addImages') }}</span>
    </div>
  </section>
</template>

<style scoped>
.forum-image-upload {
  position: relative;
  border-radius: 0.5rem;
}

.image-drop-overlay {
  position: absolute;
  z-index: 20;
  border: 2px dashed oklch(var(--ring));
  border-radius: inherit;
  background: color-mix(in srgb, var(--vp-c-bg-elv) 86%, transparent);
  color: var(--vp-c-brand-1);
  display: flex;
  gap: 0.5rem;
  align-items: center;
  justify-content: center;
  inset: -0.375rem;
  @apply text-ui-14;
  font-weight: 600;
  pointer-events: none;
}

.image-trigger {
  border-color: color-mix(in srgb, var(--vp-c-text-1) 38%, transparent);
}

.image-trigger:hover:not(.cursor-not-allowed) {
  background: var(--vp-c-bg-soft);
  border-color: oklch(var(--ring));
}

.image-preview {
  background: var(--vp-c-bg-soft);
  box-shadow: inset 0 0 0 1px var(--forum-image-outline);
}

.photo-grid-move,
.photo-grid-enter-active {
  transition:
    transform 200ms ease-out,
    opacity 160ms ease-out;
}

.photo-grid-leave-active {
  position: absolute;
  z-index: 1;
  transition:
    transform 140ms ease-in,
    opacity 140ms ease-in;
}

.photo-grid-enter-from,
.photo-grid-leave-to {
  transform: scale(0.96);
  opacity: 0;
}

.image-state {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--forum-media-on-overlay);
  background: var(--forum-media-overlay);
  pointer-events: none;
  transition:
    background-color 140ms ease-out,
    opacity 160ms ease-out;
}

[data-status='uploaded'] .image-state {
  opacity: 0;
}

[data-status='failed'] .image-state {
  padding-top: 8px;
  background: var(--forum-media-overlay-strong);
}

.image-error-label {
  @apply text-ui-12;
  font-weight: 500;
  line-height: 16px;
}

.image-action {
  display: grid;
  place-items: center;
  color: var(--forum-media-on-overlay);
  pointer-events: auto;
}

.image-action:not(:disabled) {
  cursor: pointer;
  touch-action: manipulation;
}

.image-action > span {
  transition:
    background-color 140ms ease-out,
    transform 140ms ease-out;
}

.image-remove {
  position: absolute;
  top: 0;
  right: 0;
  place-items: start end;
}

.image-remove-label {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-bottom-left-radius: 6px;
  background: var(--forum-media-overlay);
  transform-origin: top right;
}

.image-retry-label {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 26px;
  padding: 0 9px;
  border-radius: 999px;
  background: var(--forum-media-overlay);
  @apply text-ui-12;
  font-weight: 500;
}

.image-retry-label > span {
  transition: transform 180ms ease-out;
}

@media (hover: hover) and (pointer: fine) {
  .image-action:hover:not(:disabled) > span {
    background: var(--forum-media-overlay-strong);
  }

  html:not([data-reduced-motion='true']) .image-retry:hover:not(:disabled) .image-retry-label > span {
    transform: rotate(-30deg);
  }
}

.image-action:focus-visible {
  outline: 2px solid var(--forum-media-on-overlay);
  outline-offset: -2px;
}

.image-retry {
  border-radius: 999px;
}

.image-action:active:not(:disabled) > span {
  background: var(--forum-media-overlay-strong);
}

html:not([data-reduced-motion='true']) .image-action:active:not(:disabled) > span {
  transform: scale(0.95);
  transition-duration: 80ms;
}

@media (pointer: coarse) {
  .image-remove-label {
    width: 30px;
    height: 30px;
  }

  .image-retry-label {
    min-height: 30px;
  }

  .image-state {
    gap: 0;
  }

  .image-preview {
    min-width: 7rem;
    min-height: 7rem;
  }

  .image-action,
  .image-preview-list button,
  [data-attachment-id] button {
    min-width: 44px;
    min-height: 44px;
  }
}

html[data-reduced-motion='true'] .photo-grid-move,
html[data-reduced-motion='true'] .photo-grid-enter-active,
html[data-reduced-motion='true'] .photo-grid-leave-active,
html[data-reduced-motion='true'] .image-state,
html[data-reduced-motion='true'] .image-action > span,
html[data-reduced-motion='true'] .image-retry-label > span {
  transition: none;
}

html[data-reduced-motion='true'] .animate-spin {
  animation: none;
}
</style>
