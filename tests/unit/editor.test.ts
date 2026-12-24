import { test, expect } from 'bun:test'
import { escapeText, unescapeText } from '../../src/operations'

test('Обычный многострочный JSON не требует снятия экранирования', () => {
  const text = '{\n  "geo": {"city":"Тест","note":"a\\nb"}\n}'
  expect(unescapeText(text)).toBe(text)
  expect(unescapeText(escapeText(text))).toBe(text)
  expect(unescapeText(JSON.stringify(text))).toBe(text)
  expect(unescapeText('{\n\t\\"geo\\": {}\n}')).toBe('{\n\t"geo": {}\n}')
  expect(() => unescapeText('текст\\q')).toThrow('Проверьте')
})
import { analyze, render, raw } from '../../src/json'
import { children, expand, filterNodes, masked, moveBefore, pathFormats } from '../../src/operations'
import { repair } from '../../src/repair'
import { newDocument, resolveWrite } from '../../src/documents'

test('Форматирование, сортировка, числа, дубли', () => {
  const text = '{"z":9223372036854775807,"a":1.2300,"x":1e+20,"x":2}'
  const { root, problems } = analyze(text)
  expect(problems.length).toBe(1)
  expect(problems[0].message).toContain('1:')
  const pretty = render(text, root!)
  expect(render(pretty, analyze(pretty).root!, true)).toBe(text)
  expect(render(text, root!, true, 0, true)).toBe('{"a":1.2300,"x":1e+20,"x":2,"z":9223372036854775807}')
})

test('Поиск и пути', () => {
  const text = '{"data":[{"a/b~":42,"x":"42"}]}'
  const root = analyze(text).root!
  const [node] = filterNodes(root, text, 'a/', 'keys', '', false, false)
  expect(pathFormats(node)['JSON Pointer']).toBe('/data/0/a~1b~0')
  expect(Object.keys(pathFormats(node))).toHaveLength(8)
  expect(filterNodes(root, text, '42', 'values', 'number', false, false)).toEqual([node])
  expect(raw(text, node)).toBe('42')
})

test('Исправление и JSON5 сохраняют точность', () => {
  for (const text of [
    "{name:'Ada', // x\n n:9223372036854775807,}",
    '{"n":9223372036854775807 "x":2',
    '\uFEFF{"n":9223372036854775807}',
  ]) {
    expect(repair(text)).toContain('9223372036854775807')
  }
  expect(JSON.parse(repair('{n:0x20, a:.5, b:+4,}'))).toEqual({ n: 32, a: 0.5, b: 4 })
  expect(JSON.parse(repair('{\\"a\\":1}'))).toEqual({ a: 1 })
})

test('Вложенный JSON, маска и порядок', () => {
  const text = JSON.stringify({ a: JSON.stringify({ token: 'abc' }), b: 2 })
  expect(JSON.parse(expand(text)).a.token).toBe('abc')
  const root = analyze(text).root!
  expect(masked(text, root)).not.toContain('abc')
  const [a, b] = children(root)
  expect(Object.keys(JSON.parse(moveBefore(text, b, a)))).toEqual(['b', 'a'])
})

test('Конкурентные записи сохраняются отдельно', () => {
  const doc = newDocument()
  const a = resolveWrite({ ...doc, writer: 'one' })
  const b = resolveWrite({ ...doc, writer: 'two' }, a)
  expect(b.id).not.toBe(a.id)
  expect(resolveWrite({ ...doc, writer: 'one' }, a).id).toBe(a.id)
})
