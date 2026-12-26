import assert from 'node:assert/strict'
import test from 'node:test'
import { fromTimeline, historyCache, indexRows, neighbor, readHistory, searchOptions, sessionKey } from '../plugin/history.ts'

const active = () => true
const user = (id, text, extra = {}) => ({ id, type: 'user', text, ...extra })
const reply = (id, text) => ({ id, type: 'assistant', content: [{ type: 'text', text }] })
const page = (data, next) => ({ data, cursor: { next } })

test('groups replies across page boundaries and ignores hidden parts and duplicate IDs', async () => {
  const calls = []
  const latest = reply('a3', '**Final** answer')
  const hidden = { id: 'a4', type: 'assistant', content: [
    { type: 'reasoning', text: 'private' }, { type: 'tool', text: 'output' },
  ] }
  const rows = await readHistory(async (cursor, limit) => {
    calls.push([cursor, limit])
    return cursor ? page([latest, reply('a2', 'Draft'), user('u2', 'Second'), reply('a1', 'Earlier'), user('u1', 'First')])
      : page([hidden, latest], 'older')
  }, [], active)
  assert.deepEqual(calls, [[undefined, 40], ['older', 40]])
  assert.deepEqual(rows.map(r => [r.id, r.reply, r.answers]), [
    ['u1', 'Earlier', ['a1']], ['u2', 'Final answer', ['a4', 'a3', 'a2']],
  ])
})

test('refreshes the last turn and stops when it reaches a known question', async () => {
  const before = await readHistory(async () => page([user('u2', 'Second'), user('u1', 'First')]), [], active)
  const rows = await readHistory(async (cursor, limit) => {
    assert.equal(cursor, undefined)
    assert.equal(limit, 12)
    return page([user('u3', 'Third'), reply('a2', 'Done'), user('u2', 'Second')], 'unused')
  }, before, active)
  assert.deepEqual(rows.map(r => [r.title, r.reply]), [['First', ''], ['Second', 'Done'], ['Third', '']])
  assert.equal(before[1].reply, '')
})

test('uses comments, image names and visible prompt text in previews', async () => {
  const rows = await readHistory(async () => page([
    user('u3', '> quote\nWhere is it?'),
    user('u2', '@example.png', { files: [{ name: 'example.png', mime: 'image/png' }] }),
    user('u1', 'raw', { metadata: { comments: [{ comment: 'Review this line' }] } }),
  ]), [], active)
  assert.deepEqual(rows.map(r => r.title), ['Review this line', '1 张图片', 'Where is it?'])
  assert.equal(rows[1].attachment, 'example.png')
})

test('stops stale reads and rejects stuck pagination', async () => {
  let current = true
  const stale = await readHistory(async () => {
    current = false
    return page([user('u', 'Old session')])
  }, [], () => current)
  assert.equal(stale, undefined)
  await assert.rejects(readHistory(async () => page([user('u', 'Loop')], 'same'), [], active), /Repeated message page/)
})

test('makes a local outline when the history service is offline', () => {
  const rows = fromTimeline([
    { role: 'user', messageId: 'u', text: '# Question', timestamp: 1000 },
    { role: 'assistant', messageId: 'a', text: 'Answer', timestamp: 2000 },
  ])
  assert.deepEqual(rows, [{ id: 'u', title: 'Question', reply: 'Answer', time: 1000, attachment: '', answers: ['a'] }])
})

const questions = (...ids) => fromTimeline(ids.map(messageId => ({ role: 'user', messageId, text: messageId })))
const index = rows => indexRows(rows, [], new Map())

test('isolates equal session IDs on different servers and transfers ownership exactly once', () => {
  const cache = historyCache()
  const a = sessionKey({ id: 'shared', serverId: 'A' })
  const b = sessionKey({ id: 'shared', serverId: 'B' })
  const rows = questions('one')
  const anchors = index(rows)
  cache.save(a, rows, anchors)
  assert.equal(cache.take(b), undefined)
  const hit = cache.take(a)
  assert.equal(hit.rows, rows)
  assert.equal(hit.anchors, anchors)
  assert.equal(cache.take(a), undefined)
  cache.save(b, rows, anchors)
  cache.clear()
  assert.equal(cache.take(b), undefined)
})

test('evicts by recency and by total prompt + reply IDs, skipping oversized sessions', () => {
  const cache = historyCache(2, 4)
  function save(key, ...ids) {
    const rows = questions(...ids)
    rows[0].answers.push('reply')
    cache.save(key, rows, index(rows))
  }
  save('a', '1')
  save('b', '2')
  save('a', '3')
  save('c', '4')
  assert.equal(cache.take('b'), undefined)
  save('large', 'p', 'q', 'r', 's')
  assert.equal(cache.take('large'), undefined)
  assert.equal(cache.take('a').rows[0].id, '3')
  save('d', '5', '6')
  assert.equal(cache.take('c'), undefined)
  assert.equal(cache.take('d').anchors.size, 3)
})

test('incremental indexing removes replaced answers and rebuilds after a rewind', async () => {
  const original = questions('a', 'b')
  original[1].answers.push('obsolete')
  const anchors = index(original)
  const updated = await readHistory(async () => page([user('c', 'new'), reply('latest', 'ok'), user('b', 'edit')]), original, active)
  assert.equal(indexRows(updated, original, anchors), anchors)
  assert.deepEqual([...anchors], [['a', 0], ['b', 1], ['latest', 1], ['c', 2]])
  const reset = await readHistory(async () => page([user('a', 'edited')]), updated, active)
  assert.deepEqual([...indexRows(reset, updated, anchors)], [['a', 0]])
})

test('returns newest-first searchable labels without opaque IDs or assistant text', async () => {
  const long = 'A'.repeat(170) + ' 深色主题'
  const rows = await readHistory(async () => page([reply('a', 'hidden'), user('id-98', long), user('id-99', 'First')]), [], active)
  assert.deepEqual(searchOptions(rows), [{ value: '2', label: `#2  ${long}` }, { value: '1', label: '#1  First' }])
  assert.equal(rows[0].id, 'id-99')
})

test('moves from assistant anchors to adjacent prompts and stops at either boundary', () => {
  const rows = questions('a', 'b', 'c')
  rows[1].answers.push('result')
  const active = index(rows).get('result')
  assert.equal(neighbor(rows, active, -1), 'a')
  assert.equal(neighbor(rows, active, 1), 'c')
  assert.equal(neighbor(rows, 0, -1), undefined)
  assert.equal(neighbor(rows, 2, 1), undefined)
  assert.equal(neighbor([], -1, 1), undefined)
})

test('localizes attachment summaries and fallback labels', async () => {
  const files = [{ mime: 'image/png' }, { mime: 'image/jpeg' }]
  const images = async () => page([user('2', '', { files }), user('1', '')])
  assert.deepEqual((await readHistory(images, [], active, false)).map(r => r.title), ['Quote or attachment', '2 images'])
  assert.deepEqual((await readHistory(images, [], active, true)).map(r => r.title), ['引用或附件', '2 张图片'])
})

test('10,000 messages need 250 initial pages and one page on an unchanged cache hit', async () => {
  const data = Array.from({ length: 5000 }, (_, i) => [user('u' + i, `Q ${i}`), reply('a' + i, `A ${i}`)]).flat().reverse()
  let calls = 0
  const read = async (cursor, limit) => {
    calls++
    const offset = Number(cursor ?? 0)
    return page(data.slice(offset, offset + limit), offset + limit < data.length ? String(offset + limit) : null)
  }
  const rows = await readHistory(read, [], active)
  assert.equal(calls, 250)
  assert.equal(rows.length, 5000)
  const cache = historyCache()
  cache.save('test', rows, index(rows))
  calls = 0
  const saved = cache.take('test')
  assert.equal(await readHistory(read, saved.rows, active), rows)
  assert.equal(calls, 1)
  assert.equal(saved.anchors.get('a4999'), 4999)
})
