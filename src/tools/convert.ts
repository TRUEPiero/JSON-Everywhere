import { parse as yamlParse } from 'yaml'
import { parse as tomlParse } from 'smol-toml'
import { kind, pick, print, read, record, type Value } from './data'
import { phpArray, readPhpArray, readSerialized } from './php'
import { html, parseCsv, parseMarkdown, exportTable, fromRows } from './tables'
import { repair } from '../repair'

export const formats = [
  'YAML',
  'XML',
  'CSV',
  'Excel',
  'Markdown Table',
  'TOML',
  'URL Search Params',
  'JavaScript Object',
  'PHP Array',
  'JSON Lines',
  'Base64',
  'Escaped String',
  'SQL INSERT',
  'HTML Table',
]
export const inputs = ['JSON', ...formats.filter((name) => name !== 'SQL INSERT'), 'PHP Serialized']
export const extensions: Record<string, string> = {
  YAML: 'yaml',
  XML: 'xml',
  CSV: 'csv',
  Excel: 'xlsx',
  'Markdown Table': 'md',
  TOML: 'toml',
  'JavaScript Object': 'js',
  'PHP Array': 'php',
  'JSON Lines': 'jsonl',
  'SQL INSERT': 'sql',
  'HTML Table': 'html',
  JSON: 'json',
}

function xml(value: Value, key?: string): string {
  const tag = kind(value)
  const attr = key === undefined ? '' : ' key="' + html(JSON.stringify(key)) + '"'
  let body: string
  if (Array.isArray(value)) body = value.map((v) => xml(v)).join('')
  else if (record(value))
    body = Object.entries(value)
      .map(([k, v]) => xml(v, k))
      .join('')
  else body = html(print(value))
  return '<' + tag + attr + '>' + body + '</' + tag + '>'
}

function parseXml(source: string, table = false) {
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error('DTD и объявления сущностей не поддерживаются.')
  const doc = new DOMParser().parseFromString(source, 'application/xml')
  if (doc.querySelector('parsererror'))
    throw new Error('Некорректный XML. Для таблицы используйте разметку HTML Table.')
  if (table)
    return fromRows(
      [...doc.querySelectorAll('tr')].map((tr) => [...tr.children].map((cell) => cell.textContent ?? '')),
    )
  function convert(element: Element): Value {
    const nodes = [...element.children]
    if (element.tagName === 'array') return nodes.map(convert)
    if (element.tagName === 'object' && nodes.every((n) => n.hasAttribute('key'))) {
      return Object.fromEntries(nodes.map((n) => [JSON.parse(n.getAttribute('key')!), convert(n)]))
    }
    if (!nodes.length && ['string', 'number', 'boolean', 'null'].includes(element.tagName))
      return read(element.textContent ?? '')
    if (!nodes.length && !element.attributes.length) return element.textContent ?? ''
    const fields: Record<string, Value> = Object.create(null)
    for (const attr of element.attributes) fields['@' + attr.name] = attr.value
    for (const n of nodes) {
      const current = fields[n.tagName]
      const child = convert(n)
      fields[n.tagName] =
        current === undefined ? child : Array.isArray(current) ? [...current, child] : [current, child]
    }
    if (!nodes.length) fields['#text'] = element.textContent ?? ''
    return fields
  }
  return convert(doc.documentElement)
}

function yaml(value: Value, depth = 0): string {
  const indent = '  '.repeat(depth)
  const child = (item: Value) => {
    const block = (Array.isArray(item) || record(item)) && Object.keys(item).length
    return block ? '\n' + yaml(item, depth + 1) : ' ' + print(item)
  }
  if (Array.isArray(value) && value.length) return value.map((v) => indent + '-' + child(v)).join('\n')
  if (record(value) && Object.keys(value).length)
    return Object.entries(value)
      .map(([k, v]) => indent + JSON.stringify(k) + ':' + child(v))
      .join('\n')
  return print(value)
}

function toml(value: Value, root = true): string {
  if (value === null) throw new Error('TOML не поддерживает null. Выберите другой формат.')
  if (root && !record(value)) throw new Error('Для TOML нужен объект в корне.')
  if (record(value)) {
    const lines = Object.entries(value).map(([k, v]) => JSON.stringify(k) + ' = ' + toml(v, false))
    return root ? lines.join('\n') : '{ ' + lines.join(', ') + ' }'
  }
  if (Array.isArray(value)) return '[' + value.map((v) => toml(v, false)).join(', ') + ']'
  return print(value)
}

function encode(text: string) {
  const bytes = new TextEncoder().encode(text)
  let result = ''
  for (let i = 0; i < bytes.length; i += 8192) result += String.fromCharCode(...bytes.slice(i, i + 8192))
  return btoa(result)
}

export function convertTo(value: Value, format: string, name = 'items') {
  switch (format) {
    case 'JSON':
      return print(value, true)
    case 'YAML':
      return yaml(value)
    case 'TOML':
      return toml(value)
    case 'XML':
      return xml(value)
    case 'PHP Array':
      return phpArray(value)
    case 'JavaScript Object':
      return print(value, true).replace(/^(\s*)"([a-zA-Z_$][\w$]*)":/gm, '$1$2:')
    case 'Base64':
      return encode(print(value))
    case 'Escaped String':
      return JSON.stringify(print(value))
    case 'JSON Lines':
      return (Array.isArray(value) ? value : [value]).map((v) => print(v)).join('\n')
    case 'URL Search Params': {
      if (!record(value)) throw new Error('Для параметров URL нужен объект.')
      const params = new URLSearchParams()
      for (const [k, v] of Object.entries(value)) params.append(k, typeof v === 'string' ? v : print(v))
      return params.toString()
    }
    case 'CSV':
    case 'HTML Table':
    case 'SQL INSERT':
    case 'Markdown Table':
      return exportTable(value, format, name)
    default:
      throw new Error('Неизвестный формат')
  }
}

export function convertFrom(source: string, format: string): Value {
  const text = source.trim()
  switch (format) {
    case 'JSON':
      return read(text)
    case 'XML':
      return read(print(parseXml(text)))
    case 'HTML Table':
      return read(print(parseXml(text, true)))
    case 'CSV':
      return read(print(parseCsv(text)))
    case 'Markdown Table':
      return read(print(parseMarkdown(text)))
    case 'YAML':
      return read(print(yamlParse(text, { intAsBigInt: true, maxAliasCount: 50 })))
    case 'TOML':
      return read(print(tomlParse(text, { integersAsBigInt: true })))
    case 'PHP Serialized':
      return readSerialized(text)
    case 'PHP Array':
      return readPhpArray(text)
    case 'JavaScript Object':
      return read(repair(text))
    case 'Escaped String': {
      const value = read(text)
      if (typeof value !== 'string') throw new Error('Нужна строка с JSON в кавычках.')
      return read(value)
    }
    case 'JSON Lines':
      return text.split(/\r?\n/).map((line, i) => {
        try {
          return read(line)
        } catch {
          throw new Error('Ошибка JSON в строке ' + (i + 1))
        }
      })
    case 'Base64':
      return read(
        new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0))),
      )
    case 'URL Search Params': {
      const params = new URLSearchParams(text)
      return Object.fromEntries(
        [...new Set(params.keys())].map((k) => {
          const values = params.getAll(k)
          return [k, values.length === 1 ? values[0] : values]
        }),
      )
    }
    default:
      throw new Error('Выберите исходный формат')
  }
}

// Подстановки используют JSON Pointer. Выражения из шаблона никогда не исполняются.
export function templateExport(value: Value, template: string) {
  return (Array.isArray(value) ? value : [value])
    .map((row, i) =>
      template.replace(/\{\{([^{}]*)\}\}/g, (_, path: string) => {
        const token = path.trim()
        if (token === '#') return String(i + 1)
        const field = pick(row, token)
        return typeof field === 'string' ? field : print(field)
      }),
    )
    .join('\n')
}
