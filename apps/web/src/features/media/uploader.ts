import type { Asset } from '@frameloom/schema'
import { createAssetUpload } from '@/server/assets'

/** Upload a probed file to R2 in parts (resumable on the server side). */
export async function uploadAsset(
  file: Blob,
  asset: Asset,
  opts: { projectId: string | null; thumbnail: string | null; onProgress?: (p: number) => void },
) {
  const res = await createAssetUpload({
    data: {
      id: asset.id,
      projectId: opts.projectId,
      kind: asset.kind,
      name: asset.name,
      mime: asset.mime,
      size: asset.size,
      durationUs: asset.duration,
      width: asset.width,
      height: asset.height,
      hasAudio: asset.hasAudio,
      hasVideo: asset.hasVideo,
      thumbnail: opts.thumbnail && opts.thumbnail.length < 80_000 ? opts.thumbnail : null,
    },
  })
  if (res.status === 'ready') {
    opts.onProgress?.(1)
    return
  }
  const parts: { partNumber: number; etag: string }[] = []
  const total = Math.max(1, Math.ceil(file.size / res.partSize))
  for (let i = 0; i < total; i++) {
    const chunk = file.slice(i * res.partSize, (i + 1) * res.partSize)
    const r = await fetch(`/api/media/${asset.id}?uploadId=${encodeURIComponent(res.uploadId!)}&part=${i + 1}`, {
      method: 'PUT',
      body: chunk,
    })
    if (!r.ok) throw new Error(`Upload failed (${r.status})`)
    parts.push(await r.json())
    opts.onProgress?.((i + 1) / total)
  }
  const done = await fetch(`/api/media/${asset.id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uploadId: res.uploadId, parts }),
  })
  if (!done.ok) throw new Error(`Upload failed (${done.status})`)
}

export async function blobToDataUrl(blob: Blob | null) {
  if (!blob) return null
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

/** Probe a file in the browser and upload it into the workspace library (no project). Returns the asset id. */
export async function uploadToLibrary(file: File, onProgress?: (p: number) => void) {
  const { newId } = await import('@frameloom/engine')
  const { assetFromProbe, probeFile } = await import('@frameloom/engine/browser')
  const id = newId('ast')
  const probe = await probeFile(file)
  const asset = assetFromProbe(id, file.name, probe)
  await uploadAsset(file, asset, { projectId: null, thumbnail: await blobToDataUrl(probe.thumbnail), onProgress })
  return asset
}

export async function dataUrlToFile(dataUrl: string, name: string) {
  const blob = await (await fetch(dataUrl)).blob()
  return new File([blob], name, { type: blob.type })
}
