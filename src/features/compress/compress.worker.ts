/** Runs the engine off the main thread. Cancelling is done by terminating the worker. */
import { compressPdf } from './compressPdf'
import type { WorkerRequest, WorkerResponse } from './levels'
import { decodeJpeg, encodeJpeg } from './raster'

const send = (message: WorkerResponse, transfer: Transferable[] = []) =>
  self.postMessage(message, { transfer })

/** Loads both WebAssembly codecs up front, so a failure is not mistaken for bad images. */
async function loadCodecs() {
  try {
    await decodeJpeg(await encodeJpeg({ data: new Uint8Array(1), width: 1, height: 1, channels: 1 }, 50), 1)
  } catch (error) {
    throw new Error('The image compression engine could not be loaded. Reload the page and try again.', {
      cause: error,
    })
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { bytes, level } = event.data
  try {
    await loadCodecs()
    const result = await compressPdf(bytes, level, (progress) => send({ type: 'progress', progress }))
    send({ type: 'done', ...result }, [result.bytes.buffer as ArrayBuffer])
  } catch (error) {
    console.warn(error)
    const outOfMemory = error instanceof RangeError || /out of memory|allocation/i.test(String(error))
    send({
      type: 'error',
      message: outOfMemory
        ? 'There is not enough memory to compress this PDF. Close other tabs and try again.'
        : error instanceof Error
          ? error.message
          : 'The compression engine failed.',
    })
  }
}
