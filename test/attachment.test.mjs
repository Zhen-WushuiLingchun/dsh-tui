import { strict as assert } from 'node:assert'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildPromptContent,
  detachDraft,
  formatDraftList,
  formatImageBytes,
  prepareDraftImage,
  summarizeDrafts,
  unquotePath,
} from '../lib/attachments.mjs'

const root = await mkdtemp(join(tmpdir(), 'dsh-tui-attachment-'))
try {
  const path = join(root, 'event horizon.png')
  await writeFile(path, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const validated = []
  const saved = []
  const store = {
    imageLimits: {
      maxImageBytes: 1024,
      maxImagesPerMessage: 2,
      maxMessageImageBytes: 1536,
      maxImagePixels: 64_000_000,
      maxImageDimension: 8192,
      mediaTypes: ['image/png', 'image/jpeg'],
    },
    async validateImage(input) { validated.push(input) },
    async saveImages(inputs) {
      saved.push([...inputs])
      return inputs.map((input, index) => ({
        attachmentId: `sha256-${index}`,
        mediaType: input.mediaType,
        bytes: input.data.byteLength,
        width: 640,
        height: 360,
        name: input.name,
      }))
    },
  }

  assert.equal(unquotePath(`"${path}"`), path)
  const draft = await prepareDraftImage(`"${path}"`, root, [], store)
  assert.equal(draft.path, path)
  assert.equal(draft.name, 'event horizon.png')
  assert.equal(draft.mediaType, 'image/png')
  assert.equal(validated.length, 1, 'draft admission fully validates without persisting')
  assert.equal(saved.length, 0, 'attaching does not write a durable object')
  assert.deepEqual(summarizeDrafts([draft]), [{ name: 'event horizon.png', bytes: 4 }])
  assert.match(formatDraftList([draft]), /^1\. event horizon\.png · 4 B$/)

  await assert.rejects(prepareDraftImage(path, root, [draft], store), /already attached/)
  await assert.rejects(prepareDraftImage('notes.txt', root, [], store), /ENOENT|must end/)

  const content = await buildPromptContent(store, [draft], 'What is shown?')
  assert.equal(saved.length, 1)
  assert.deepEqual(content.map(block => block.type), ['image', 'text'], 'official Web order is image(s), then text')
  assert.equal(content[0].attachment.name, 'event horizon.png')
  assert.equal(content[1].text, 'What is shown?')
  assert.deepEqual((await buildPromptContent(store, [draft], '')).map(block => block.type), ['image'])

  const drafts = [draft, { ...draft, path: join(root, 'second.jpg'), name: 'second.jpg' }]
  assert.equal(detachDraft(drafts, '2'), 'removed second.jpg')
  assert.equal(drafts.length, 1)
  assert.equal(detachDraft(drafts, 'all'), 'removed 1 image draft')
  assert.equal(drafts.length, 0)
  assert.throws(() => detachDraft(drafts, '1'), /usage/)
  assert.equal(formatImageBytes(1536), '1.5 KiB')
} finally {
  await rm(root, { recursive: true, force: true })
}

console.log('attachment: all assertions passed')
