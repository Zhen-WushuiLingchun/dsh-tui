/** Local image-draft admission over the Harness rc.2 attachment service. @module dsh-tui/attachments */

import { readFile, stat } from 'node:fs/promises'
import { basename, extname, resolve } from 'node:path'
import type {
  AttachmentStore,
  ImageAttachmentLimits,
  ImageAttachmentRef,
  ImageMediaType,
  SaveImageAttachment,
} from '@deepseek-ai/dsh-attachment'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'

/** Attachment methods used by the TUI, expressed structurally for pure tests. */
export type AttachmentStoreLike = Pick<AttachmentStore, 'imageLimits' | 'validateImage' | 'saveImages'>

/** An unsent image owned by this process until its message is admitted. */
export interface DraftImage extends SaveImageAttachment {
  /** Canonical local path, retained only while this draft is unsent. */
  path: string
  /** Display name is required for terminal draft rows. */
  name: string
}

/** Small immutable view safe to expose in UiState. */
export interface DraftImageSummary {
  name: string
  bytes: number
}

const MEDIA_BY_EXTENSION: Readonly<Record<string, ImageMediaType>> = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
})

/** Remove one balanced pair of shell-style path quotes. */
export function unquotePath(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2) {
    const first = trimmed[0]
    const last = trimmed.at(-1)
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) return trimmed.slice(1, -1)
  }
  return trimmed
}

/** Human-readable binary byte count for draft and transcript metadata. */
export function formatImageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KiB`
  return `${(bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MiB`
}

function mediaTypeFor(path: string, limits: ImageAttachmentLimits): ImageMediaType {
  const mediaType = MEDIA_BY_EXTENSION[extname(path).toLowerCase()]
  if (mediaType === undefined) throw new Error('image path must end in .png, .jpg, .jpeg, .webp, or .gif')
  if (!limits.mediaTypes.includes(mediaType)) throw new Error(`${mediaType} is not accepted by this DSH attachment store`)
  return mediaType
}

/** Read and fully validate one local image without persisting it. */
export async function prepareDraftImage(
  rawPath: string,
  cwd: string,
  existing: readonly DraftImage[],
  attachments: AttachmentStoreLike,
): Promise<DraftImage> {
  const input = unquotePath(rawPath)
  if (input === '') throw new Error('usage: /attach <image-path>')
  const path = resolve(cwd, input)
  const duplicate = existing.some(draft => process.platform === 'win32'
    ? draft.path.toLowerCase() === path.toLowerCase()
    : draft.path === path)
  if (duplicate) throw new Error(`${basename(path)} is already attached`)

  const limits = attachments.imageLimits
  if (existing.length + 1 > limits.maxImagesPerMessage) {
    throw new Error(`a message may contain at most ${limits.maxImagesPerMessage} images`)
  }
  const file = await stat(path)
  if (!file.isFile()) throw new Error(`${path} is not a file`)
  if (file.size > limits.maxImageBytes) {
    throw new Error(`${basename(path)} exceeds the ${formatImageBytes(limits.maxImageBytes)} per-image limit`)
  }
  const aggregate = existing.reduce((sum, draft) => sum + draft.data.byteLength, 0) + file.size
  if (aggregate > limits.maxMessageImageBytes) {
    throw new Error(`image drafts exceed the ${formatImageBytes(limits.maxMessageImageBytes)} message limit`)
  }

  const mediaType = mediaTypeFor(path, limits)
  const data = new Uint8Array(await readFile(path))
  const draft: DraftImage = { path, name: basename(path), data, mediaType }
  await attachments.validateImage(draft)
  return draft
}

/** Stable summary used by the reactive composer. */
export function summarizeDrafts(drafts: readonly DraftImage[]): DraftImageSummary[] {
  return drafts.map(draft => ({ name: draft.name, bytes: draft.data.byteLength }))
}

/** List unsent images without exposing their absolute local paths. */
export function formatDraftList(drafts: readonly DraftImage[]): string {
  if (drafts.length === 0) return 'no image drafts'
  return drafts.map((draft, index) => `${index + 1}. ${draft.name} · ${formatImageBytes(draft.data.byteLength)}`).join('\n')
}

/** Remove one 1-based draft index, or every draft. */
export function detachDraft(drafts: DraftImage[], target: string): string {
  const normalized = target.trim().toLowerCase()
  if (normalized === 'all') {
    const count = drafts.length
    drafts.splice(0, drafts.length)
    return count === 0 ? 'no image drafts to remove' : `removed ${count} image draft${count === 1 ? '' : 's'}`
  }
  const index = Number(normalized)
  if (!Number.isInteger(index) || index < 1 || index > drafts.length) {
    throw new Error('usage: /detach <draft-number|all>')
  }
  const removed = drafts.splice(index - 1, 1)[0]
  return `removed ${removed?.name ?? `draft ${index}`}`
}

/** Persist one ordered batch and build official core content (images, then optional text). */
export async function buildPromptContent(
  attachments: AttachmentStoreLike,
  drafts: readonly DraftImage[],
  text: string,
): Promise<ContentBlock[]> {
  const refs: readonly ImageAttachmentRef[] = drafts.length === 0
    ? []
    : await attachments.saveImages(drafts)
  const content: ContentBlock[] = refs.map(ref => ({ type: 'image', attachment: ref }))
  if (text.trim() !== '') content.push({ type: 'text', text })
  return content
}
