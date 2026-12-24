import { print, record, type Value } from './data'
import { LosslessNumber } from 'lossless-json'

function quote(text: string) {
  return "'" + text.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'"
}

export function phpArray(value: Value): string {
  if (typeof value === 'string') return quote(value)
  if (Array.isArray(value)) return '[' + value.map(phpArray).join(', ') + ']'
  if (record(value))
    return (
      '[' +
      Object.entries(value)
        .map(([k, v]) => quote(k) + ' => ' + phpArray(v))
        .join(', ') +
      ']'
    )
  return print(value)
}

// В PHP длина строки указывается в байтах UTF-8. Объекты, ссылки и код запрещены.
export function readSerialized(text: string): Value {
  const data = new TextEncoder().encode(text.trim())
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let pos = 0
  function fail(): never {
    throw new Error('Неподдерживаемые или повреждённые данные PHP, байт ' + pos)
  }
  function take(expected: string) {
    if (data[pos++] !== expected.charCodeAt(0)) fail()
  }
  function until(delimiter: string) {
    const end = data.indexOf(delimiter.charCodeAt(0), pos)
    if (end < 0) fail()
    const value = decoder.decode(data.slice(pos, end))
    pos = end + 1
    return value
  }
  function parse(depth: number): Value {
    if (depth > 128) fail()
    const code = String.fromCharCode(data[pos++])
    if (code === 'N') {
      take(';')
      return null
    }
    take(':')
    if (code === 'b') {
      const value = until(';')
      if (value !== '1' && value !== '0') fail()
      return value === '1'
    }
    if (code === 'd' || code === 'i') return new LosslessNumber(until(';'))
    if (code !== 's' && code !== 'a') fail()
    const count = Number(until(':'))
    if (!Number.isSafeInteger(count) || count < 0 || count > data.length - pos) fail()
    if (code === 's') {
      take('"')
      const value = decoder.decode(data.slice(pos, pos + count))
      pos += count
      take('"')
      take(';')
      return value
    }
    take('{')
    const entries = new Map<string, Value>()
    let sequential = true
    for (let i = 0; i < count; i++) {
      const key = parse(depth + 1)
      if (typeof key !== 'string' && !(key instanceof LosslessNumber)) fail()
      const name = String(key)
      if (entries.has(name)) fail()
      if (typeof key === 'string' || name !== String(i)) sequential = false
      entries.set(name, parse(depth + 1))
    }
    take('}')
    return sequential ? [...entries.values()] : Object.fromEntries(entries)
  }
  const value = parse(0)
  if (pos !== data.length) fail()
  return value
}

// Обратное чтение только литералов, выпускаемых phpArray.
export function readPhpArray(text: string): Value {
  const tokens = text.match(/'(?:\\.|[^'\\])*'|=>|[\[\],]|[^\s\[\],=']+|\S/gs) ?? []
  let index = 0
  function parse(depth: number): Value {
    if (depth > 128) throw new Error('Слишком много уровней PHP')
    const token = tokens[index++]
    if (token?.startsWith("'") && token.length >= 2) return token.slice(1, -1).replace(/\\(['\\])/g, '$1')
    if (token === 'true' || token === 'false' || token === 'null') return JSON.parse(token)
    if (token !== '[') return new LosslessNumber(token)
    const list: Value[] = []
    const fields: [string, Value][] = []
    while (tokens[index] !== ']') {
      const item = parse(depth + 1)
      if (tokens[index] === '=>') {
        index++
        fields.push([String(item), parse(depth + 1)])
      } else list.push(item)
      if (tokens[index] === ',') index++
      else if (tokens[index] !== ']') throw new Error('Ожидается разделитель массива PHP')
    }
    index++
    if (fields.length && list.length) throw new Error('Смешанные ключи в массиве PHP')
    return fields.length ? Object.fromEntries(fields) : list
  }
  const value = parse(0)
  if (index !== tokens.length) throw new Error('Ожидается только литерал массива PHP')
  return value
}
