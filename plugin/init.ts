import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { fromTimeline, historyCache, indexRows, neighbor, readHistory, searchOptions, sessionKey, type Page, type Question } from "./history"

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

function clock(time: number) {
  if (!time) return ""
  const date = new Date(time)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// The native tooltip already supplies the floating surface, rounded corners and shadow.
function preview(item: Question, index: number, total: number, suffix: string) {
  return ui.col({ w: 302, px: 5, py: 5, gap: 6 }, [
    ui.text(item.title, { w: "full", size: 14, weight: "semibold", color: "text-strong", lineHeight: 20, wrap: true, maxLines: 2 }),
    item.reply ? ui.text(item.reply, { w: "full", size: 13, color: "text-base", lineHeight: 18, wrap: true, maxLines: 3 }) : null,
    ui.row({ w: "full", gap: 10, align: "center" }, [
      ui.text(`${index + 1} / ${total}${suffix}`, { size: 11, color: "text-base", opacity: 0.78, tabular: true }),
      item.attachment ? ui.text(item.attachment, { size: 11, color: "text-base", opacity: 0.78, truncate: true, shrink: true }) : null,
      ui.spacer(),
      ui.text(clock(item.time), { size: 11, color: "text-base", opacity: 0.78, tabular: true }),
    ]),
  ])
}

export default plugin.defineWindow((ctx) => {
  const Timeline = ctx.GetService("Timeline")
  const Sessions = ctx.GetService("Sessions")
  const Layout = ctx.GetService("Layout")
  const Server = ctx.GetService("Server")
  const Store = ctx.GetService("Store")
  const Toast = ctx.GetService("Toast")
  const I18n = ctx.GetService("I18n")
  const Dialog = ctx.GetService("Dialog")
  const Commands = ctx.GetService("Commands")
  const App = ctx.GetService("App")
  const zh = () => I18n.Locale().tag.toLowerCase().startsWith("zh")
  const t = (cn: string, en: string) => zh() ? cn : en
  const visible = Store.Value("visible", true)
  const width = Store.Value("width", 34)
  const spacing = Store.Value("spacing", 15)
  const left = Store.Value("left", false)
  const inset = Store.Value("inset", 264)
  const numbers = Store.Value("numbers", false)
  const cache = historyCache()
  const changed = ctx.CreateSignal()

  let route: Session | undefined
  let rows: Question[] = []
  let anchors = new Map<string, number>()
  let partial = false
  let loaded = false
  let fetching = false
  let pending = false
  let request: TaskHandle | undefined
  let timer: TaskHandle | undefined
  let start: number | undefined
  let wheel = 0
  let hovered = -1
  let generation = 0
  let drag: { initial: number; value: number } | undefined

  function follow() {
    start = undefined
    wheel = 0
    changed.Fire()
  }

  function update(items: Question[], saved?: Map<string, number>) {
    if (items.length !== rows.length) start = undefined
    anchors = saved ?? indexRows(items, rows, anchors)
    rows = items
    changed.Fire()
  }

  function refresh() {
    const session = route
    if (!session || !visible.Get()) return
    if (!Server.IsLive()) {
      if (!loaded) update(fromTimeline(Timeline.Turns(session.id), zh()))
      return
    }
    if (fetching) {
      pending = true
      return
    }
    fetching = true
    const currentGeneration = generation
    const current = () => currentGeneration === generation && route === session
    request = task.spawn(async () => {
      try {
        const items = await readHistory(async (cursor, limit) => {
          const query = cursor ? `cursor=${Server.EncodeUri(cursor)}` : "order=desc"
          const path = `/api/session/${Server.EncodeUri(session.id)}/message?limit=${limit}&${query}`
          const response = await Server.RequestAsync<Page>("GET", path, undefined, { server: session.serverId })
          if (!response.ok || !response.json) throw new Error(`HTTP ${response.status}`)
          return response.json
        }, loaded ? rows : [], current, zh())
        if (!current() || !items) return
        loaded = true
        partial = false
        update(items)
      } catch (error) {
        if (!current()) return
        console.warn("Message Outline: history unavailable", String(error))
        partial = true
        if (!loaded) update(fromTimeline(Timeline.Turns(session.id), zh()))
        changed.Fire()
      } finally {
        if (current()) {
          fetching = false
          request = undefined
          if (pending) schedule()
          pending = false
        }
      }
    })
  }

  function schedule() {
    if (timer) task.cancel(timer)
    timer = task.delay(0.35, () => {
      timer = undefined
      refresh()
    })
  }

  function open(session?: Session, reset = false) {
    if (reset || !visible.Get()) cache.clear()
    else if (route && loaded && !partial) cache.save(sessionKey(route), rows, anchors)
    generation++
    route = undefined
    if (timer) task.cancel(timer)
    if (request) task.cancel(request)
    timer = request = undefined
    pending = fetching = loaded = partial = false
    drag = undefined
    hovered = -1
    route = session
    follow()
    const saved = session && visible.Get() ? cache.take(sessionKey(session)) : undefined
    loaded = !!saved
    update(saved?.rows ?? (session && visible.Get() ? fromTimeline(Timeline.Turns(session.id), zh()) : []), saved?.anchors)
    if (session && Server.IsLive()) refresh()
  }

  Sessions.RoutedChanged.Connect(session => open(session))
  App.RouteChanged.Connect(next => {
    if (next.kind === "session" && (!next.sessionId || next.sessionId === route?.id)) return
    hovered = -1
    drag = undefined
    changed.Fire()
  })
  Timeline.ActiveMessageChanged.Connect(() => {
    // Clicking a tick should not slide another question under the stationary pointer.
    if (hovered === -1) follow()
    else changed.Fire()
  })
  // Streaming changes the timeline for every token. Fetch on turn boundaries, not for each delta.
  Timeline.Changed.Connect(() => {
    if (!route || !visible.Get()) return
    const session = Sessions.Routed()
    if (session && (!Server.IsLive() || !session.busy || !rows.length)) schedule()
  })
  ctx.GetService("Composer").Submitted.Connect(schedule)
  Server.OnEvent<{ sessionID?: string }>("session.execution.").Connect(event => {
    if (route && event.data?.sessionID === route.id) schedule()
  })
  visible.Changed.Connect(() => open(Sessions.Routed() ?? undefined, true))
  left.Changed.Connect(() => { drag = undefined; hovered = -1; follow() })
  inset.Changed.Connect(() => changed.Fire())
  numbers.Changed.Connect(follow)
  width.Changed.Connect(() => changed.Fire())
  spacing.Changed.Connect(follow)
  open(Sessions.Routed() ?? undefined)

  function activeIndex() {
    return anchors.get(Timeline.ActiveMessage() ?? "") ?? rows.length - 1
  }

  function jump(id?: string, keepFirst?: number) {
    if (!route || !id || !anchors.has(id)) return false
    start = keepFirst
    wheel = 0
    if (!Timeline.ScrollToMessage(route.id, id, { highlight: true })) {
      Toast.Show({ title: t("暂时无法定位这条消息", "This message is unavailable") })
      return false
    }
    changed.Fire()
    return true
  }

  function firstPrompt() { jump(rows[0]?.id) }
  function latest() {
    const last = rows[rows.length - 1]
    // A step past the final prompt restores the host's follow-at-end behavior,
    // even when the last reply is longer than the viewport.
    if (jump(last?.id) && !Commands.Run("message.next")) jump(last?.answers[0] ?? last?.id)
  }

  async function search() {
    if (!rows.length || !route || Dialog.AnyOpen()) return
    const token = generation
    const snapshot = rows
    const selected = await Dialog.SelectAsync({
      title: t("搜索历史提问", "Find a prompt"),
      placeholder: t("输入关键词或序号", "Search by keyword or number"),
      value: String(activeIndex() + 1),
      options: searchOptions(snapshot),
    })
    if (selected && generation === token) jump(snapshot[Number(selected) - 1]?.id)
  }

  const contributions: Contribution[] = []
  const keywords = "message outline minimap prompt jump 消息导航 提问 大纲 跳转"
  function command(id: string, title: string, run: () => void, bind?: string) {
    contributions.push(ctx.AddCommand({
      id, title: t("消息导航 · ", "Message Outline · ") + title, keywords, bind, run,
      requiresSession: id !== "toggle", editable: true,
      enabled: id === "toggle" ? true : () => {
        changed.Version()
        return visible.Get() && !!route && rows.length > 0
      },
    }))
  }

  function choice(id: string, title: string, store: StoreValue<boolean>, off: string, on: string) {
    contributions.push(ctx.AddSetting({
      id, title, keywords,
      render: () => ui.segmented({
        key: id, w: 176, showLabels: true, value: store.Get() ? "on" : "off",
        items: [{ id: "off", label: off, key: `${id}-off` }, { id: "on", label: on, key: `${id}-on` }],
        onChange: e => store.Set(e.value === "on"),
      }),
    }))
  }

  function slider(id: string, title: string, description: string, store: StoreValue<number>, min: number, max: number) {
    contributions.push(ctx.AddSetting({
      id, title, description, keywords,
      render: () => ui.slider({
        key: id, label: title, w: 176, value: store.Get(), min, max, step: 1, showValue: true,
        onChange: e => { if (typeof e.numberValue === "number") store.Set(e.numberValue) },
      }),
    }))
  }

  function register() {
    for (const item of contributions.splice(0)) item.Withdraw()
    command("toggle", t("显示或隐藏", "Show or hide"), () => visible.Set(!visible.Get()), "mod+shift+o")
    command("search", t("搜索历史提问", "Find a prompt"), search, "mod+alt+o")
    command("previous", t("上一条提问", "Previous prompt"), () => { jump(neighbor(rows, activeIndex(), -1)) }, "mod+alt+up")
    command("next", t("下一条提问", "Next prompt"), () => { jump(neighbor(rows, activeIndex(), 1)) }, "mod+alt+down")
    command("first", t("回到第一条提问", "Go to first prompt"), firstPrompt)
    command("latest", t("回到最新消息", "Go to latest message"), latest)
    command("refresh", t("重新加载历史", "Reload history"), () => open(route, true))
    choice("left", t("导航条位置", "Outline position"), left, t("右侧", "Right"), t("左侧", "Left"))
    choice("numbers", t("导航样式", "Outline style"), numbers, t("刻度", "Marks"), t("序号", "Numbers"))
    slider("width", t("导航条宽度", "Outline width"), t("也可以拖动靠近正文的边缘", "Or drag the edge facing the conversation"), width, 12, 64)
    slider("spacing", t("刻度间距", "Mark spacing"), t("在刻度上滚动可浏览历史", "Scroll over marks to browse history"), spacing, 10, 28)
    slider("inset", t("左侧偏移", "Left offset"), t("按侧栏宽度调整，收起时可设为 8", "Match the sidebar width. Try 8 when collapsed."), inset, 0, 640)
  }
  register()
  I18n.Changed.Connect(() => { register(); open(Sessions.Routed() ?? undefined, true) })

  function resize(e: UiEvent) {
    if (e.phase === "down") drag = { initial: width.Get(), value: width.Get() }
    if (!drag) return
    if (e.cancelled) drag = undefined
    else {
      drag.value = clamp(Math.round(drag.initial + (left.Get() ? 1 : -1) * (e.dx ?? 0)), 12, 64)
      if (e.phase === "up") {
        width.Set(drag.value)
        drag = undefined
      }
    }
    changed.Fire()
  }

  function outline(onLeft: boolean, props: WindowEdgeSlotProps) {
    changed.Version()
    const view = App.Route()
    if (view.kind !== "session" || (view.sessionId && view.sessionId !== route?.id)) return null
    if (!visible.Get() || onLeft !== left.Get() || Layout.Narrow() || !route || props.sessionId !== route.id) return null
    if (!rows.length && !partial) return null
    const token = generation
    const active = activeIndex()
    const numbered = numbers.Get()
    const minWidth = numbered ? Math.min(64, Math.max(30, String(rows.length).length * 7 + 14)) : 12
    const w = clamp(drag?.value ?? width.Get(), minWidth, 64)
    const grip = w < 20 ? 4 : 6
    const area = w - grip
    const step = clamp(spacing.Get(), numbered ? 17 : 10, 28)
    const available = (props.height ?? 700) * (onLeft ? 0.68 : 0.84)
    const controlsHeight = 72 + (partial ? 22 : 0)
    const count = Math.min(rows.length, Math.max(1, Math.floor((available - controlsHeight) / step)))
    const lastStart = rows.length - count
    const first = clamp(start ?? active - Math.floor(count / 2), 0, lastStart)
    const height = count * step
    const side = onLeft ? "right" : "left"
    const suffix = partial ? t(" · 部分历史", " · Partial history") : ""
    const chinese = zh()

    // Rune 2.6.4 caches ui.each / virtualList rows across tooltip activation. Build only
    // the visible ticks directly so the host receives fresh tooltip content on hover.
    const ticks = rows.slice(first, first + count).map((item, offset) => {
      const i = first + offset
      const over = hovered === offset
      const current = active === i
      const strong = over || current
      const edge = (offset === 0 && first > 0) || (offset === count - 1 && first < lastStart)
      const length = Math.round(area * (over ? 0.83 : current ? 0.73 : edge ? 0.32 : 0.48))
      const hit = ui.row({
        w: area, h: step, px: numbered ? 0 : Math.floor(area * 0.08), align: "center",
        justify: numbered ? "center" : onLeft ? "start" : "end",
        cursor: "pointer", role: "button", label: chinese ? `第 ${i + 1} 条提问，${item.title}` : `Prompt ${i + 1}, ${item.title}`,
        onHover: e => {
          if (!e.entered && hovered !== offset) return
          hovered = e.entered ? offset : -1
          changed.Fire()
        },
        onPress: () => { if (generation === token) jump(item.id, first) },
      }, [numbered ? ui.text(String(i + 1), {
        size: 11, tabular: true, weight: strong ? "semibold" : "regular",
        color: strong ? "text-strong" : "text-base", opacity: strong ? 1 : edge ? 0.5 : 0.74,
      }) : ui.box({
        w: length, h: 2, radius: 1, fill: strong ? "text-strong" : "text-weak",
        opacity: over ? 1 : current ? 0.95 : edge ? 0.38 : 0.62,
      })])
      return ui.tooltip({ key: `tick-${offset}`, w: area, h: step, side, gap: grip + 6 }, [
        hit, preview(item, i, rows.length, suffix),
      ])
    })

    const marks = ui.col({ w: area, h: height }, ticks)
    const list = lastStart === 0 ? marks : ui.canvas({
      w: area, h: height, shapes: [],
      onScroll: e => {
        wheel -= e.dy ?? 0
        const delta = Math.trunc(wheel / step)
        if (!delta) return
        wheel -= delta * step
        const next = clamp((start ?? first) + delta, 0, lastStart)
        if (next === start) return
        start = next
        changed.Fire()
      },
    }, [marks])

    function action(key: string, icon: IconName, label: string, run: () => void) {
      return ui.box({ key: `outline-${key}`, w: area, h: 22, center: true, cursor: "pointer", role: "button",
        label, onPress: run, help: label, helpSide: side, hoverGroup: true,
      }, [ui.icon(icon, { size: Math.min(area, 13), color: "text-weak" })])
    }
    const handle = ui.box({
      key: "outline-resize", w: grip, h: "full", center: true, cursor: "col-resize",
      onDrag: resize, hoverGroup: true, help: t("拖动调整导航条宽度", "Drag to resize"), helpSide: side,
    }, [ui.box({ w: 2, h: 46, radius: 1, fill: "text-weak", revealOnHover: !drag })])
    const rail = ui.col({ w: area, align: "center" }, [
      partial ? ui.box({ key: "outline-retry", h: 22, w: area, center: true, cursor: "pointer", onPress: refresh,
        help: t("历史消息未完整加载，点击重试", "History incomplete. Retry"), helpSide: side }, [ui.text("↻", { color: "text-weak" })]) : null,
      rows.length ? action("search", "magnifying-glass", t("搜索历史提问", "Find a prompt"), search) : null,
      rows.length ? action("first", "arrow-up", t("回到第一条提问", "Go to first prompt"), firstPrompt) : null,
      rows.length ? ui.box({ py: 3 }, [list]) : null,
      rows.length ? action("latest", "arrow-down-to-line", t("回到最新消息", "Go to latest message"), latest) : null,
    ])
    const h = height + controlsHeight
    const x = clamp(inset.Get(), 0, Math.max(0, (props.width ?? 1200) - w))
    return ui.row({ w, h: onLeft ? h : "full", align: "center",
      pin: onLeft ? { left: x, top: Math.max(48, Math.round(((props.height ?? 700) - h) / 2)) } : undefined,
    }, onLeft ? [rail, handle] : [handle, rail])
  }
  ctx.AddSlot({ id: "minimap", at: "window.right", render: (_, props) => outline(false, props) })
  ctx.AddSlot({ id: "left-rail", at: "window.overlay", render: (_, props) => outline(true, props) })
})
