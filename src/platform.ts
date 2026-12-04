// 和系统打交道的部分：选择文件、读写文件、解码图片、拖放。
// 在 Tauri 里走 Rust 命令；在普通浏览器里（开发调试时）退回到 <input type=file> 和下载链接。

import { L } from './i18n'
import type { ExifInfo } from './model/types'

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export interface PickedFile {
  name: string
  /** 磁盘路径（只有在 Tauri 里才有） */
  path?: string
  /** 浏览器里选中的文件 */
  file?: File
}

const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'bmp', 'gif', 'tif', 'tiff', 'jfif', 'ico']

/** 相机 RAW（解码在 Rust 端，见 src-tauri/src/raw.rs，两边列表保持一致） */
export const RAW_EXT = [
  'arw', 'srf', 'sr2', 'cr2', 'cr3', 'crw', 'nef', 'nrw', 'raf', 'orf', 'rw2', 'rwl', 'dng', 'pef', 'srw', '3fr', 'fff', 'iiq', 'mef', 'mos',
  'mrw', 'erf', 'kdc', 'dcr', 'x3f',
]

export const baseName = (p: string) => {
  const f = p.split(/[\\/]/).pop() ?? p
  const i = f.lastIndexOf('.')
  return i > 0 ? f.slice(0, i) : f
}
export const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p
const extOf = (p: string) => (p.split('.').pop() ?? '').toLowerCase()
export const isRawName = (p: string) => RAW_EXT.includes(extOf(p))
export const isLutName = (p: string) => extOf(p) === 'cube'
export const isImagePath = (p: string) => IMAGE_EXT.includes(extOf(p)) || isRawName(p)

async function core() {
  return await import('@tauri-apps/api/core')
}
async function dialog() {
  return await import('@tauri-apps/plugin-dialog')
}

function browserPick(accept: string, multiple: boolean): Promise<PickedFile[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.style.display = 'none'
    document.body.appendChild(input)
    input.onchange = () => {
      const files = Array.from(input.files ?? [])
      input.remove()
      resolve(files.map((f) => ({ name: f.name, file: f })))
    }
    input.oncancel = () => {
      input.remove()
      resolve([])
    }
    input.click()
  })
}

export async function pickImages(multiple: boolean, title: string): Promise<PickedFile[]> {
  if (!isTauri) return browserPick('image/*,.tif,.tiff', multiple)
  const { open } = await dialog()
  const res = await open({
    multiple,
    title,
    filters: [
      { name: L('照片（含 RAW）', 'Photos (incl. RAW)'), extensions: [...IMAGE_EXT, ...RAW_EXT] },
      { name: L('相机 RAW', 'Camera RAW'), extensions: RAW_EXT },
      { name: L('普通图片', 'Standard images'), extensions: IMAGE_EXT },
    ],
  })
  if (!res) return []
  const paths = Array.isArray(res) ? res : [res]
  return paths.map((p) => ({ name: fileName(p), path: p }))
}

export async function pickFile(ext: string[], title: string): Promise<PickedFile | null> {
  if (!isTauri) {
    const f = await browserPick(ext.map((e) => '.' + e).join(','), false)
    return f[0] ?? null
  }
  const { open } = await dialog()
  const res = await open({ multiple: false, title, filters: [{ name: ext.join(', ').toUpperCase(), extensions: ext }] })
  if (!res || Array.isArray(res)) return null
  return { name: fileName(res), path: res }
}

export async function pickLuts(multiple: boolean, title: string): Promise<PickedFile[]> {
  if (!isTauri) return browserPick('.cube', multiple)
  const { open } = await dialog()
  const res = await open({
    multiple,
    title,
    filters: [{ name: L('3D LUT (.cube)', '3D LUT (.cube)'), extensions: ['cube'] }],
  })
  if (!res) return []
  const paths = Array.isArray(res) ? res : [res]
  return paths.map((p) => ({ name: fileName(p), path: p }))
}

/** 选择保存位置。浏览器里返回文件名（之后用下载的方式保存） */
export async function pickSavePath(defaultName: string, ext: string, title: string): Promise<string | null> {
  if (!isTauri) return defaultName
  const { save } = await dialog()
  return await save({ defaultPath: defaultName, title, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] })
}

export async function pickDirectory(title: string): Promise<string | null> {
  if (!isTauri) return null
  const { open } = await dialog()
  const res = await open({ directory: true, multiple: false, title })
  return typeof res === 'string' ? res : null
}

export async function readBytes(f: PickedFile): Promise<Uint8Array> {
  if (f.file) return new Uint8Array(await f.file.arrayBuffer())
  const { invoke } = await core()
  const res = await invoke<ArrayBuffer>('read_file', { path: f.path })
  return new Uint8Array(res)
}

export async function readText(f: PickedFile): Promise<string> {
  return new TextDecoder().decode(await readBytes(f))
}

export async function writeBytes(path: string, data: Uint8Array): Promise<void> {
  if (!isTauri) {
    const blob = new Blob([data as BlobPart])
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = fileName(path)
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    return
  }
  const { invoke } = await core()
  await invoke('write_file', data, { headers: { path: encodeURIComponent(path) } })
}

export async function writeText(path: string, text: string) {
  await writeBytes(path, new TextEncoder().encode(text))
}

/** 16 位 TIFF：浏览器编不了，交给 Rust */
export async function writeTiff16(path: string, rgba16: Uint16Array, w: number, h: number) {
  if (!isTauri) throw new Error(L('浏览器里不能导出 16 位 TIFF', '16-bit TIFF export needs the desktop app'))
  const { invoke } = await core()
  const bytes = new Uint8Array(rgba16.buffer, rgba16.byteOffset, rgba16.byteLength)
  await invoke('write_tiff16', bytes, { headers: { path: encodeURIComponent(path), width: String(w), height: String(h) } })
}

/** 解码图片：先用 WebView 自带的解码器（会按 EXIF 方向转正、按内嵌色彩配置转换到 sRGB），不行再用 Rust 解码（TIFF 等） */
export async function decodeImage(f: PickedFile, bytes?: Uint8Array): Promise<ImageBitmap> {
  const data = bytes ?? (await readBytes(f))
  try {
    return await createImageBitmap(new Blob([data as BlobPart]), { imageOrientation: 'from-image', premultiplyAlpha: 'none' } as any)
  } catch (e) {
    if (!isTauri || !f.path) throw e
  }
  const { invoke } = await core()
  const raw = new Uint8Array(await invoke<ArrayBuffer>('decode_image', { path: f.path }))
  const dv = new DataView(raw.buffer, raw.byteOffset, 8)
  const w = dv.getUint32(0, true)
  const h = dv.getUint32(4, true)
  const px = new Uint8ClampedArray(raw.buffer, raw.byteOffset + 8, w * h * 4)
  return await createImageBitmap(new ImageData(px, w, h))
}

export interface RawImage {
  width: number
  height: number
  /** RGB 交错的半精度浮点（线性 sRGB） */
  data: Uint16Array
}

/**
 * 解码相机 RAW：Rust 端冲洗一次，按要的几个尺寸（长边上限，0 = 原尺寸）一起返回。
 * full 是原图尺寸（已按拍摄方向转正）。
 */
export async function decodeRaw(
  f: PickedFile,
  sizes: number[],
): Promise<{ full: { width: number; height: number }; images: RawImage[]; exif: ExifInfo }> {
  if (!isTauri || !f.path) throw new Error(L('RAW 需要在桌面版里打开', 'RAW files need the desktop app'))
  const { invoke } = await core()
  const buf = await invoke<ArrayBuffer>('raw_decode', { path: f.path, sizes: sizes.map((n) => Math.max(0, Math.round(n))) })
  const dv = new DataView(buf)
  const full = { width: dv.getUint32(0, true), height: dv.getUint32(4, true) }
  const count = dv.getUint32(8, true)
  let off = 12
  const images: RawImage[] = []
  for (let i = 0; i < count; i++) {
    const width = dv.getUint32(off, true)
    const height = dv.getUint32(off + 4, true)
    off += 8
    const n = width * height * 3
    // 按需拷贝一份，保证 2 字节对齐
    const data = new Uint16Array(buf.slice(off, off + n * 2))
    off += n * 2
    images.push({ width, height, data })
  }
  let exif: ExifInfo = { camera: '', lens: '', details: '' }
  if (off + 4 <= buf.byteLength) {
    const metaLen = dv.getUint32(off, true)
    off += 4
    if (metaLen > 0 && off + metaLen <= buf.byteLength) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, off, metaLen)))
        exif = {
          camera: typeof parsed?.camera === 'string' ? parsed.camera : '',
          lens: typeof parsed?.lens === 'string' ? parsed.lens : '',
          details: typeof parsed?.details === 'string' ? parsed.details : '',
        }
      } catch {}
    }
  }
  return { full, images, exif }
}

/** 拖放：Tauri 里用窗口事件（拿到磁盘路径），浏览器里用 HTML5 拖放 */
export async function listenDragDrop(handlers: {
  over: (inside: boolean) => void
  drop: (files: PickedFile[]) => void
  dropLuts?: (files: PickedFile[]) => void
}): Promise<() => void> {
  if (isTauri) {
    const { getCurrentWebview } = await import('@tauri-apps/api/webview')
    const un = await getCurrentWebview().onDragDropEvent((e) => {
      const p = e.payload
      if (p.type === 'enter' || p.type === 'over') handlers.over(true)
      else if (p.type === 'leave') handlers.over(false)
      else if (p.type === 'drop') {
        handlers.over(false)
        const imgs = p.paths.filter(isImagePath).map((path) => ({ name: fileName(path), path }))
        const luts = p.paths.filter(isLutName).map((path) => ({ name: fileName(path), path }))
        if (imgs.length) handlers.drop(imgs)
        if (luts.length) handlers.dropLuts?.(luts)
      }
    })
    return un
  }
  let depth = 0
  const enter = (e: DragEvent) => {
    e.preventDefault()
    depth++
    handlers.over(true)
  }
  const over = (e: DragEvent) => e.preventDefault()
  const leave = () => {
    depth = Math.max(0, depth - 1)
    if (depth === 0) handlers.over(false)
  }
  const drop = (e: DragEvent) => {
    e.preventDefault()
    depth = 0
    handlers.over(false)
    const all = Array.from(e.dataTransfer?.files ?? [])
    const imgs = all.filter((f) => f.type.startsWith('image/') || isImagePath(f.name))
    const luts = all.filter((f) => isLutName(f.name))
    if (imgs.length) handlers.drop(imgs.map((f) => ({ name: f.name, file: f })))
    if (luts.length) handlers.dropLuts?.(luts.map((f) => ({ name: f.name, file: f })))
  }
  window.addEventListener('dragenter', enter)
  window.addEventListener('dragover', over)
  window.addEventListener('dragleave', leave)
  window.addEventListener('drop', drop)
  return () => {
    window.removeEventListener('dragenter', enter)
    window.removeEventListener('dragover', over)
    window.removeEventListener('dragleave', leave)
    window.removeEventListener('drop', drop)
  }
}

// MARK: 托管胶片 LUT 库（Tauri 走应用数据目录，浏览器走 IndexedDB）

export interface StoredLutEntry {
  id: string
  name: string
  size: number
  fileName: string
  createdAt: number
  isFavorite: boolean
}

const IDB_NAME = 'lumen_user_luts'
const IDB_STORE = 'luts'

function openLutDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE, { keyPath: 'id' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export const lutStore = {
  async list(): Promise<StoredLutEntry[]> {
    if (isTauri) {
      const { invoke } = await core()
      return await invoke<StoredLutEntry[]>('lut_list')
    }
    const db = await openLutDB()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly')
      const req = tx.objectStore(IDB_STORE).getAll()
      req.onsuccess = () => {
        const items: StoredLutEntry[] = (req.result as Array<StoredLutEntry & { content: string }>).map((rec) => ({
          id: rec.id,
          name: rec.name,
          size: rec.size,
          fileName: rec.fileName,
          createdAt: rec.createdAt,
          isFavorite: Boolean(rec.isFavorite),
        }))
        items.sort((a, b) => a.createdAt - b.createdAt)
        resolve(items)
      }
      req.onerror = () => reject(req.error)
    })
  },
  async save(name: string, size: number, fileName: string, content: string): Promise<StoredLutEntry> {
    if (isTauri) {
      const { invoke } = await core()
      return await invoke<StoredLutEntry>('lut_save', { name, size, fileName, content })
    }
    const id = `${fileName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 28) || 'lut'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const entry: StoredLutEntry = { id, name: name.trim(), size, fileName, createdAt: Date.now(), isFavorite: false }
    const db = await openLutDB()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      tx.objectStore(IDB_STORE).put({ ...entry, content })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    return entry
  },
  async read(id: string): Promise<string> {
    if (isTauri) {
      const { invoke } = await core()
      return await invoke<string>('lut_read', { id })
    }
    const db = await openLutDB()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly')
      const req = tx.objectStore(IDB_STORE).get(id)
      req.onsuccess = () => (req.result?.content ? resolve(req.result.content) : reject(new Error('LUT not found')))
      req.onerror = () => reject(req.error)
    })
  },
  async rename(id: string, name: string): Promise<StoredLutEntry> {
    if (isTauri) {
      const { invoke } = await core()
      return await invoke<StoredLutEntry>('lut_rename', { id, name })
    }
    const db = await openLutDB()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      const store = tx.objectStore(IDB_STORE)
      const getReq = store.get(id)
      getReq.onsuccess = () => {
        const rec = getReq.result
        if (!rec) return reject(new Error('LUT not found'))
        rec.name = name.trim()
        store.put(rec)
        const meta: StoredLutEntry = {
          id: rec.id,
          name: rec.name,
          size: rec.size,
          fileName: rec.fileName,
          createdAt: rec.createdAt,
          isFavorite: Boolean(rec.isFavorite),
        }
        tx.oncomplete = () => resolve(meta)
      }
      getReq.onerror = () => reject(getReq.error)
    })
  },
  async remove(id: string): Promise<void> {
    if (isTauri) {
      const { invoke } = await core()
      await invoke('lut_delete', { id })
      return
    }
    const db = await openLutDB()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      tx.objectStore(IDB_STORE).delete(id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  },
  async toggleFavorite(id: string): Promise<StoredLutEntry> {
    if (isTauri) {
      const { invoke } = await core()
      return await invoke<StoredLutEntry>('lut_toggle_favorite', { id })
    }
    const db = await openLutDB()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      const store = tx.objectStore(IDB_STORE)
      const getReq = store.get(id)
      getReq.onsuccess = () => {
        const rec = getReq.result
        if (!rec) return reject(new Error('LUT not found'))
        rec.isFavorite = !rec.isFavorite
        store.put(rec)
        const meta: StoredLutEntry = {
          id: rec.id,
          name: rec.name,
          size: rec.size,
          fileName: rec.fileName,
          createdAt: rec.createdAt,
          isFavorite: Boolean(rec.isFavorite),
        }
        tx.oncomplete = () => resolve(meta)
      }
      getReq.onerror = () => reject(getReq.error)
    })
  },
  async exportFavorites(destDir: string): Promise<string[]> {
    if (isTauri) {
      const { invoke } = await core()
      return await invoke<string[]>('lut_export_favorites', { destDir })
    }
    const db = await openLutDB()
    const recs = await new Promise<Array<StoredLutEntry & { content: string }>>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly')
      const req = tx.objectStore(IDB_STORE).getAll()
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const favs = recs.filter((r) => Boolean(r.isFavorite) && typeof r.content === 'string')
    const used = new Set<string>()
    const exported: string[] = []
    for (const r of favs) {
      let base = (r.name || 'LUT').trim().replace(/[\\/:*?"<>|]/g, '-').replace(/\.cube$/i, '').replace(/[. ]+$/, '') || 'LUT'
      let cand = `${base}.cube`
      let n = 2
      while (used.has(cand.toLowerCase())) {
        cand = `${base} (${n++}).cube`
      }
      used.add(cand.toLowerCase())
      await writeText(cand, r.content)
      exported.push(cand)
    }
    return exported
  },
  async openDir(): Promise<string | null> {
    if (!isTauri) return null
    const { invoke } = await core()
    return await invoke<string>('lut_open_dir')
  },
}

// MARK: 窗口

export async function windowControl(action: 'minimize' | 'toggleMaximize' | 'close') {
  if (!isTauri) return
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  const w = getCurrentWindow()
  if (action === 'minimize') await w.minimize()
  else if (action === 'toggleMaximize') await w.toggleMaximize()
  else await w.close()
}

export async function onMaximizedChange(cb: (max: boolean) => void): Promise<() => void> {
  if (!isTauri) return () => {}
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  const w = getCurrentWindow()
  cb(await w.isMaximized())
  return await w.onResized(async () => cb(await w.isMaximized()))
}

export async function startDragging() {
  if (!isTauri) return
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  await getCurrentWindow().startDragging()
}
