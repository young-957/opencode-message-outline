// Keep only display text and navigation anchors. API pages can contain large images and tool output.
interface Message {
  id: string
  type: string
  time?: { created?: number }
  text?: string
  metadata?: { displayText?: string; comments?: { comment?: string }[] }
  files?: { name?: string; mime?: string; mention?: { text?: string } }[]
  content?: { type: string; text?: string }[]
}

export interface Page {
  data: Message[]
  cursor: { next?: string | null }
}

export interface Question {
  id: string
  title: string
  attachment: string
  time: number
  reply: string
  answers: string[]
}

function compact(raw: string, max: number) {
  const text = raw.slice(0, 2048).replace(/(^|\n)\s*#{1,6}\s+/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim()
  return text.length > max ? text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "") + "…" : text
}

function question(m: Message, zh: boolean): Question {
  const files = m.files ?? []
  const images = files.filter(f => f.mime?.startsWith("image/")).length
  const noun = images === files.length ? "image" : "attachment"
  const description = zh ? (images === files.length ? `${images} 张图片` : `${files.length} 个附件`)
    : `${files.length} ${noun}${files.length === 1 ? "" : "s"}`
  const comments = Array.isArray(m.metadata?.comments) ? m.metadata.comments.map(c => c.comment).filter(Boolean).join(" ") : ""
  const raw = m.text?.trim() ?? ""
  const display = typeof m.metadata?.displayText === "string" ? m.metadata.displayText.trim() : ""
  let text = display || comments || raw.replace(/^(?:>[^\n]*\n\s*)+/, "") || raw
  for (const file of files) {
    const mention = file.mention?.text || (file.name && `@${file.name}`)
    if (mention) text = text.replace(mention, " ")
  }
  // The dialog searches the whole label. Leave the two-line limit to the tooltip.
  const title = compact(text, 2048)
  const attachment = files.length ? description : ""
  return {
    id: m.id, time: m.time?.created ?? 0, title: title || attachment || (zh ? "引用或附件" : "Quote or attachment"),
    attachment: title ? attachment : compact(files[0]?.name ?? "", 60), reply: "", answers: [],
  }
}

// Pages arrive newest first. Carry an answer across page boundaries, preferring the last
// visible text of the turn over intermediate updates. Never display reasoning or tool parts.
export async function readHistory(
  page: (cursor: string | undefined, limit: number) => Promise<Page>,
  previous: Question[],
  current: () => boolean,
  zh = true,
): Promise<Question[] | undefined> {
  const newest = previous[previous.length - 1]?.id
  const questions: Question[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  let answers: string[] = []
  let reply = ""
  let limit = newest ? 12 : 40
  while (current()) {
    const result = await page(cursor, limit)
    if (!current()) return
    if (!Array.isArray(result?.data) || !result.cursor) throw new Error("Invalid message page")
    const before = seen.size
    for (const m of result.data) {
      if (!m.id || seen.has(m.id)) continue
      seen.add(m.id)
      if (m.type === "assistant") {
        answers.push(m.id)
        if (!reply) {
          let excerpt = ""
          for (const part of m.content ?? []) {
            if (part.type !== "text" || !part.text) continue
            excerpt += (excerpt ? " " : "") + part.text.slice(0, 2048 - excerpt.length)
            if (excerpt.length >= 2048) break
          }
          reply = compact(excerpt, 220)
        }
      } else if (m.type === "user") {
        const item = question(m, zh)
        item.answers = answers
        item.reply = reply
        questions.push(item)
        if (m.id === newest) {
          const last = previous[previous.length - 1]
          if (questions.length === 1 && last.title === item.title && last.reply === reply && last.time === item.time &&
              last.attachment === item.attachment && answers.length === last.answers.length &&
              answers.every((id, i) => last.answers[i] === id)) return previous
          return previous.slice(0, -1).concat(questions.reverse())
        }
        answers = []
        reply = ""
      }
    }
    const next = result.cursor.next
    if (!next || !result.data.length) return questions.reverse()
    if (next === cursor || seen.size === before) throw new Error("Repeated message page")
    cursor = next
    limit = 40
  }
}

export function fromTimeline(turns: TurnSummary[], zh = true): Question[] {
  const rows: Question[] = []
  for (const turn of turns) {
    if (turn.role === "user") {
      rows.push(question({ id: turn.messageId, type: turn.role, text: turn.text, time: { created: turn.timestamp } }, zh))
    } else if (rows.length && turn.role === "assistant") {
      const item = rows[rows.length - 1]
      item.answers.push(turn.messageId)
      if (turn.text.trim()) item.reply = compact(turn.text, 220)
    }
  }
  return rows
}

export function sessionKey(session: { serverId?: string; id: string }) {
  return JSON.stringify([session.serverId, session.id])
}

export function searchOptions(rows: Question[]) {
  // Search also matches option values. Keep opaque message IDs out of numeric searches.
  return rows.map((item, i) => ({ value: String(i + 1), label: `#${i + 1}  ${item.title}` })).reverse()
}

export function neighbor(rows: Question[], index: number, step: -1 | 1) {
  return rows[index + step]?.id
}

// readHistory reuses the prefix and replaces just the final turn on incremental reads.
export function indexRows(rows: Question[], previous: Question[], anchors: Map<string, number>) {
  if (rows === previous) return anchors
  const last = previous.length - 1
  const incremental = last > 0 && rows[last - 1] === previous[last - 1]
  if (incremental) {
    anchors.delete(previous[last].id)
    for (const id of previous[last].answers) anchors.delete(id)
  } else anchors = new Map()
  for (let i = incremental ? last : 0; i < rows.length; i++) {
    anchors.set(rows[i].id, i)
    for (const id of rows[i].answers) anchors.set(id, i)
  }
  return anchors
}

// Only complete, inactive sessions enter the window-local cache. Each entry has one owner.
export function historyCache(maxSessions = 10, maxIds = 16000) {
  const entries = new Map<string, { rows: Question[], anchors: Map<string, number> }>()
  let total = 0
  function take(key: string) {
    const entry = entries.get(key)
    if (!entry) return
    entries.delete(key)
    total -= entry.anchors.size
    return entry
  }
  function save(key: string, rows: Question[], anchors: Map<string, number>) {
    take(key)
    const count = anchors.size
    if (!count || count > maxIds || maxSessions < 1) return
    while (entries.size >= maxSessions || total + count > maxIds) {
      const oldest = entries.keys().next()
      if (oldest.done) break
      take(oldest.value)
    }
    entries.set(key, { rows, anchors })
    total += count
  }
  return { save, take, clear() { entries.clear(); total = 0 } }
}
