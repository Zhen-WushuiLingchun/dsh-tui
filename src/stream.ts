/**
 * Pure projection from DeepSeek Harness session events to terminal transcript
 * items. The UI consumes this module without knowing the host event schema.
 *
 * @module dsh-tui/stream
 */

import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

/** Durable image metadata safe to render without reading attachment bytes. */
export interface ImageSummary {
  name?: string
  mediaType: string
  bytes: number
  width: number
  height: number
}

/** One entry in the rendered conversation transcript. */
export type StreamItem =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string; streamKey?: string }
  | { kind: 'attachment'; role: 'user' | 'assistant'; image: ImageSummary; streamKey?: string }
  | { kind: 'thinking'; text: string; streamKey?: string; status: 'streaming' | 'done' }
  | {
    kind: 'tool'
    callId: string
    name: string
    args: string
    summary: string
    output?: string
    status: 'running' | 'done' | 'error'
  }
  | { kind: 'system'; text: string }

/** Flatten and bound one tool-call arguments string for terminal display. */
export function renderToolArgs(raw: string): string {
  const single = raw.trim().replace(/\s+/g, ' ')
  if (single === '') return ''
  const max = 240
  return single.length > max ? `${single.slice(0, max)}…` : single
}

function displayValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value) && value.every(entry => typeof entry === 'string')) return value.join(' ')
  return undefined
}

/** Pick the most useful one-line label from a tool call without changing it. */
export function summarizeToolCall(_name: string, raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>
      for (const key of ['command', 'cmd', 'script', 'path', 'filePath', 'query', 'pattern', 'description']) {
        const value = displayValue(record[key])
        if (value !== undefined && value.trim() !== '') return renderToolArgs(value)
      }
      const first = Object.values(record).map(displayValue).find(value => value !== undefined && value.trim() !== '')
      if (first !== undefined) return renderToolArgs(first)
    }
  } catch {
    // Invalid JSON is still the model's actual argument string; show it below.
  }
  return renderToolArgs(raw)
}

function streamKey(turn: number, step: number, index: number): string {
  return `${turn}:${step}:${index}`
}

function blockKind(type: string): 'assistant' | 'thinking' | undefined {
  if (type === 'text') return 'assistant'
  if (type === 'reasoning') return 'thinking'
  return undefined
}

function imageSummary(attachment: ImageAttachmentRef): ImageSummary {
  return {
    ...attachment.name === undefined ? {} : { name: attachment.name },
    mediaType: attachment.mediaType,
    bytes: attachment.bytes,
    width: attachment.width,
    height: attachment.height,
  }
}

function upsertImage(
  items: StreamItem[],
  role: 'user' | 'assistant',
  key: string,
  attachment: ImageAttachmentRef,
): void {
  const existing = items.find(item => item.kind === 'attachment' && item.streamKey === key)
  if (existing?.kind === 'attachment') {
    existing.image = imageSummary(attachment)
    return
  }
  items.push({ kind: 'attachment', role, image: imageSummary(attachment), streamKey: key })
}

function upsertBlock(
  items: StreamItem[],
  kind: 'assistant' | 'thinking',
  key: string,
  text: string,
  status: 'streaming' | 'done',
): void {
  const existing = items.find(item =>
    (item.kind === 'assistant' || item.kind === 'thinking') && item.streamKey === key,
  )
  if (existing?.kind === 'assistant') {
    existing.text = text
    return
  }
  if (existing?.kind === 'thinking') {
    existing.text = text
    existing.status = status
    return
  }
  if (text === '' && status === 'done') return
  if (kind === 'assistant') items.push({ kind, text, streamKey: key })
  else items.push({ kind, text, streamKey: key, status })
}

function appendBlockDelta(
  items: StreamItem[],
  kind: 'assistant' | 'thinking',
  key: string,
  delta: string,
): void {
  const existing = items.find(item =>
    (item.kind === 'assistant' || item.kind === 'thinking') && item.streamKey === key,
  )
  if (existing?.kind === 'assistant' || existing?.kind === 'thinking') {
    existing.text += delta
    return
  }
  upsertBlock(items, kind, key, delta, 'streaming')
}

function flattenResultContent(blocks: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of blocks) {
    if (block.type === 'text' || block.type === 'reasoning') parts.push(block.text)
    else if (block.type === 'image') {
      const image = block.attachment
      parts.push(`[image: ${image.name ?? 'image'} · ${image.width}×${image.height} · ${image.mediaType} · ${image.bytes} bytes]`)
    }
    else if (block.type === 'tool-result') parts.push(flattenResultContent(block.content))
  }
  const text = parts.filter(Boolean).join('\n').trim()
  const max = 8_000
  return text.length > max ? `${text.slice(0, max)}\n… output truncated by dsh-tui …` : text
}

/** Fold one session event into the mutable transcript array. */
export function foldEvent(items: StreamItem[], event: SessionEvent): void {
  // rc.2 surface replacements are model-only compaction material. A human
  // transcript keeps the append-origin messages the user actually saw.
  if (
    (event.type === 'user/message' || event.type === 'assistant/message' || event.type === 'tool/result')
    && event.surfaceOp !== undefined
    && event.surfaceOp !== 'append'
  ) return

  switch (event.type) {
    case 'user/message': {
      if (event.data.source.kind !== 'user') break
      for (const [index, block] of event.data.content.entries()) {
        if (block.type === 'text' && block.text !== '') items.push({ kind: 'user', text: block.text })
        else if (block.type === 'image') {
          upsertImage(items, 'user', `user:${event.seq}:${index}`, block.attachment)
        }
      }
      break
    }
    case 'assistant/chunk': {
      const chunk = event.data.chunk
      if (chunk.type === 'block-start') {
        const kind = blockKind(chunk.blockType)
        if (kind !== undefined) {
          upsertBlock(items, kind, streamKey(event.data.turn, event.data.step, chunk.index), '', 'streaming')
        }
      } else if (chunk.type === 'text-delta') {
        appendBlockDelta(items, 'assistant', streamKey(event.data.turn, event.data.step, chunk.index), chunk.text)
      } else if (chunk.type === 'reasoning-delta') {
        appendBlockDelta(items, 'thinking', streamKey(event.data.turn, event.data.step, chunk.index), chunk.text)
      } else if (chunk.type === 'block-end') {
        const kind = blockKind(chunk.block.type)
        if (kind !== undefined && (chunk.block.type === 'text' || chunk.block.type === 'reasoning')) {
          upsertBlock(
            items,
            kind,
            streamKey(event.data.turn, event.data.step, chunk.index),
            chunk.block.text,
            'done',
          )
        } else if (chunk.block.type === 'image') {
          upsertImage(
            items,
            'assistant',
            streamKey(event.data.turn, event.data.step, chunk.index),
            chunk.block.attachment,
          )
        }
      }
      break
    }
    case 'assistant/message': {
      for (const [index, block] of event.data.message.content.entries()) {
        if (block.type === 'text' || block.type === 'reasoning') {
          upsertBlock(
            items,
            block.type === 'text' ? 'assistant' : 'thinking',
            streamKey(event.data.turn, event.data.step, index),
            block.text,
            'done',
          )
        } else if (block.type === 'image') {
          upsertImage(
            items,
            'assistant',
            streamKey(event.data.turn, event.data.step, index),
            block.attachment,
          )
        }
      }
      break
    }
    case 'tool/call':
      items.push({
        kind: 'tool',
        callId: event.data.callId,
        name: event.data.name,
        args: renderToolArgs(event.data.arguments),
        summary: summarizeToolCall(event.data.name, event.data.arguments),
        status: 'running',
      })
      break
    case 'tool/result': {
      const result = event.data.message.content[0]
      const callId = result.toolCallId
      const output = flattenResultContent(result.content)
      const status = event.data.error === undefined && result.isError !== true ? 'done' : 'error'
      const existing = items.find(item => item.kind === 'tool' && item.callId === callId)
      if (existing?.kind === 'tool') {
        existing.status = status
        existing.output = output
      } else {
        items.push({ kind: 'tool', callId, name: 'tool', args: '', summary: 'result', output, status })
      }
      break
    }
    case 'turn/end':
      if (event.data.reason.kind === 'error') {
        items.push({ kind: 'system', text: `✖ ${event.data.reason.error.code}: ${event.data.reason.error.message}` })
      }
      break
    default:
      break
  }
}

/** Rebuild the visible conversation ledger from an rc.2 session log. */
export function projectTranscript(events: readonly SessionEvent[]): StreamItem[] {
  const items: StreamItem[] = []
  for (const event of events) foldEvent(items, event)
  return items
}
