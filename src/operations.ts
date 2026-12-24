import type { Node } from 'jsonc-parser'
import { getNodePath } from 'jsonc-parser'

import { analyze, paths, raw, render, valueOfNode } from './json'

export function keyOf(node: Node) {
  return getNodePath(node).at(-1) ?? '$'
}

export function pathFormats(node: Node) {
  const keys = getNodePath(node)
  const { path, pointer } = paths(node)
  const identifier = (key: unknown) => typeof key === 'string' && /^[a-zA-Z_$][\w$]*$/.test(key)
  const js = (optional: boolean) =>
    keys.reduce<string>((out, key, i) => {
      if (!i && identifier(key)) return String(key)
      const prefix = out || 'obj'
      if (identifier(key)) return prefix + (optional ? '?.' : '.') + key
      return prefix + (optional ? '?.' : '') + '[' + JSON.stringify(key) + ']'
    }, '') || 'obj'
  const first = typeof keys[0] === 'string' && /^[a-zA-Z_]\w*$/.test(keys[0])
  const base = first ? keys[0] : 'obj'
  const tail = keys.slice(first ? 1 : 0)
  return {
    JSONPath: path,
    'JSON Pointer': pointer,
    JavaScript: js(false),
    'Optional chaining': js(true),
    PHP:
      '$' +
      base +
      tail
        .map((key) =>
          typeof key === 'number'
            ? '[' + key + ']'
            : "['" + key.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "']",
        )
        .join(''),
    Python: base + tail.map((key) => '[' + JSON.stringify(key) + ']').join(''),
    Lodash: '_.get(obj, ' + JSON.stringify(keys) + ')',
    'Массив ключей': JSON.stringify(keys),
  }
}

export function children(node: Node) {
  return (node.children ?? []).map(valueOfNode)
}

export function walk(root: Node): Node[] {
  const result: Node[] = []
  function visit(node: Node) {
    result.push(node)
    children(node).forEach(visit)
  }
  visit(root)
  return result
}

export function filterNodes(
  root: Node,
  text: string,
  query: string,
  scope: string,
  type: string,
  exact: boolean,
  regex: boolean,
) {
  const pattern = regex ? new RegExp(query, exact ? '' : 'i') : null
  const match = (value: string) =>
    pattern
      ? pattern.test(value)
      : exact
        ? value.includes(query)
        : value.toLowerCase().includes(query.toLowerCase())
  return walk(root).filter((node) => {
    if (type && node.type !== type) return false
    const hasKey = node.parent?.type === 'property'
    const scalar = !node.children
    if (!query && type && scope === 'all') return true
    const keyMatch = scope !== 'values' && hasKey && match(String(keyOf(node)))
    const valueMatch =
      scope !== 'keys' &&
      ((!query && !!type) || (scalar && match(node.type === 'string' ? node.value : raw(text, node))))
    return keyMatch || valueMatch
  })
}

export function nested(node: Node): string | undefined {
  if (node.type !== 'string') return
  const text = node.value.trim()
  if (!text || analyze(text).error) return
  return text
}

export function expand(text: string, depth = 0): string {
  if (depth > 64) throw new Error('Слишком много уровней экранирования')
  const root = analyze(text).root
  if (!root) return text
  let output = text
  for (const node of walk(root).reverse()) {
    const inner = nested(node)
    if (inner !== undefined) {
      output =
        output.slice(0, node.offset) + expand(inner, depth + 1) + output.slice(node.offset + node.length)
    }
  }
  return output
}

export function escapeText(text: string) {
  return JSON.stringify(text).slice(1, -1)
}

export function unescapeText(text: string): string {
  const { root } = analyze(text)
  // Готовый объект может содержать экранирование внутри полей. Его не трогаем.
  if (root) return root.type === 'string' ? root.value : text
  if (!text.includes('\\')) return text

  // У фрагментов из логов встречаются настоящие переносы строк и табуляция.
  // Декодируем только escape-последовательности, не заключая весь фрагмент в кавычки.
  return text.replace(/\\(?:u[\da-fA-F]{4}|["\\/bfnrt]|[\s\S]|$)/g, (sequence) => {
    try {
      return JSON.parse('"' + sequence + '"')
    } catch {
      throw new Error('Проверьте обратные косые черты в выделенном тексте.')
    }
  })
}

const secret =
  /password|passwd|secret|token|authorization|cookie|api[_-]?key|private[_-]?key|email|phone|пароль/i

export function sensitive(node: Node) {
  return getNodePath(node).some((part) => typeof part === 'string' && secret.test(part))
}

export function masked(text: string, root: Node): string {
  if (sensitive(root)) return '"***"'
  if (root.type === 'string') {
    const inner = nested(root)
    if (inner && /^[{[]/.test(inner)) return JSON.stringify(masked(inner, analyze(inner).root!))
  }
  let output = raw(text, root)
  for (const child of children(root).reverse()) {
    const start = child.offset - root.offset
    output = output.slice(0, start) + masked(text, child) + output.slice(start + child.length)
  }
  return output
}

// Внутри объекта перемещаем ключ вместе со значением. Массивы содержат только значения.
export function moveBefore(text: string, source: Node, target: Node) {
  const item = (n: Node) => (n.parent?.type === 'property' ? n.parent : n)
  const from = item(source)
  const to = item(target)
  const parent = from.parent
  if (!parent || parent !== to.parent || from === to) return text
  const list = parent.children!.filter((child) => child !== from)
  list.splice(list.indexOf(to), 0, from)
  const changed =
    text.slice(0, parent.offset + 1) +
    list.map((n) => raw(text, n)).join(',') +
    text.slice(parent.offset + parent.length - 1)
  return render(changed, analyze(changed).root!)
}
