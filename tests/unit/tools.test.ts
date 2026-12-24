import { test, expect } from 'bun:test'
import { applyPatch } from 'fast-json-patch'
import { read, print, pick } from '../../src/tools/data'
import { compare } from '../../src/tools/compare'
import { generate, generators } from '../../src/tools/generate'
import { convertFrom, convertTo, templateExport } from '../../src/tools/convert'
import { validate } from '../../src/tools/validate'
import { readSerialized } from '../../src/tools/php'

const example =
  '[{"id":1,"name":"Иван","age":15,"active":true,"extra":{"a":1}},{"id":2,"name":"A","age":null,"active":0},{"id":3,"name":"Б"}]'
const users = read(example)

test('Сопоставление по ключу, порядок, JSON Patch с добавлением, удалением и перемещением', () => {
  const target = '[{"id":3,"name":"Bob"},{"id":4,"title":"New"},{"id":1,"name":"Иван","x/y~":2}]'
  for (const matchKey of ['id', '']) {
    const result = compare(users, read(target), { matchKey })
    const patched = applyPatch(JSON.parse(example), JSON.parse(print(result.patch)), true).newDocument
    expect(patched).toEqual(JSON.parse(target))
  }
  expect(() => compare(users, read('[{"id":1},{"id":1}]'), { matchKey: 'id' })).toThrow()
})

test('Исключения, числовой допуск, независимость порядка, регистр', () => {
  const a = read('{"data":[{"id":1,"price":10,"label":"Ab","ts":1},{"id":2}]}')
  const b = read('{"data":[{"id":2},{"id":1,"label":"aB","price":10.01,"ts":3}]}')
  for (const matchKey of ['id', '']) {
    const result = compare(a, b, {
      unorderedArrays: true,
      matchKey,
      tolerance: '0.01',
      ignoreCase: true,
      exclude: '$.data[*].ts',
    })
    expect(result.patch).toEqual([])
    expect(result.counts.changed).toBe(0)
  }
  expect(compare(a, b, { structure: true }).counts.changed).toBe(0)
  expect(compare(read('{"a":1,"b":2}'), read('{"b":2,"a":1}'), { unorderedKeys: false }).counts.changed).toBe(
    1,
  )
  expect(compare(read('[1,1,2]'), read('[2,1]'), { unorderedArrays: true }).counts.removed).toBe(1)
})

test('Большие числа, выбор ветки и сравнение контракта', () => {
  const a = read('{"data":[9223372036854775807]}')
  const b = read('{"data":[9223372036854775808]}')
  expect(print(pick(a, '/data/0'))).toBe('9223372036854775807')
  expect(print(compare(a, b).patch)).toContain('9223372036854775808')
  expect(compare(a, b, { structure: true }).rows.every((r) => r.state === 'same')).toBe(true)
  expect(compare(a, read('{"data":["1"]}'), { structure: true }).counts.changed).toBeGreaterThan(0)
})

test('Все генераторы используют поля всех элементов', () => {
  for (const format of generators) {
    const model = generate(users, format, 'User')
    expect(model.toLowerCase()).toContain('age')
    expect(model.toLowerCase()).toContain('active')
    expect(model).not.toContain('undefined')
  }
  expect(generate(users, 'TypeScript')).toContain('age?: null | number')
  expect(generate(users, 'Zod')).toContain('.optional()')
  expect(generate(users, 'TypeBox')).toContain('Type.Optional(')
  expect(validate(example, generate(users, 'JSON Schema'))).toEqual([])
  expect(validate('[{"id":"bad"}]', generate(users, 'JSON Schema')).some((e) => e.offset === 7)).toBe(true)
})

test('Обратимые форматы, UTF-8 и большие числа', () => {
  const value = read('{"id":9223372036854775807,"name":"Я","list":[1,2]}')
  for (const format of ['YAML', 'TOML', 'PHP Array', 'Base64', 'Escaped String', 'JavaScript Object']) {
    const output = convertTo(value, format)
    expect(print(convertFrom(output, format))).toBe(print(value))
  }
  expect(print(convertFrom(convertTo(users, 'JSON Lines'), 'JSON Lines'))).toBe(print(users))
  const row = read('{"name":"Иван","location":"a|b"}')
  for (const format of ['CSV', 'Markdown Table'])
    expect(print(convertFrom(convertTo(row, format), format))).toBe('[' + print(row) + ']')
  expect(print(convertFrom(convertTo(row, 'URL Search Params'), 'URL Search Params'))).toBe(print(row))
  expect(templateExport(users, '{{#}} {{/name}}')).toBe('1 Иван\n2 A\n3 Б')
  expect(convertTo(read('{"quote":"O\u0027Neil"}'), 'SQL INSERT')).toContain("O''Neil")
  expect(convertTo(read('{"x":"<img>"}'), 'HTML Table')).toContain('&lt;img&gt;')
})
test('Сериализованные данные PHP без объектов и выполнения кода', () => {
  expect(print(readSerialized('a:1:{s:4:"name";s:4:"Ия";}'))).toBe('{"name":"Ия"}')
  expect(() => readSerialized('O:8:"stdClass":0:{}')).toThrow()
  expect(() => readSerialized('s:2:"Ия";')).toThrow()
  expect(() => convertFrom('system("bad")', 'PHP Array')).toThrow()
})

test('Навигация по ошибкам схемы с Unicode, пробелом, слешем и тильдой', () => {
  const text = '{"город /~":42}'
  const errors = validate(text, '{"properties":{"город /~":{"type":"string"}}}')
  expect(errors.at(-1)?.offset).toBe(text.indexOf('42'))
  expect(errors.at(-1)?.path).toBe('/город ~1~0')
})

test('Исключённые свойства не попадают в добавленный объект патча', () => {
  const diff = compare(read('{}'), read('{"user":{"id":1,"token":"secret"}}'), { exclude: 'token' })
  expect(print(diff.patch)).not.toContain('secret')
  expect(print(diff.patch)).toContain('"id":1')
})
