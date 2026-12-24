import { parseTree, type Node, type ParseError } from 'jsonc-parser'

const errors: Record<number, string> = {
  1: 'Недопустимый символ', 2: 'Некорректное число', 3: 'Ожидается имя свойства',
  4: 'Ожидается значение', 5: 'Ожидается двоеточие', 6: 'Ожидается запятая',
  7: 'Ожидается }', 8: 'Ожидается ]', 9: 'Лишние данные после JSON',
  10: 'Комментарии запрещены', 11: 'Незакрытый комментарий', 12: 'Незакрытая строка',
  13: 'Незаконченное число', 14: 'Ошибка Unicode', 15: 'Ошибка экранирования',
  16: 'Недопустимый символ',
}

export function analyze(text: string) {
  const issues: ParseError[] = []
  const root = parseTree(text, issues, { disallowComments: true, allowTrailingComma: false })
  const issue = issues[0]
  if (issue || !root) {
    const lines = text.slice(0, issue?.offset ?? 0).split('\n')
    const message = errors[issue?.error] ?? 'Ожидается JSON'
    return { error: message + ' · ' + lines.length + ':' + (lines[lines.length - 1].length + 1) }
  }
  const duplicates = new Set<string>()
  function visit(node: Node) {
    const keys = new Set<string>()
    for (const child of node.children ?? []) {
      if (child.type === 'property') {
        const key = child.children![0].value
        if (keys.has(key)) duplicates.add(key)
        keys.add(key)
      }
      visit(child)
    }
  }
  visit(root)
  return { root, error: '', warning: duplicates.size ? 'Повтор ключей: ' + [...duplicates].join(', ') : '' }
}

export function raw(text: string, node: Node) {
  return text.slice(node.offset, node.offset + node.length)
}

// Используем исходные токены, чтобы сохранить большие числа, дубли и экранирование.
export function render(text: string, node: Node, compact = false, depth = 0): string {
  if (node.type === 'property') {
    const [key, value] = node.children!
    return raw(text, key) + (compact ? ':' : ': ') + render(text, value, compact, depth)
  }
  if (node.type !== 'object' && node.type !== 'array') return raw(text, node)
  const [left, right] = node.type === 'array' ? '[]' : '{}'
  if (!node.children?.length) return left + right
  const indent = compact ? '' : '\n' + '  '.repeat(depth)
  const next = compact ? '' : indent + '  '
  const entries = node.children.map(child => render(text, child, compact, depth + 1))
  return left + next + entries.join(',' + next) + indent + right
}

export function valueOfNode(node: Node): Node {
  return node.type === 'property' ? node.children![1] : node
}

export function atCursor(node: Node, position: number): Node {
  if (node.type === 'property') return atCursor(valueOfNode(node), position)
  const child = node.children?.find(item =>
    item.offset <= position && position <= item.offset + item.length)
  return child ? atCursor(child, position) : node
}

export function paths(node: Node) {
  let path = ''
  let pointer = ''
  while (node.parent) {
    const parent: Node = node.parent
    if (parent.type === 'property') {
      const key: string = parent.children![0].value
      path = '[' + JSON.stringify(key) + ']' + path
      pointer = '/' + key.replaceAll('~', '~0').replaceAll('/', '~1') + pointer
    } else if (parent.type === 'array') {
      const index = parent.children!.indexOf(node)
      path = '[' + index + ']' + path
      pointer = '/' + index + pointer
    }
    node = parent
  }
  return { path: '$' + path, pointer }
}

export function removeRange(node: Node) {
  const item = node.parent?.type === 'property' ? node.parent : node
  const siblings = item.parent!.children!
  const index = siblings.indexOf(item)
  const next = siblings[index + 1]
  const previous = siblings[index - 1]
  return {
    from: !next && previous ? previous.offset + previous.length : item.offset,
    to: next ? next.offset : item.offset + item.length,
  }
}
