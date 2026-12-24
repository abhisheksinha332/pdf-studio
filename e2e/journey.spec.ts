/** Main user journeys in a real browser, against the production build. */
import { expect, test, type Page } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { encryptedPdf } from './encryptedPdf'

const problems: string[] = []

test.beforeEach(async ({ page }) => {
  problems.length = 0
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text())
  })
  // The native file pickers cannot be automated; use the input and download fallbacks.
  await page.addInitScript(() => {
    Object.assign(window, { showOpenFilePicker: undefined, showSaveFilePicker: undefined })
  })
  await page.goto('/')
})

test.afterEach(() => expect(problems).toEqual([]))

async function samplePdf(path: string) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let n = 1; n <= 3; n++) {
    const sheet = doc.addPage([595, 842])
    sheet.drawText(`Sample heading ${n}`, { x: 60, y: 780, size: 28, font })
    sheet.drawText('The quick brown fox jumps over the lazy dog.', { x: 60, y: 720, size: 18, font })
  }
  await writeFile(path, await doc.save())
  return path
}

const firstPage = (page: Page) => page.locator('[data-testid=page][data-page-index="0"]')
const layer = (page: Page) => firstPage(page).getByTestId('annotation-layer')
const tool = async (page: Page, name: string) => {
  await page.getByRole('tab', { name: 'tools' }).click()
  await page.getByRole('button', { name, exact: true }).click()
}

async function open(page: Page, path: string) {
  await page.getByTestId('file-input').setInputFiles(path)
  await expect(firstPage(page).locator('canvas[data-rendered]')).toBeVisible()
}

/** Page position given as fractions of the displayed page size. */
async function at(page: Page, fx: number, fy: number) {
  const box = (await firstPage(page).boundingBox())!
  return { x: box.x + box.width * fx, y: box.y + box.height * fy }
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  const start = await at(page, ...from)
  const end = await at(page, ...to)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 12 })
  await page.mouse.up()
}

async function click(page: Page, fx: number, fy: number) {
  const point = await at(page, fx, fy)
  await page.mouse.click(point.x, point.y)
}

/**
 * Colour of the most saturated pixel near a point, looking either at the PDF rendering
 * or at the annotation canvases.
 */
function colourAt(page: Page, source: 'pdf' | 'annotations', fx: number, fy: number) {
  return firstPage(page).evaluate(
    (element, [kind, x, y]) => {
      const canvases = element.querySelectorAll<HTMLCanvasElement>(
        kind === 'pdf' ? ':scope > canvas' : '[data-testid=annotation-layer] canvas',
      )
      let best = [255, 255, 255, 0]
      let saturation = -1
      for (const canvas of canvases) {
        const data = canvas
          .getContext('2d')!
          .getImageData(Number(x) * canvas.width - 4, Number(y) * canvas.height - 4, 9, 9).data
        for (let i = 0; i < data.length; i += 4) {
          const [r, g, b, a] = data.slice(i, i + 4)
          const spread = a ? Math.max(r, g, b) - Math.min(r, g, b) : -1
          if (spread > saturation) [saturation, best] = [spread, [r, g, b, a]]
        }
      }
      return { r: best[0], g: best[1], b: best[2], a: best[3] }
    },
    [source, fx, fy] as const,
  )
}

const isBlue = (c: { r: number; b: number; a: number }) => c.a > 0 && c.b > 150 && c.r < 120

async function downloadPdf(page: Page, path: string) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download', exact: true }).click()
  await (await pending).saveAs(path)
  const pdf = await getDocument({ data: new Uint8Array(await readFile(path)), verbosity: 0 }).promise
  const pages = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const sheet = await pdf.getPage(n)
    pages.push({
      rotate: sheet.rotate,
      text: (await sheet.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' '),
      annotations: await sheet.getAnnotations(),
    })
  }
  return pages
}

const saved = (page: Page) =>
  expect(page.getByTestId('save-status')).toContainText('All changes saved')

test('draw, highlight, type, erase, undo, reload, download and reopen', async ({ page }, info) => {
  await open(page, await samplePdf(info.outputPath('sample.pdf')))
  await expect(page.getByTestId('page-count')).toHaveText('of 3')

  await tool(page, 'Pencil')
  await drag(page, [0.2, 0.2], [0.6, 0.2])
  await drag(page, [0.2, 0.3], [0.6, 0.3])
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '2')

  await tool(page, 'Highlighter')
  await drag(page, [0.1, 0.145], [0.6, 0.145])

  await tool(page, 'Text')
  await click(page, 0.25, 0.4)
  await page.getByTestId('inline-editor').fill('Typed by the test')
  await page.getByTestId('inline-editor').press('Control+Enter')
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '4')

  await tool(page, 'Eraser')
  await drag(page, [0.4, 0.27], [0.4, 0.33])
  // The second stroke is cut in two.
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '5')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '4')
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '5')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+y')

  await saved(page)
  await page.reload()
  await expect(firstPage(page).locator('canvas[data-rendered]')).toBeVisible()
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '5')
  await expect.poll(async () => isBlue(await colourAt(page, 'annotations', 0.3, 0.2))).toBe(true)
  // The restored text is still editable.
  await tool(page, 'Select')
  const inText = await at(page, 0.28, 0.41)
  await page.mouse.dblclick(inText.x, inText.y)
  await expect(page.getByTestId('inline-editor')).toHaveValue('Typed by the test')
  await page.getByTestId('inline-editor').press('Escape')

  const output = info.outputPath('edited.pdf')
  const [result] = await downloadPdf(page, output)
  expect(result.text).toContain('Sample heading 1')
  expect(result.text).toContain('Typed by the test')
  expect(result.annotations.map((a) => a.subtype)).toEqual(['Ink', 'Ink', 'Ink', 'Ink'])

  await open(page, output)
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '0')
  await expect.poll(async () => isBlue(await colourAt(page, 'pdf', 0.3, 0.2))).toBe(true)
  await expect.poll(async () => isBlue(await colourAt(page, 'pdf', 0.3, 0.3))).toBe(true)
  // The erased gap stays empty.
  expect(isBlue(await colourAt(page, 'pdf', 0.4, 0.3))).toBe(false)
  await info.attach('reopened', { body: await page.screenshot(), contentType: 'image/png' })
})

test('annotations stay in place when zooming and rotating', async ({ page }, info) => {
  await open(page, await samplePdf(info.outputPath('sample.pdf')))
  await tool(page, 'Pencil')
  await drag(page, [0.2, 0.2], [0.5, 0.2])

  await page.getByRole('button', { name: 'Zoom out' }).click()
  await page.getByRole('button', { name: 'Zoom out' }).click()
  await expect.poll(async () => isBlue(await colourAt(page, 'annotations', 0.3, 0.2))).toBe(true)

  await page.getByRole('tab', { name: 'pages' }).click()
  await page.getByRole('button', { name: 'Rotate pages right' }).click()
  await expect(firstPage(page)).toHaveAttribute('data-rotation', '90')
  // A quarter turn clockwise moves (x, y) to (1 - y, x).
  await expect.poll(async () => isBlue(await colourAt(page, 'annotations', 0.8, 0.3))).toBe(true)

  // Draw on the rotated page too.
  await tool(page, 'Pencil')
  await drag(page, [0.2, 0.6], [0.5, 0.6])

  const output = info.outputPath('rotated.pdf')
  const [result] = await downloadPdf(page, output)
  expect(result.rotate).toBe(90)

  await open(page, output)
  await expect(firstPage(page)).toHaveAttribute('data-rotation', '90')
  await expect.poll(async () => isBlue(await colourAt(page, 'pdf', 0.8, 0.3))).toBe(true)
  await expect.poll(async () => isBlue(await colourAt(page, 'pdf', 0.35, 0.6))).toBe(true)
})

test('shapes, notes, comments, signature, image, text markup and moving', async ({ page }, info) => {
  await open(page, await samplePdf(info.outputPath('sample.pdf')))

  await tool(page, 'Text highlight')
  const line = firstPage(page).locator('.textLayer span', { hasText: 'quick brown' })
  await line.waitFor()
  const box = (await line.boundingBox())!
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '1')

  await tool(page, 'Rectangle')
  await drag(page, [0.1, 0.2], [0.3, 0.3])
  await tool(page, 'Ellipse')
  await drag(page, [0.4, 0.2], [0.6, 0.3])
  await tool(page, 'Arrow')
  await drag(page, [0.7, 0.2], [0.85, 0.3])

  await tool(page, 'Sticky note')
  await click(page, 0.1, 0.35)
  await page.getByTestId('inline-editor').fill('Remember this')
  await page.getByTestId('inline-editor').press('Escape')

  await tool(page, 'Comment')
  await click(page, 0.5, 0.35)
  await page.getByTestId('inline-editor').fill('Looks good')
  await page.getByTestId('inline-editor').press('Escape')

  await tool(page, 'Signature')
  await page.getByRole('tab', { name: 'type' }).click()
  await page.getByLabel('Your name').fill('Test Person')
  await page.getByRole('button', { name: 'Use signature' }).click()
  await click(page, 0.3, 0.45)
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '7')

  const png = info.outputPath('square.png')
  await writeFile(png, await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 80 } }))
  await page.getByTestId('image-input').setInputFiles(png)
  await expect(page.getByText('Click on a page to place the image.')).toBeVisible()
  await click(page, 0.7, 0.45)
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '8')

  // Move the rectangle by its left edge, then delete the selection with the keyboard.
  await tool(page, 'Select')
  await drag(page, [0.1, 0.25], [0.1, 0.55])
  await info.attach('all-tools', { body: await page.screenshot(), contentType: 'image/png' })
  await saved(page)

  const [result] = await downloadPdf(page, info.outputPath('all.pdf'))
  expect(result.annotations.map((a) => a.subtype).sort()).toEqual(
    ['Circle', 'FreeText', 'Highlight', 'Line', 'Square', 'Text'].sort(),
  )
  const square = result.annotations.find((a) => a.subtype === 'Square')
  // Moved down to the middle of the page (421pt), plus the 2pt border padding.
  expect(square.rect[3]).toBeCloseTo(423, 0)

  await page.keyboard.press('Delete')
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '7')
})

test('manages pages, keeps a recent list and creates blank documents', async ({ page }, info) => {
  await open(page, await samplePdf(info.outputPath('sample.pdf')))
  await page.getByRole('tab', { name: 'pages' }).click()
  const thumbs = page.getByTestId('thumbnail')
  await expect(thumbs).toHaveCount(3)

  await page.getByRole('button', { name: 'Add blank page' }).click()
  await expect(thumbs).toHaveCount(4)
  await thumbs.nth(3).getByRole('button').click()
  await page.getByRole('button', { name: 'Duplicate pages' }).click()
  await expect(thumbs).toHaveCount(5)
  await thumbs.nth(0).getByRole('button').click()
  await page.getByRole('button', { name: 'Delete pages' }).click()
  await expect(thumbs).toHaveCount(4)
  await thumbs.nth(3).dragTo(thumbs.nth(0), { targetPosition: { x: 40, y: 10 } })

  const result = await downloadPdf(page, info.outputPath('pages.pdf'))
  // Start 1,2,3 -> blank after page 1 -> duplicate 3 -> delete 1 -> drag last to front.
  expect(result.map((p) => p.text.match(/Sample heading (\d)/)?.[1] ?? 'blank')).toEqual([
    '3',
    'blank',
    '2',
    '3',
  ])
  await saved(page)

  await page.getByRole('button', { name: 'More options' }).click()
  await page.getByRole('menuitem', { name: 'Close and show recent documents' }).click()
  await expect(page.getByRole('heading', { name: /Recent documents/ })).toBeVisible()
  await page.getByRole('button', { name: /^sample\.pdf/ }).click()
  await expect(page.getByTestId('page-count')).toHaveText('of 4')

  await page.getByRole('button', { name: 'New blank PDF' }).click()
  await expect(page.getByTestId('page-count')).toHaveText('of 1')

  await page.getByRole('button', { name: 'Print' }).click()
  await expect(page.getByTestId('print-frame')).toBeAttached()
})

test('Save writes to the chosen file, also after a reload, without duplicating edits', async ({
  page,
}, info) => {
  // The picker is replaced; the handle it returns is a real one from private browser storage.
  await page.addInitScript(() => {
    Object.assign(window, {
      showSaveFilePicker: async () =>
        (await navigator.storage.getDirectory()).getFileHandle('saved.pdf', { create: true }),
    })
  })
  await page.reload()
  await open(page, await samplePdf(info.outputPath('sample.pdf')))

  const inkCount = async () => {
    const bytes = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory()
      const file = await (await root.getFileHandle('saved.pdf')).getFile()
      return Array.from(new Uint8Array(await file.arrayBuffer()))
    })
    const pdf = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
    return (await (await pdf.getPage(1)).getAnnotations()).length
  }

  await tool(page, 'Pencil')
  await drag(page, [0.2, 0.2], [0.6, 0.2])
  await page.keyboard.press('Control+s')
  await expect(page.getByText('Saved to saved.pdf')).toBeVisible()
  expect(await inkCount()).toBe(1)
  await saved(page)

  await page.reload()
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '1')
  await tool(page, 'Pencil')
  await drag(page, [0.2, 0.3], [0.6, 0.3])
  await page.keyboard.press('Control+s')
  await expect.poll(inkCount).toBe(2)
})

test('moves several objects as one step and resizes with the handles', async ({ page }, info) => {
  await page.getByRole('button', { name: 'Blank document' }).click()
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '0')
  await tool(page, 'Rectangle')
  await drag(page, [0.2, 0.2], [0.4, 0.3])
  await tool(page, 'Pencil')
  await drag(page, [0.2, 0.4], [0.4, 0.4])

  const positions = async (name: string) => {
    const [result] = await downloadPdf(page, info.outputPath(name))
    const rect = (subtype: string) => result.annotations.find((a) => a.subtype === subtype).rect
    return { square: rect('Square'), ink: rect('Ink') }
  }
  const x = (fraction: number) => fraction * 595.28

  await tool(page, 'Select')
  await drag(page, [0.1, 0.1], [0.6, 0.5]) // marquee around both
  await expect(page.getByRole('heading', { name: '2 objects selected' })).toBeVisible()
  // Drag the stroke between the resize handles; the rectangle follows.
  await drag(page, [0.25, 0.4], [0.45, 0.4])
  let now = await positions('moved.pdf')
  expect(Math.abs(now.square[0] - x(0.4))).toBeLessThan(5)
  expect(Math.abs(now.ink[0] - x(0.4))).toBeLessThan(5)

  await page.getByRole('button', { name: 'Undo' }).click()
  now = await positions('undone.pdf')
  expect(Math.abs(now.square[0] - x(0.2))).toBeLessThan(5)
  expect(Math.abs(now.ink[0] - x(0.2))).toBeLessThan(5)

  await click(page, 0.8, 0.8)
  await click(page, 0.2, 0.25) // the rectangle's left edge
  await drag(page, [0.4, 0.3], [0.5, 0.35]) // bottom-right handle
  now = await positions('resized.pdf')
  expect(Math.abs(now.square[2] - now.square[0] - x(0.3))).toBeLessThan(8)
})

/** One text page plus one page holding a large, noisy photograph. */
async function photoPdf(page: Page, path: string) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 2400
    canvas.height = 1800
    const context = canvas.getContext('2d')!
    const image = context.createImageData(canvas.width, canvas.height)
    for (let i = 0, seed = 1; i < image.data.length; i += 4) {
      seed = (seed * 48271) % 2147483647
      const x = (i / 4) % canvas.width
      const y = Math.floor(i / 4 / canvas.width)
      const grain = (seed % 17) - 8
      image.data.set([128 + 90 * Math.sin(x / 170) + grain, 128 + 90 * Math.cos(y / 130) + grain, 140 + grain, 255], i)
    }
    context.putImageData(image, 0, 0)
    return canvas.toDataURL('image/jpeg', 0.95)
  })
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.addPage([595, 842]).drawText('Searchable heading', { x: 60, y: 780, size: 28, font })
  doc.addPage([595, 842]).drawImage(await doc.embedJpg(dataUrl), { x: 40, y: 300, width: 500, height: 375 })
  await writeFile(path, await doc.save())
  return path
}

async function compress(page: Page, level: RegExp) {
  await page.getByRole('button', { name: 'Compress PDF' }).click()
  const dialog = page.getByRole('dialog', { name: 'Compress PDF' })
  await dialog.getByRole('radio', { name: level }).check()
  await dialog.getByRole('button', { name: 'Start compression' }).click()
  await expect(dialog.getByTestId('compress-results')).toBeVisible({ timeout: 60_000 })
  return dialog
}

async function saveCompressed(page: Page, path: string) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download compressed PDF' }).click()
  const download = await pending
  expect(download.suggestedFilename()).toBe('photo-compressed.pdf')
  await download.saveAs(path)
  const bytes = await readFile(path)
  const pdf = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
  const first = await pdf.getPage(1)
  return {
    size: bytes.length,
    pages: pdf.numPages,
    text: (await first.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' '),
    annotations: (await first.getAnnotations()).map((a) => a.subtype),
  }
}

test('compresses an uploaded and an edited PDF without changing the session', async ({ page }, info) => {
  const source = await photoPdf(page, info.outputPath('photo.pdf'))
  const sourceSize = (await readFile(source)).length
  await open(page, source)

  // An untouched document is compressed from the original file.
  const sizes: number[] = []
  for (const level of [/high quality/, /balanced/, /smallest file/]) {
    const dialog = await compress(page, level)
    await expect(dialog.getByTestId('compress-results')).toContainText('Original size')
    await expect(dialog.getByTestId('compress-results')).toContainText(/Reduction\d+\.\d%/)
    const result = await saveCompressed(page, info.outputPath(`level-${sizes.length}.pdf`))
    expect(result).toMatchObject({ pages: 2, text: 'Searchable heading' })
    sizes.push(result.size)
    await dialog.getByRole('button', { name: 'Close' }).click()
  }
  info.annotations.push({ type: 'sizes', description: `${sourceSize} -> ${sizes.join(' / ')}` })
  console.log(`Photo PDF: ${sourceSize} bytes -> low/medium/high ${sizes.join(' / ')}`)
  expect(sizes[0]).toBeLessThan(sourceSize)
  expect(sizes[1]).toBeLessThan(sizes[0])
  expect(sizes[2]).toBeLessThan(sizes[1])

  await tool(page, 'Pencil')
  await drag(page, [0.2, 0.2], [0.6, 0.2])
  const dialog = await compress(page, /balanced/)
  await expect(dialog.getByTestId('compress-results')).toContainText('Current PDF with your edits')
  await info.attach('results', { body: await page.screenshot(), contentType: 'image/png' })

  await dialog.getByRole('button', { name: 'Preview compressed PDF' }).click()
  await dialog.getByRole('button', { name: 'Next preview page' }).click()
  await expect(dialog.getByText('Page 2 of 2')).toBeVisible()
  await expect(dialog.locator('canvas[data-rendered]')).toBeVisible()
  await info.attach('preview', { body: await page.screenshot(), contentType: 'image/png' })

  const edited = await saveCompressed(page, info.outputPath('edited-compressed.pdf'))
  expect(edited).toMatchObject({ pages: 2, text: 'Searchable heading', annotations: ['Ink'] })
  await dialog.getByRole('button', { name: 'Close' }).click()

  // The session still has the editable stroke, its undo step and the full-quality export.
  await expect(layer(page)).toHaveAttribute('data-annotation-count', '1')
  await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled()
  const [full] = await downloadPdf(page, info.outputPath('full.pdf'))
  expect(full.annotations).toHaveLength(1)
  expect((await readFile(info.outputPath('full.pdf'))).length).toBeGreaterThan(edited.size)
})

test('cancels compression and reports when a file cannot be made smaller', async ({ page }, info) => {
  await open(page, await photoPdf(page, info.outputPath('photo.pdf')))
  await page.getByRole('button', { name: 'Compress PDF' }).click()
  const dialog = page.getByRole('dialog', { name: 'Compress PDF' })
  await dialog.getByRole('button', { name: 'Start compression' }).click()
  await dialog.getByRole('button', { name: 'Cancel compression' }).click()
  await expect(dialog.getByRole('button', { name: 'Start compression' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  // A file with no images, already written with object streams, has nothing left to give.
  const doc = await PDFDocument.create()
  doc.addPage()
  const path = info.outputPath('tiny.pdf')
  await writeFile(path, await doc.save())
  await open(page, path)
  const results = await compress(page, /balanced/)
  await expect(results).toContainText('did not reduce the size')
  await expect(results.getByRole('button', { name: 'Download compressed PDF' })).toHaveCount(0)
})

test('rejects invalid files', async ({ page }, info) => {
  const broken = info.outputPath('broken.pdf')
  await writeFile(broken, 'this is not a pdf')
  await page.getByTestId('file-input').setInputFiles(broken)
  await expect(page.getByText('This file is not a PDF.')).toBeVisible()

  await writeFile(broken, '%PDF-1.7\n garbage')
  await page.getByTestId('file-input').setInputFiles(broken)
  await expect(page.getByText(/damaged or uses an unsupported structure/)).toBeVisible()
  // These errors are expected.
  problems.length = 0
})

test('asks for a password and explains that encrypted files cannot be exported', async ({
  page,
}, info) => {
  const path = info.outputPath('locked.pdf')
  await writeFile(path, encryptedPdf('secret'))
  await page.getByTestId('file-input').setInputFiles(path)

  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Password').fill('wrong')
  await dialog.getByRole('button', { name: 'Open' }).click()
  await expect(dialog.getByText('Incorrect password')).toBeVisible()
  await dialog.getByLabel('Password').fill('secret')
  await dialog.getByRole('button', { name: 'Open' }).click()

  await expect(page.getByTestId('page-count')).toHaveText('of 1')
  await expect(page.getByRole('alert')).toContainText('encrypted')
  await page.getByRole('button', { name: 'Download', exact: true }).click()
  await expect(page.locator('[data-sonner-toast]')).toContainText('encrypted')

  await page.getByRole('button', { name: 'Compress PDF' }).click()
  const compressDialog = page.getByRole('dialog', { name: 'Compress PDF' })
  await expect(compressDialog).toContainText('cannot be compressed')
  await expect(compressDialog.getByRole('button', { name: 'Start compression' })).toBeDisabled()
  problems.length = 0
})
