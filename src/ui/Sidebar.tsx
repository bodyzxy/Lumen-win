import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { spring, springTransition } from '../anim'
import { helpEntry } from '../help/help'
import { L } from '../i18n'
import { doc, useDoc } from '../model/doc'
import { lutLibrary, UserLutEntry, userLutPath, useUserLuts } from '../model/luts'
import { builtInPresets, BuiltInPreset } from '../model/presets'
import * as P from '../platform'
import { AdjustmentLayer, allKinds, blendModeTitle, kindEnglish, kindTitle, LayerKind, maskIsActive } from '../model/types'
import { Bitmap } from './Bitmap'
import { Icon, kindSymbol } from './icons'
import { BareIcon, HelpBadge, MicroLabel } from './kit'
import { AnimatedList, FocusSwap, Presence, fx } from './motion'
import { openMenu, Popover } from './overlays'

const ROW_H = 30
const LOOKS_EXPANDED_KEY = 'lumen.sidebar.looksExpanded'
const LUT_VIEW_KEY = 'lumen.sidebar.lutView'
const LUT_FAV_ONLY_KEY = 'lumen.sidebar.lutFavoritesOnly'

export function Sidebar() {
  const layers = useDoc((d) => d.state.layers)
  const hasImage = useDoc((d) => d.hasImage)
  const selected = useDoc((d) => d.selectedLayerID)
  const [showPalette, setShowPalette] = useState(false)
  const [looksExpanded, setLooksExpanded] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(LOOKS_EXPANDED_KEY)
      return saved == null ? true : saved === '1'
    } catch {
      return true
    }
  })
  const toggleLooks = () => {
    const next = !looksExpanded
    setLooksExpanded(next)
    try {
      localStorage.setItem(LOOKS_EXPANDED_KEY, next ? '1' : '0')
    } catch {}
  }
  const plusRef = useRef<HTMLButtonElement>(null)
  const display = useMemo(() => [...layers].reverse(), [layers])

  // 拖动排序
  const [drag, setDrag] = useState<{ id: string; dy: number } | null>(null)
  const dragInfo = useRef<{ id: string; startY: number; grab: number; active: boolean; pointer: number } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const onRowPointerDown = (e: React.PointerEvent, layer: AdjustmentLayer) => {
    if (e.button !== 0) return
    const row = (e.currentTarget as HTMLElement).getBoundingClientRect()
    dragInfo.current = { id: layer.id, startY: e.clientY, grab: e.clientY - row.top, active: false, pointer: e.pointerId }
  }
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = dragInfo.current
      if (!d || !listRef.current) return
      if (!d.active) {
        if (Math.abs(e.clientY - d.startY) < 4) return
        d.active = true
      }
      const list = listRef.current.getBoundingClientRect()
      const disp = [...doc.state.layers].reverse()
      const from = disp.findIndex((l) => l.id === d.id)
      if (from < 0) return
      const y = e.clientY - list.top - d.grab
      const to = Math.max(0, Math.min(disp.length - 1, Math.round(y / ROW_H)))
      if (to !== from) doc.reorderDisplay(from, to)
      setDrag({ id: d.id, dy: y - to * ROW_H })
    }
    const up = () => {
      if (dragInfo.current?.active) setDrag(null)
      dragInfo.current = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [])

  const select = (id: string | null) => doc.selectLayer(id)

  return (
    <div className="scroll-y" style={{ height: '100%', padding: '0 10px 16px 10px' }}>
      <SectionHeader>
        <span>{L('图层', 'Layers')}</span>
        <HelpBadge k="layers" />
        <span style={{ flex: 1 }} />
        {selected != null && (
          <button
            onClick={() => select(null)}
            data-help={L('回到完整基础调整视图', 'Focus Basic adjustments')}
            style={{
              fontSize: 10.5, fontWeight: 500, color: 'var(--text3)',
              padding: '2px 6px', borderRadius: 4, background: 'var(--wash)',
            }}
          >
            {L('基础', 'Basic')}
          </button>
        )}
        <BareIcon
          icon="plus"
          size={22}
          iconSize={11}
          iconWeight="medium"
          buttonRef={plusRef}
          disabled={!hasImage}
          onClick={() => setShowPalette(true)}
          help={hasImage ? L('添加调整图层', 'Add adjustment layer') : L('先打开一张照片', 'Open a photo first')}
        />
      </SectionHeader>
      <Popover anchor={plusRef} open={showPalette} onClose={() => setShowPalette(false)} edge="right">
        <AdjustmentPalette
          onPick={(k) => {
            setShowPalette(false)
            doc.addLayer(k)
          }}
        />
      </Popover>

      <Presence show={layers.length === 0} enter={fx.focusPullIn} exit={fx.focusPullOut} initial={false}>
        <div style={{ fontSize: 11.5, color: 'var(--text3)', padding: '4px 10px 6px 10px' }}>{L('还没有调整图层', 'No adjustment layers yet')}</div>
      </Presence>
      <div ref={listRef}>
        <AnimatedList
          items={display}
          keyOf={(l) => l.id}
          enter={fx.focusPullIn}
          exit={fx.focusPullOut}
          spring={spring(0.45, 0.82)}
          moveSpring={spring(0.4, 0.85)}
          render={(l) => (
            <div
              onPointerDown={(e) => onRowPointerDown(e, l)}
              style={
                drag?.id === l.id
                  ? { transform: `translateY(${drag.dy}px)`, position: 'relative', zIndex: 2, boxShadow: '0 4px 14px rgba(0,0,0,0.1)', borderRadius: 6, background: 'var(--sidebar)' }
                  : undefined
              }
            >
              <LayerRow layer={l} selected={selected === l.id} onSelect={() => select(l.id)} />
            </div>
          )}
        />
      </div>

      {/* 没有照片时不显示风格（缩略图是用你的照片生成的） */}
      <Presence show={hasImage} enter={fx.focusPullIn} exit={fx.focusPullOut} spring={spring(0.5, 0.86)}>
        <SectionHeader onClick={toggleLooks}>
          <Icon name={looksExpanded ? 'chevron.down' : 'chevron.right'} size={10.5} style={{ color: 'var(--text3)' }} />
          <span>{L('风格', 'Looks')}</span>
          <span style={{ flex: 1 }} />
        </SectionHeader>
        {looksExpanded && <PresetGrid />}
      </Presence>

      <UserLutSection hasImage={hasImage} />
    </div>
  )
}

function SectionHeader({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', gap: 6, height: 28, padding: '10px 10px 0 10px',
        boxSizing: 'content-box', fontSize: 11, fontWeight: 600, color: 'var(--text3)',
        cursor: onClick ? 'pointer' : undefined,
      }}
    >
      {children}
    </div>
  )
}

function RowShell({ selected, onSelect, children, onContextMenu }: { selected: boolean; onSelect: () => void; children: React.ReactNode; onContextMenu?: (e: React.MouseEvent) => void }) {
  const [hover, setHover] = useState(false)
  return (
    <div
      onClick={onSelect}
      onContextMenu={onContextMenu}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        height: ROW_H, display: 'flex', alignItems: 'center', gap: 9, padding: '0 8px 0 10px', borderRadius: 6,
        background: selected ? 'rgba(0,0,0,0.085)' : hover ? 'rgba(0,0,0,0.035)' : 'transparent',
        transition: 'background-color 0.15s ease-out',
      }}
      data-hover={hover ? '1' : undefined}
    >
      {children}
    </div>
  )
}

function LayerRow({ layer, selected, onSelect }: { layer: AdjustmentLayer; selected: boolean; onSelect: () => void }) {
  const [hover, setHover] = useState(false)
  return (
    <div onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <RowShell
        selected={selected}
        onSelect={onSelect}
        onContextMenu={(e) => {
          e.preventDefault()
          openMenu([
            { label: L('复制图层', 'Duplicate Layer'), action: () => doc.duplicateLayer(layer.id) },
            { label: L('上移一层', 'Move Up'), action: () => doc.moveLayer(layer.id, true) },
            { label: L('下移一层', 'Move Down'), action: () => doc.moveLayer(layer.id, false) },
            { label: layer.visible ? L('隐藏', 'Hide') : L('显示', 'Show'), action: () => doc.toggleVisible(layer.id) },
            'sep',
            { label: L('删除图层', 'Delete Layer'), destructive: true, action: () => doc.deleteLayer(layer.id) },
          ], e.clientX, e.clientY)
        }}
      >
        <span style={{ width: 18, display: 'grid', placeItems: 'center', color: layer.visible ? 'var(--text2)' : 'var(--text3)' }}>
          <Icon name={kindSymbol[layer.kind]} size={12} />
        </span>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <span
            style={{
              fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              color: layer.visible ? 'var(--text)' : 'var(--text3)',
              textDecoration: layer.visible ? 'none' : 'line-through',
              textDecorationColor: 'var(--text3)',
            }}
          >
            {layer.name}
          </span>
          {(layer.opacity < 100 || layer.blendMode !== 'normal' || maskIsActive(layer.mask)) && (
            <span className="mono" style={{ fontSize: 10, color: 'var(--text3)', lineHeight: 1, display: 'flex', gap: 5, alignItems: 'center' }}>
              {maskIsActive(layer.mask) && <Icon name={layer.mask.kind === 'brush' ? 'paintbrush' : 'circle.lefthalf.filled'} size={9} />}
              {layer.blendMode !== 'normal' && <span>{blendModeTitle(layer.blendMode)}</span>}
              {layer.opacity < 100 && <span>{Math.floor(layer.opacity)}%</span>}
            </span>
          )}
        </div>
        <span style={{ opacity: hover || !layer.visible ? 1 : 0, transition: 'opacity 0.2s ease-out' }} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
          <BareIcon icon={layer.visible ? 'eye' : 'eye.slash'} size={20} iconSize={10.5} onClick={() => doc.toggleVisible(layer.id)} />
        </span>
      </RowShell>
    </div>
  )
}

// MARK: - 风格缩略图：直接在当前照片上预览每种风格

function PresetGrid() {
  const thumbs = useDoc((d) => d.presetThumbnails)
  const presets = useMemo(() => builtInPresets(), [])
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '10px 8px', padding: '6px 8px 10px 8px' }}>
      {presets.map((p) => (
        <PresetTile key={p.key} preset={p} image={thumbs[p.key] ?? null} />
      ))}
    </div>
  )
}

function PresetTile({ preset, image }: { preset: BuiltInPreset; image: ImageBitmap | null }) {
  const [hover, setHover] = useState(false)
  return (
    <button
      onClick={() => doc.applyBuiltInPreset(builtInPresets().find((p) => p.key === preset.key)!)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      data-help={preset.subtitle}
      style={{ display: 'flex', flexDirection: 'column', gap: 5, alignItems: 'stretch', width: '100%', minWidth: 0 }}
    >
      <div
        style={{
          position: 'relative', width: '100%', height: 48, background: 'var(--wash-strong)', overflow: 'hidden',
          boxShadow: `inset 0 0 0 0.5px rgba(0,0,0,0.06), 0 4px 8px rgba(0,0,0,${hover ? 0.14 : 0})`,
          transform: `scale(${hover ? 1.035 : 1})`,
          transition: springTransition(['transform', 'box-shadow'], spring(0.3, 0.75)),
        }}
      >
        <Presence show={!!image} enter={fx.opacity} spring={spring(0.5, 1)} style={{ position: 'absolute', inset: 0 }}>
          {image && <Bitmap image={image} fit="cover" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', minWidth: 0, minHeight: 0 }} />}
        </Presence>
        <span style={{ position: 'absolute', inset: 0, boxShadow: 'inset 0 0 0 0.5px rgba(0,0,0,0.06)' }} />
      </div>
      <span style={{ fontSize: 11, textAlign: 'left', color: hover ? 'var(--text)' : 'var(--text2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', transition: 'color 0.2s' }}>
        {preset.name}
      </span>
    </button>
  )
}

// MARK: - 用户胶片 LUT 库（支持导入 .cube 并生成实时缩略图 / 紧凑列表切换）

function UserLutSection({ hasImage }: { hasImage: boolean }) {
  const luts = useUserLuts()
  const thumbs = useDoc((d) => d.presetThumbnails)
  const activeLutId = useDoc((d) => d.activeUserLutId)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [lutView, setLutView] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem(LUT_VIEW_KEY) === 'list' ? 'list' : 'grid'
    } catch {
      return 'grid'
    }
  })
  const [favoritesOnly, setFavoritesOnly] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LUT_FAV_ONLY_KEY) === '1'
    } catch {
      return false
    }
  })

  const toggleView = () => {
    const next = lutView === 'grid' ? 'list' : 'grid'
    setLutView(next)
    try {
      localStorage.setItem(LUT_VIEW_KEY, next)
    } catch {}
  }

  const toggleFavoritesOnly = () => {
    const next = !favoritesOnly
    setFavoritesOnly(next)
    try {
      localStorage.setItem(LUT_FAV_ONLY_KEY, next ? '1' : '0')
    } catch {}
  }

  useEffect(() => {
    if (!P.isTauri) return
    const onFocus = () => void doc.refreshLutLibrary()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const hasFavorites = luts.some((e) => e.isFavorite)
  const shownLuts = favoritesOnly ? luts.filter((e) => e.isFavorite) : luts

  return (
    <div>
      <SectionHeader>
        <span>{L('胶片 LUT', 'Film LUTs')}</span>
        <HelpBadge k="filmLuts" />
        <span style={{ flex: 1 }} />
        {luts.length > 0 && (
          <>
            <BareIcon
              icon={favoritesOnly ? 'star.fill' : 'star'}
              size={22}
              iconSize={11}
              iconWeight="light"
              active={favoritesOnly}
              onClick={toggleFavoritesOnly}
              help={favoritesOnly ? L('显示全部胶片 LUT', 'Show all film LUTs') : L('仅看收藏的胶片 LUT', 'Show favorite film LUTs only')}
            />
            <BareIcon
              icon="square.and.arrow.up"
              size={22}
              iconSize={11}
              iconWeight="light"
              disabled={!hasFavorites}
              onClick={() => void doc.exportFavoriteLuts()}
              help={hasFavorites ? L('批量导出收藏的 .cube LUT…', 'Export favorite .cube LUTs…') : L('先给常用的 LUT 点亮星标收藏', 'Star favorite LUTs first to export')}
            />
          </>
        )}
        <BareIcon
          icon={lutView === 'grid' ? 'list.bullet' : 'square.grid.2x2'}
          size={22}
          iconSize={11}
          iconWeight="light"
          onClick={toggleView}
          help={lutView === 'grid' ? L('切换为紧凑列表', 'Switch to compact list') : L('切换为缩略图网格', 'Switch to thumbnail grid')}
        />
        {P.isTauri && (
          <BareIcon
            icon="folder"
            size={22}
            iconSize={11}
            iconWeight="light"
            onClick={() => void lutLibrary.openDir()}
            help={L('打开 LUT 文件夹（可直接放入 .cube）', 'Open LUTs folder')}
          />
        )}
        <BareIcon
          icon="plus"
          size={22}
          iconSize={11}
          iconWeight="medium"
          onClick={() => void doc.importLuts()}
          help={L('导入 .cube 胶片 LUT（可多选，也支持直接拖入窗口）', 'Import .cube film LUTs (or drag & drop into window)')}
        />
      </SectionHeader>
      {luts.length === 0 ? (
        <button
          onClick={() => void doc.importLuts()}
          style={{
            width: 'calc(100% - 16px)', margin: '6px 8px 10px 8px', padding: '10px 10px',
            borderRadius: 6, border: '0.5px dashed var(--line-strong)',
            fontSize: 11, color: 'var(--text3)', textAlign: 'left', lineHeight: 1.45,
            transition: 'border-color 0.15s, color 0.15s',
          }}
        >
          {L('点击或拖入 .cube 文件添加胶片 LUT（如 Classic Neg、Portra 400）', 'Click or drop .cube files to add film LUTs (e.g. Classic Neg, Portra 400)')}
        </button>
      ) : shownLuts.length === 0 ? (
        <button
          onClick={toggleFavoritesOnly}
          style={{
            width: 'calc(100% - 16px)', margin: '6px 8px 10px 8px', padding: '10px 10px',
            borderRadius: 6, border: '0.5px dashed var(--line)',
            fontSize: 11, color: 'var(--text3)', textAlign: 'left', lineHeight: 1.45,
          }}
        >
          {L('暂无收藏的 LUT，点击此处显示全部并点亮右上角星标。', 'No favorite LUTs yet — click here to show all and star your favorites.')}
        </button>
      ) : hasImage && lutView === 'grid' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '10px 8px', padding: '6px 8px 10px 8px' }}>
          {shownLuts.map((entry) => (
            <UserLutTile
              key={entry.id}
              entry={entry}
              image={thumbs[userLutPath(entry.id)] ?? null}
              active={activeLutId === entry.id}
              renaming={renamingId === entry.id}
              onStartRename={() => setRenamingId(entry.id)}
              onEndRename={() => setRenamingId(null)}
            />
          ))}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1, padding: '4px 0 8px 0' }}>
          {shownLuts.map((entry) => (
            <UserLutCompactRow
              key={entry.id}
              entry={entry}
              hasImage={hasImage}
              active={activeLutId === entry.id}
              renaming={renamingId === entry.id}
              onStartRename={() => setRenamingId(entry.id)}
              onEndRename={() => setRenamingId(null)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function UserLutTile({
  entry, image, active, renaming, onStartRename, onEndRename,
}: {
  entry: UserLutEntry
  image: ImageBitmap | null
  active: boolean
  renaming: boolean
  onStartRename: () => void
  onEndRename: () => void
}) {
  const [hover, setHover] = useState(false)
  const [draft, setDraft] = useState(entry.name)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (renaming) {
      setDraft(entry.name)
      setTimeout(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      }, 20)
    }
  }, [renaming, entry.name])

  const commitRename = () => {
    const next = draft.trim()
    onEndRename()
    if (next && next !== entry.name) void doc.renameUserLut(entry, next)
  }

  const showStar = entry.isFavorite || hover

  return (
    <div
      style={{ display: 'flex', flexDirection: 'column', gap: 5, alignItems: 'stretch', minWidth: 0 }}
      onContextMenu={(e) => {
        e.preventDefault()
        openMenu([
          { label: L('套用（保留基础调整）', 'Apply (Keep Basic)'), action: () => void doc.applyUserLut(entry, 'layer') },
          { label: L('重置并套用', 'Reset & Apply'), action: () => void doc.applyUserLut(entry, 'resetAll') },
          'sep',
          { label: entry.isFavorite ? L('取消收藏', 'Unfavorite') : L('收藏', 'Favorite'), action: () => void doc.toggleUserLutFavorite(entry) },
          { label: L('重命名', 'Rename'), action: onStartRename },
          { label: L('删除', 'Delete'), destructive: true, action: () => void doc.removeUserLut(entry) },
        ], e.clientX, e.clientY)
      }}
    >
      <div
        style={{ position: 'relative', width: '100%', minWidth: 0 }}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
      >
        <button
          onClick={() => void doc.applyUserLut(entry, 'layer')}
          data-help={L(`${entry.name} · ${entry.size}³ LUT（点击保留基础调整并套用，右键可重置或管理）`, `${entry.name} · ${entry.size}³ LUT`)}
          style={{ display: 'block', padding: 0, textAlign: 'left', width: '100%', minWidth: 0 }}
        >
          <div
            style={{
              position: 'relative', width: '100%', height: 48, background: 'var(--wash-strong)', overflow: 'hidden',
              boxShadow: active
                ? `inset 0 0 0 1.5px var(--text), 0 4px 8px rgba(0,0,0,${hover ? 0.14 : 0.06})`
                : `inset 0 0 0 0.5px rgba(0,0,0,0.06), 0 4px 8px rgba(0,0,0,${hover ? 0.14 : 0})`,
              transform: `scale(${hover ? 1.035 : 1})`,
              transition: springTransition(['transform', 'box-shadow'], spring(0.3, 0.75)),
            }}
          >
            <Presence show={!!image} enter={fx.opacity} spring={spring(0.5, 1)} style={{ position: 'absolute', inset: 0 }}>
              {image && <Bitmap image={image} fit="cover" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', minWidth: 0, minHeight: 0 }} />}
            </Presence>
            <span style={{ position: 'absolute', inset: 0, boxShadow: active ? 'inset 0 0 0 1.5px var(--text)' : 'inset 0 0 0 0.5px rgba(0,0,0,0.06)' }} />
          </div>
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation()
            void doc.toggleUserLutFavorite(entry)
          }}
          data-help={entry.isFavorite ? L('取消收藏', 'Remove from favorites') : L('收藏 LUT', 'Add to favorites')}
          style={{
            position: 'absolute', top: 4, right: 4, zIndex: 2,
            width: 18, height: 18, borderRadius: '50%',
            display: 'grid', placeItems: 'center',
            background: entry.isFavorite ? 'rgba(29,29,31,0.72)' : 'rgba(250,250,249,0.78)',
            color: entry.isFavorite ? 'rgb(255,204,77)' : 'var(--text)',
            backdropFilter: 'blur(4px)',
            opacity: showStar ? 1 : 0,
            pointerEvents: showStar ? 'auto' : 'none',
            transition: 'opacity 0.15s ease-out, transform 0.15s ease-out',
          }}
        >
          <Icon name={entry.isFavorite ? 'star.fill' : 'star'} size={9.5} weight="medium" />
        </button>
      </div>
      {renaming ? (
        <input
          ref={inputRef}
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitRename()
            else if (e.key === 'Escape') onEndRename()
          }}
          spellCheck={false}
          style={{
            fontSize: 11, color: 'var(--text)', background: 'var(--control)',
            border: '0.5px solid var(--line-strong)', borderRadius: 4, padding: '1px 4px', outline: 'none', width: '100%',
          }}
        />
      ) : (
        <span
          onClick={() => void doc.applyUserLut(entry, 'layer')}
          style={{
            fontSize: 11, textAlign: 'left', cursor: 'pointer',
            color: active || hover ? 'var(--text)' : 'var(--text2)',
            fontWeight: active ? 600 : 400,
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', transition: 'color 0.2s',
          }}
        >
          {entry.name}
        </span>
      )}
    </div>
  )
}

function UserLutCompactRow({
  entry, hasImage, active, renaming, onStartRename, onEndRename,
}: {
  entry: UserLutEntry
  hasImage: boolean
  active: boolean
  renaming: boolean
  onStartRename: () => void
  onEndRename: () => void
}) {
  const [hover, setHover] = useState(false)
  const [draft, setDraft] = useState(entry.name)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (renaming) {
      setDraft(entry.name)
      setTimeout(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      }, 20)
    }
  }, [renaming, entry.name])
  const commit = () => {
    const next = draft.trim()
    onEndRename()
    if (next && next !== entry.name) void doc.renameUserLut(entry, next)
  }
  const showStar = entry.isFavorite || hover
  return (
    <div onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <RowShell
        selected={active}
        onSelect={() => hasImage && !renaming && void doc.applyUserLut(entry, 'layer')}
        onContextMenu={(e) => {
          e.preventDefault()
          openMenu([
            ...(hasImage
              ? [
                  { label: L('套用（保留基础调整）', 'Apply (Keep Basic)'), action: () => void doc.applyUserLut(entry, 'layer') },
                  { label: L('重置并套用', 'Reset & Apply'), action: () => void doc.applyUserLut(entry, 'resetAll') },
                  'sep' as const,
                ]
              : []),
            { label: entry.isFavorite ? L('取消收藏', 'Unfavorite') : L('收藏', 'Favorite'), action: () => void doc.toggleUserLutFavorite(entry) },
            { label: L('重命名', 'Rename'), action: onStartRename },
            { label: L('删除', 'Delete'), destructive: true, action: () => void doc.removeUserLut(entry) },
          ], e.clientX, e.clientY)
        }}
      >
        <span style={{ width: 18, display: 'grid', placeItems: 'center', color: active ? 'var(--text)' : 'var(--text3)' }}>
          <Icon name="cube" size={11.5} />
        </span>
        {renaming ? (
          <input
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit()
              else if (e.key === 'Escape') onEndRename()
            }}
            spellCheck={false}
            style={{ flex: 1, fontSize: 12, background: 'var(--control)', border: '0.5px solid var(--line-strong)', borderRadius: 4, padding: '1px 5px', outline: 'none' }}
          />
        ) : (
          <span style={{ flex: 1, fontSize: 12, color: active ? 'var(--text)' : 'var(--text2)', fontWeight: active ? 600 : 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {entry.name}
          </span>
        )}
        <button
          onClick={(e) => {
            e.stopPropagation()
            void doc.toggleUserLutFavorite(entry)
          }}
          data-help={entry.isFavorite ? L('取消收藏', 'Remove from favorites') : L('收藏 LUT', 'Add to favorites')}
          style={{
            width: 18, height: 18, borderRadius: '50%', display: 'grid', placeItems: 'center',
            color: entry.isFavorite ? 'rgb(217,148,18)' : 'var(--text3)',
            opacity: showStar ? 1 : 0,
            pointerEvents: showStar ? 'auto' : 'none',
            transition: 'opacity 0.15s ease-out',
          }}
        >
          <Icon name={entry.isFavorite ? 'star.fill' : 'star'} size={10} />
        </button>
        <span className="mono" style={{ fontSize: 10, color: 'var(--text3)' }}>{entry.size}³</span>
      </RowShell>
    </div>
  )
}

// MARK: - 添加调整的面板
//
// 横向四列，和 PS「图像 › 调整」菜单同样的分组；高度固定、不滚动，不会超出窗口。
// 顶部有搜索框：直接打字筛选，回车添加第一项。

const COLUMN_W = 156
const GAP = 14
const PANEL_W = GAP * 2 + COLUMN_W * 4 + GAP * 3

const paletteColumns = (): { title: string; kinds: LayerKind[] }[][] => [
  [
    { title: L('明暗', 'Tone'), kinds: ['brightnessContrast', 'levels', 'curves', 'exposure'] },
    { title: L('影调', 'Light'), kinds: ['shadowsHighlights', 'hdrToning'] },
  ],
  [{ title: L('色彩', 'Color'), kinds: ['vibrance', 'hueSaturation', 'colorBalance', 'blackWhite', 'photoFilter', 'channelMixer', 'lut'] }],
  [{ title: L('特殊', 'Special'), kinds: ['invert', 'posterize', 'threshold', 'gradientMap', 'selectiveColor'] }],
  [
    { title: L('图像', 'Image'), kinds: ['desaturate', 'matchColor', 'replaceColor', 'equalize'] },
    { title: 'Camera Raw', kinds: ['hsl', 'colorGrading'] },
  ],
]

function AdjustmentPalette({ onPick }: { onPick: (k: LayerKind) => void }) {
  const [query, setQuery] = useState('')
  const [appeared, setAppeared] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    requestAnimationFrame(() => setAppeared(true))
    setTimeout(() => inputRef.current?.focus(), 30)
  }, [])
  const q = query.trim().toLowerCase()
  const results = q ? allKinds.filter((k) => kindTitle(k).toLowerCase().includes(q) || kindEnglish[k].toLowerCase().includes(q)) : []
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 44, padding: '0 16px', color: 'var(--text3)' }}>
        <Icon name="magnifyingglass" size={12} />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && results[0]) onPick(results[0])
          }}
          placeholder={L('搜索调整，例如 曲线、HSL、色阶', 'Search adjustments — e.g. Curves, HSL, Levels')}
          spellCheck={false}
          style={{ flex: 1, border: 0, background: 'transparent', fontSize: 13, color: 'var(--text)' }}
        />
        {query && (
          <button onClick={() => setQuery('')} style={{ color: 'var(--text3)' }}>
            <Icon name="xmark.circle.fill" size={12} />
          </button>
        )}
      </div>
      <div className="hairline-h" />
      <FocusSwap swapKey={q ? 'results' : 'columns'} spring={spring(0.4, 0.88)} style={{ width: PANEL_W, height: 300 + GAP * 2, padding: GAP }}>
        {q ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {results.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text3)', padding: 8 }}>{L(`没有找到“${query}”`, `Nothing found for “${query}”`)}</div>
            ) : (
              <>
                <div style={{ display: 'flex', padding: '0 8px 4px 8px' }}>
                  <MicroLabel text="Results" trailing={L('⏎ 添加第一项', '⏎ adds the first')} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: `repeat(4, ${COLUMN_W}px)`, columnGap: GAP, rowGap: 2 }}>
                  {results.map((k, i) => (
                    <PaletteRow key={k} kind={k} highlighted={i === 0} onPick={onPick} />
                  ))}
                </div>
              </>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: GAP }}>
            {paletteColumns().map((groups, ci) => (
              <div key={ci} style={{ width: COLUMN_W, display: 'flex', flexDirection: 'column', gap: 12 }}>
                {groups.map((g, gi) => (
                  <div key={gi} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <div style={{ display: 'flex', padding: '0 8px 4px 8px' }}>
                      <MicroLabel text={g.title} />
                    </div>
                    {g.kinds.map((k, i) => {
                      // 错落浮现
                      const delay = (ci * 0.045 + gi * 0.06 + i * 0.016) * 1000
                      return (
                        <div
                          key={k}
                          style={{
                            opacity: appeared ? 1 : 0,
                            transform: `translateY(${appeared ? 0 : 6}px)`,
                            filter: `blur(${appeared ? 0 : 3}px)`,
                            transition: springTransition(['opacity', 'transform', 'filter'], spring(0.45, 0.82), delay),
                          }}
                        >
                          <PaletteRow kind={k} onPick={onPick} />
                        </div>
                      )
                    })}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </FocusSwap>
    </div>
  )
}

function PaletteRow({ kind, highlighted = false, onPick }: { kind: LayerKind; highlighted?: boolean; onPick: (k: LayerKind) => void }) {
  const [hover, setHover] = useState(false)
  const on = hover || highlighted
  return (
    <button
      onClick={() => onPick(kind)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      data-help={helpEntry(`layer.${kind}`).what}
      style={{
        width: '100%', height: 27, display: 'flex', alignItems: 'center', gap: 9, padding: '0 8px', borderRadius: 5,
        background: on ? 'var(--text)' : 'transparent', color: on ? 'white' : 'var(--text)',
        transition: 'background-color 0.12s ease-out, color 0.12s ease-out',
      }}
    >
      <span style={{ width: 16, display: 'grid', placeItems: 'center' }}>
        <Icon name={kindSymbol[kind]} size={12} weight="light" />
      </span>
      <FitText text={kindTitle(kind)} size={12.5} />
    </button>
  )
}

/** 文字放不下时缩小（最多缩到 80%），和 Mac 上的 minimumScaleFactor(0.8) 一样 */
function FitText({ text, size }: { text: string; size: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [fs, setFs] = useState(size)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.fontSize = size + 'px'
    const k = el.clientWidth / Math.max(1, el.scrollWidth)
    setFs(k < 1 ? Math.max(size * 0.8, size * k - 0.1) : size)
  }, [text, size])
  return (
    <span ref={ref} style={{ fontSize: fs, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: 1, textAlign: 'left' }}>
      {text}
    </span>
  )
}
