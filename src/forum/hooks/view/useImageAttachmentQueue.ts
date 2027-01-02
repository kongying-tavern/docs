import type { ComputedRef, Ref } from 'vue'
import type ForumAPI from '@/src/forum/api/types.d.ts'
import type { ThumbHashCalculated } from '@/src/forum/lib/calculateThumbHashForFile.ts'
import type {
  AddImageFilesResult,
  ImageAttachment,
  ImageUploadProgress,
  UploadImageAttachmentsResult,
} from '@/src/forum/services/form/imageAttachment.ts'
import { computed, ref } from 'vue'
import { compressImageForUpload } from '@/src/forum/services/form/compressImageForUpload.ts'
import { serializeUploadedAttachments, validateImageBatch } from '@/src/forum/services/form/imageAttachment.ts'
import { IMAGE_UPLOAD_POLICY } from '@/src/forum/services/forumConfig.ts'

export type ImageUploadFunction = (
  file: File,
  options?: { signal?: AbortSignal, originalFile?: File },
) => Promise<ForumAPI.Image>

export interface ImageAttachmentQueueOptions {
  upload: ImageUploadFunction
  optimize?: (file: File) => Promise<File>
  prepare?: (file: File) => Promise<ThumbHashCalculated | undefined>
  createPreviewUrl?: (file: File) => string
  revokePreviewUrl?: (url: string) => void
  createId?: () => string
}

let fallbackId = 0

function defaultCreateId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `forum-image-${Date.now()}-${fallbackId++}`
}

export function useImageAttachmentQueue(
  options: ImageAttachmentQueueOptions,
): {
  attachments: Ref<ImageAttachment[]>
  canSelect: ComputedRef<boolean>
  isBusy: ComputedRef<boolean>
  hasFailures: ComputedRef<boolean>
  progress: ComputedRef<ImageUploadProgress>
  addFiles: (files: File[]) => Promise<AddImageFilesResult>
  settleUploads: () => Promise<UploadImageAttachmentsResult>
  retry: (id: string) => Promise<UploadImageAttachmentsResult>
  remove: (id: string) => void
  reset: () => void
  restore: (images: ForumAPI.ImageInfo[]) => void
  serializedAttachments: ComputedRef<ForumAPI.ImageInfo[]>
} {
  const upload = options.upload
  const optimize = options.optimize ?? compressImageForUpload
  const prepare = options.prepare ?? (async () => undefined)
  const createPreviewUrl = options.createPreviewUrl ?? (file => URL.createObjectURL(file))
  const revokePreviewUrl = options.revokePreviewUrl ?? (url => URL.revokeObjectURL(url))
  const createId = options.createId ?? defaultCreateId

  const attachments = ref<ImageAttachment[]>([])
  const preparedFiles = new Map<string, File>()
  const tasks = new Map<string, { controller: AbortController, done: Promise<void> }>()
  let nextSelectionIndex = 0

  const canSelect = computed(() => attachments.value.length < IMAGE_UPLOAD_POLICY.MAX_COUNT)
  const isBusy = computed(() => attachments.value.some(item => item.status === 'processing' || item.status === 'uploading'))
  const hasFailures = computed(() => attachments.value.some(item => item.status === 'failed'))
  const progress = computed<ImageUploadProgress>(() => ({
    total: attachments.value.length,
    settled: attachments.value.filter(item => item.status === 'uploaded' || item.status === 'failed').length,
    failed: attachments.value.filter(item => item.status === 'failed').length,
    uploading: attachments.value.filter(item => item.status === 'processing' || item.status === 'uploading').length,
  }))
  const serializedAttachments = computed(() => serializeUploadedAttachments(attachments.value))

  function startTask(id: string): Promise<void> {
    const existing = tasks.get(id)
    if (existing)
      return existing.done

    // Compression and metadata extraction cannot be aborted. Release existing
    // waiters as soon as the attachment is removed, even during preparation.
    const controller = new AbortController()
    const { signal } = controller
    const cancelled = new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
    const done = Promise.race([prepareAndUpload(id, signal), cancelled])
      .catch(() => {
        const item = attachments.value.find(attachment => attachment.id === id)
        if (item && !signal.aborted) {
          item.status = 'failed'
          item.error = { code: 'upload-failed', fileName: item.file?.name || '' }
        }
      })
      .finally(() => {
        tasks.delete(id)
      })
    tasks.set(id, { controller, done })
    return done
  }

  async function prepareAndUpload(id: string, signal: AbortSignal): Promise<void> {
    const initial = attachments.value.find(attachment => attachment.id === id)
    if (!initial?.file || !['processing', 'queued'].includes(initial.status))
      return

    let uploadFile = preparedFiles.get(id)
    if (!uploadFile) {
      try {
        uploadFile = await optimize(initial.file)
      }
      catch {
        uploadFile = initial.file
      }
      if (signal.aborted)
        return
      preparedFiles.set(id, uploadFile)
    }

    if (!initial.thumbHash) {
      try {
        const thumbHash = await prepare(uploadFile)
        if (!signal.aborted && thumbHash)
          initial.thumbHash = thumbHash
      }
      catch {
        // Thumbhash metadata is optional; the selected file remains uploadable.
      }
    }

    if (signal.aborted)
      return

    initial.status = 'uploading'
    initial.error = undefined
    const result = await upload(uploadFile, { signal, originalFile: initial.file })
    if (signal.aborted)
      return
    if (!result.state || !result.data?.link)
      throw new Error(result.message || 'Image upload failed.')
    initial.remote = result.data
    initial.status = 'uploaded'
  }

  async function addFiles(files: File[]): Promise<AddImageFilesResult> {
    const errors = validateImageBatch(files, attachments.value.length)
    if (errors.length)
      return { ok: false, errors }
    if (!files.length)
      return { ok: true, attachments: [] }

    const created: ImageAttachment[] = []
    try {
      for (const file of files) {
        created.push({
          id: createId(),
          selectionIndex: nextSelectionIndex++,
          file,
          previewUrl: createPreviewUrl(file),
          status: 'processing',
        })
      }
    }
    catch {
      for (const item of created)
        revokePreviewUrl(item.previewUrl)
      return {
        ok: false,
        errors: [{
          code: 'preview-failed',
          fileName: files[created.length]?.name || '',
        }],
      }
    }

    attachments.value = [...attachments.value, ...created]
    for (const item of created)
      void startTask(item.id)

    return {
      ok: true,
      attachments: created.filter(createdAttachment =>
        attachments.value.some(item => item.id === createdAttachment.id),
      ),
    }
  }

  async function settleUploads(): Promise<UploadImageAttachmentsResult> {
    for (const item of attachments.value) {
      if (item.status === 'queued' || item.status === 'processing')
        startTask(item.id)
    }
    // Files can be added while autosave is waiting for an earlier upload.
    while (tasks.size)
      await Promise.all([...tasks.values()].map(task => task.done))
    const errors = attachments.value.flatMap(item => item.status === 'failed' && item.error ? [item.error] : [])
    return errors.length ? { ok: false, errors } : { ok: true }
  }

  async function retry(id: string): Promise<UploadImageAttachmentsResult> {
    const item = attachments.value.find(attachment => attachment.id === id)
    if (!item || item.status !== 'failed')
      return { ok: true }
    item.status = 'queued'
    item.error = undefined
    await startTask(id)
    const settled = attachments.value.find(attachment => attachment.id === id)
    return settled?.status === 'failed' && settled.error
      ? { ok: false, errors: [settled.error] }
      : { ok: true }
  }

  function remove(id: string): void {
    const index = attachments.value.findIndex(item => item.id === id)
    if (index < 0)
      return
    const [removed] = attachments.value.splice(index, 1)
    tasks.get(id)?.controller.abort()
    preparedFiles.delete(id)
    if (removed.file)
      revokePreviewUrl(removed.previewUrl)
  }

  function reset(): void {
    for (const item of attachments.value) {
      tasks.get(item.id)?.controller.abort()
      if (item.file)
        revokePreviewUrl(item.previewUrl)
    }
    preparedFiles.clear()
    attachments.value = []
    nextSelectionIndex = 0
  }

  function restore(images: ForumAPI.ImageInfo[]): void {
    reset()
    attachments.value = images.map(image => ({
      id: createId(),
      selectionIndex: nextSelectionIndex++,
      previewUrl: image.src,
      status: 'uploaded',
      savedImage: { ...image },
    }))
  }

  return {
    attachments,
    canSelect,
    isBusy,
    hasFailures,
    progress,
    addFiles,
    settleUploads,
    retry,
    remove,
    reset,
    restore,
    serializedAttachments,
  }
}
