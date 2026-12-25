/** Writing files to disk: browser download, File System Access API and printing. */

import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

const PDF_TYPE = { description: 'PDF document', accept: { 'application/pdf': ['.pdf' as const] } }

interface FilePickerWindow {
  showOpenFilePicker?: (options: object) => Promise<FileSystemFileHandle[]>
  showSaveFilePicker?: (options: object) => Promise<FileSystemFileHandle>
}

export const pickers = () => globalThis as unknown as FilePickerWindow

export const isAbort = (error: unknown) =>
  error instanceof DOMException && error.name === 'AbortError'

export const pdfFileName = (name: string) => `${name.replace(/\.pdf$/i, '') || 'document'}.pdf`

export async function pickPdfToOpen(): Promise<FileSystemFileHandle | null> {
  try {
    const [handle] = await pickers().showOpenFilePicker!({ types: [PDF_TYPE] })
    return handle
  } catch (error) {
    if (isAbort(error)) return null
    throw error
  }
}

export async function pickSaveTarget(name: string): Promise<FileSystemFileHandle | null> {
  try {
    return await pickers().showSaveFilePicker!({
      suggestedName: pdfFileName(name),
      types: [PDF_TYPE],
    })
  } catch (error) {
    if (isAbort(error)) return null
    throw error
  }
}

export async function ensureWritable(handle: FileSystemFileHandle): Promise<boolean> {
  const permissions = handle as FileSystemFileHandle & {
    queryPermission?: (options: object) => Promise<PermissionState>
    requestPermission?: (options: object) => Promise<PermissionState>
  }
  const options = { mode: 'readwrite' }
  if (!permissions.queryPermission) return true
  if ((await permissions.queryPermission(options)) === 'granted') return true
  return (await permissions.requestPermission?.(options)) === 'granted'
}

/** The target is only replaced once the whole file has been written. */
export async function writeToHandle(handle: FileSystemFileHandle, bytes: Uint8Array) {
  const writable = await handle.createWritable()
  try {
    await writable.write(bytes as Uint8Array<ArrayBuffer>)
    await writable.close()
  } catch (error) {
    await writable.abort().catch(() => undefined)
    throw error
  }
}

const pdfBlob = (bytes: Uint8Array) =>
  new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })

function downloadInBrowser(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(pdfBlob(bytes))
  const link = document.createElement('a')
  link.href = url
  link.download = pdfFileName(name)
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

/** Android WebViews do not provide a reliable browser download folder for blob URLs. */
export async function downloadPdf(bytes: Uint8Array, name: string) {
  if (!Capacitor.isNativePlatform()) {
    downloadInBrowser(bytes, name)
    return
  }

  const fileName = pdfFileName(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
  const path = `exports/${Date.now()}-${fileName}`
  const { uri } = await Filesystem.writeFile({
    path,
    data: bytesToBase64(bytes),
    directory: Directory.Cache,
    recursive: true,
  })
  try {
    await Share.share({
      title: fileName,
      dialogTitle: 'Save or share PDF',
      url: uri,
    })
  } finally {
    await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined)
  }
}

let printFrame: HTMLIFrameElement | null = null

export function printPdf(bytes: Uint8Array) {
  if (printFrame) {
    URL.revokeObjectURL(printFrame.src)
    printFrame.remove()
  }
  const frame = document.createElement('iframe')
  frame.dataset.testid = 'print-frame'
  frame.title = 'Print preview'
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'
  frame.onload = () => {
    try {
      frame.contentWindow?.focus()
      frame.contentWindow?.print()
    } catch (error) {
      // Some browsers do not allow scripting their PDF viewer: open it for manual printing.
      console.warn(error)
      window.open(frame.src, '_blank')
    }
  }
  frame.src = URL.createObjectURL(pdfBlob(bytes))
  document.body.append(frame)
  printFrame = frame
}
