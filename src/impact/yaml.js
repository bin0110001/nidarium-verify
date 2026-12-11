// Small YAML subset parser for the versioned impact configuration. It supports
// nested mappings and sequences, quoted and plain scalars and inline arrays.
// Anchors, tags, aliases and block scalars are rejected instead of guessed.

export class YamlError extends Error {
  constructor(message, line) {
    super(line ? `${message} (line ${line})` : message);
    this.name = 'YamlError';
  }
}

function stripComment(line) {
  let single = false;
  let double = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    const previous = line[index - 1];
    if (character === "'" && !double && previous !== '\\') single = !single;
    else if (character === '"' && !single && previous !== '\\') double = !double;
    else if (character === '#' && !single && !double && (index === 0 || /\s/.test(previous))) {
      return line.slice(0, index);
    }
  }
  return line;
}

function tokenize(text) {
  const tokens = [];
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  lines.forEach((raw, offset) => {
    if (/^\s*$/.test(raw) || /^\s*#/.test(raw) || /^\s*---\s*$/.test(raw) || /^\s*\.\.\.\s*$/.test(raw)) return;
    const leading = /^[ \t]*/.exec(raw)[0];
    if (leading.includes('\t')) throw new YamlError('Tabs are not allowed for indentation', offset + 1);
    const content = stripComment(raw.slice(leading.length)).trimEnd();
    if (content === '') return;
    tokens.push({indent: leading.length, text: content, line: offset + 1});
  });
  return tokens;
}

function splitKeyValue(text, line) {
  let single = false;
  let double = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "'" && !double && text[index - 1] !== '\\') single = !single;
    else if (character === '"' && !single && text[index - 1] !== '\\') double = !double;
    else if (character === ':' && !single && !double) {
      const next = text[index + 1];
      if (next === undefined || next === ' ' || next === '\t') {
        const key = text.slice(0, index).trim();
        if (!key) throw new YamlError('Missing mapping key', line);
        return {key, value: text.slice(index + 1).trim()};
      }
    }
  }
  throw new YamlError(`Expected "key: value", got "${text}"`, line);
}

function splitFlow(text) {
  const parts = [];
  let current = '';
  let single = false;
  let double = false;
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "'" && !double && text[index - 1] !== '\\') single = !single;
    else if (character === '"' && !single && text[index - 1] !== '\\') double = !double;
    else if (!single && !double && (character === '[' || character === '{')) depth += 1;
    else if (!single && !double && (character === ']' || character === '}')) depth -= 1;
    if (character === ',' && !single && !double && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += character;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function parseScalar(text, line) {
  const value = text.trim();
  if (value === '') return null;
  if (/^"(?:[^"\\]|\\.)*"$/.test(value)) {
    try {
      return JSON.parse(value);
    } catch {
      throw new YamlError('Invalid double-quoted string', line);
    }
  }
  if (/^'(?:[^']|'')*'$/.test(value)) return value.slice(1, -1).replace(/''/g, "'");
  if (value === '[]') return [];
  if (value === '{}') return {};
  if (value.startsWith('[') && value.endsWith(']')) {
    return splitFlow(value.slice(1, -1)).map((part) => parseScalar(part, line));
  }
  if (value.startsWith('{') || value.startsWith('|') || value.startsWith('>') || value.startsWith('&') || value.startsWith('*')) {
    throw new YamlError(`Unsupported YAML construct "${value}"`, line);
  }
  if ((value.startsWith('[') !== value.endsWith(']')) || (value.startsWith('{') !== value.endsWith('}'))) {
    throw new YamlError(`Unclosed flow value "${value}"`, line);
  }
  if (/^(true|false)$/i.test(value)) return value.toLowerCase() === 'true';
  if (/^(null|~)$/i.test(value)) return null;
  if (/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)) return Number(value);
  if (value.includes(': ') || value.includes(' #')) throw new YamlError(`Quote the value "${value}"`, line);
  return value;
}

function isSequence(text) {
  return text === '-' || text.startsWith('- ');
}

function parseBlock(tokens, index, indent) {
  if (index >= tokens.length || tokens[index].indent < indent) return [null, index];
  if (tokens[index].indent > indent) throw new YamlError('Unexpected indentation', tokens[index].line);
  return isSequence(tokens[index].text)
    ? parseSequence(tokens, index, indent)
    : parseMap(tokens, index, indent, null);
}

function nestedValue(tokens, index, indent, inline, line) {
  if (inline !== '') return [parseScalar(inline, line), index];
  if (index < tokens.length && tokens[index].indent > indent) return parseBlock(tokens, index, tokens[index].indent);
  return [null, index];
}

function parseSequence(tokens, index, indent) {
  const values = [];
  while (index < tokens.length && tokens[index].indent === indent && isSequence(tokens[index].text)) {
    const token = tokens[index];
    const rest = token.text.slice(1).trim();
    index += 1;
    if (rest === '') {
      if (index < tokens.length && tokens[index].indent > indent) {
        const parsed = parseBlock(tokens, index, tokens[index].indent);
        values.push(parsed[0]);
        index = parsed[1];
      } else {
        values.push(null);
      }
    } else if (/(?:^|\s)[^'":]+:(\s|$)/.test(rest)) {
      const parsed = parseMap(tokens, index, indent + 2, rest, token.line);
      values.push(parsed[0]);
      index = parsed[1];
    } else {
      values.push(parseScalar(rest, token.line));
    }
  }
  if (index < tokens.length && tokens[index].indent === indent) throw new YamlError('Mixed sequence and mapping entries', tokens[index].line);
  return [values, index];
}

function parseMap(tokens, index, indent, firstPair, firstLine) {
  const result = {};
  const assign = (key, value, line) => {
    if (Object.hasOwn(result, key)) throw new YamlError(`Duplicate key "${key}"`, line);
    result[key] = value;
  };
  if (firstPair !== null) {
    const pair = splitKeyValue(firstPair, firstLine);
    const parsed = nestedValue(tokens, index, indent, pair.value, firstLine);
    assign(pair.key, parsed[0], firstLine);
    index = parsed[1];
  }
  while (index < tokens.length && tokens[index].indent === indent) {
    const token = tokens[index];
    if (isSequence(token.text)) throw new YamlError('Unexpected sequence entry in a mapping', token.line);
    const pair = splitKeyValue(token.text, token.line);
    index += 1;
    const parsed = nestedValue(tokens, index, indent, pair.value, token.line);
    assign(pair.key, parsed[0], token.line);
    index = parsed[1];
  }
  if (index < tokens.length && tokens[index].indent > indent) throw new YamlError('Unexpected indentation', tokens[index].line);
  return [result, index];
}

export function parseYaml(text) {
  const tokens = tokenize(text);
  if (tokens.length === 0) return {};
  const parsed = parseBlock(tokens, 0, tokens[0].indent);
  if (parsed[1] !== tokens.length) throw new YamlError('Unexpected content', tokens[parsed[1]].line);
  if (parsed[0] === null || typeof parsed[0] !== 'object' || Array.isArray(parsed[0])) {
    throw new YamlError('The configuration root must be a mapping', tokens[0].line);
  }
  return parsed[0];
}
