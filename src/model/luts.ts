import { useSyncExternalStore } from 'react'
import { CubeLUT, parseCube } from '../engine/colormath'
import * as P from '../platform'

export const USER_LUT_PREFIX = 'lumen-lut://'

export const userLutPath = (id: string) => `${USER_LUT_PREFIX}${id}`

export const userLutIdFromPath = (path: string | null | undefined): string | null =>
  path && path.startsWith(USER_LUT_PREFIX) ? path.slice(USER_LUT_PREFIX.length) : null

export type UserLutEntry = P.StoredLutEntry

export interface LutImportResult {
  imported: UserLutEntry[]
  failed: { name: string; reason: string }[]
}

class LutLibrary {
  private entries: UserLutEntry[] = []
  private loaded = false
  private loading: Promise<UserLutEntry[]> | null = null
  private listeners = new Set<() => void>()

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getSnapshot = () => this.entries

  private emit() {
    this.listeners.forEach((l) => l())
  }

  async ensureLoaded(): Promise<UserLutEntry[]> {
    if (this.loaded) return this.entries
    return this.refresh()
  }

  async refresh(): Promise<UserLutEntry[]> {
    if (this.loading) return this.loading
    this.loading = (async () => {
      try {
        this.entries = await P.lutStore.list()
        this.loaded = true
        this.emit()
      } catch (e) {
        console.error(e)
      } finally {
        this.loading = null
      }
      return this.entries
    })()
    return this.loading
  }

  find(id: string): UserLutEntry | undefined {
    return this.entries.find((e) => e.id === id)
  }

  async loadCube(id: string): Promise<CubeLUT> {
    const text = await P.lutStore.read(id)
    return parseCube(text)
  }

  async importFiles(files: P.PickedFile[]): Promise<{ result: LutImportResult; cubes: Map<string, CubeLUT> }> {
    await this.ensureLoaded()
    const imported: UserLutEntry[] = []
    const failed: { name: string; reason: string }[] = []
    const cubes = new Map<string, CubeLUT>()

    for (const f of files) {
      try {
        const text = await P.readText(f)
        const cube = parseCube(text)
        const name = P.baseName(f.name) || cube.title || 'LUT'
        const entry = await P.lutStore.save(name, cube.size, f.name, text)
        this.entries = [...this.entries, entry]
        imported.push(entry)
        cubes.set(userLutPath(entry.id), cube)
      } catch (e: any) {
        failed.push({ name: f.name, reason: String(e?.message ?? e) })
      }
    }

    if (imported.length) this.emit()
    return { result: { imported, failed }, cubes }
  }

  async rename(id: string, name: string): Promise<UserLutEntry | null> {
    const trimmed = name.trim()
    if (!trimmed) return null
    const updated = await P.lutStore.rename(id, trimmed)
    this.entries = this.entries.map((e) => (e.id === id ? updated : e))
    this.emit()
    return updated
  }

  async remove(id: string): Promise<void> {
    await P.lutStore.remove(id)
    this.entries = this.entries.filter((e) => e.id !== id)
    this.emit()
  }

  async toggleFavorite(id: string): Promise<UserLutEntry | null> {
    const updated = await P.lutStore.toggleFavorite(id)
    this.entries = this.entries.map((e) => (e.id === id ? updated : e))
    this.emit()
    return updated
  }

  async exportFavorites(destDir: string): Promise<string[]> {
    return await P.lutStore.exportFavorites(destDir)
  }

  async openDir(): Promise<string | null> {
    return await P.lutStore.openDir()
  }
}

export const lutLibrary = new LutLibrary()

export function useUserLuts(): UserLutEntry[] {
  return useSyncExternalStore(lutLibrary.subscribe, lutLibrary.getSnapshot)
}
