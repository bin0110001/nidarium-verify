// Structural reader for the TRX and JUnit subsets. Never resolve external entities.
export function scanReportXml(text, open, close = () => {}) {
  const stack = [];
  let incomplete = false, roots = 0;
  const tags = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([\w:.-]+)((?:[^<>"']|"[^"<]*"|'[^'<]*')*)>/y;
  const attribute = /\s+([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  let index = 0;
  while (index < text.length) {
    const next = text.indexOf('<', index);
    if (!stack.length && text.slice(index, next < 0 ? text.length : next).trim()) incomplete = true;
    if (next < 0) break;
    tags.lastIndex = next;
    const tag = tags.exec(text);
    if (!tag) { incomplete = true; break; }
    index = tags.lastIndex;
    const [, closing, name, body] = tag;
    if (!name) continue;
    if (closing) {
      if (stack.pop() !== name || body.trim()) incomplete = true;
      else close(name);
      continue;
    }
    const attrs = Object.create(null);
    attribute.lastIndex = 0;
    let offset = 0, match;
    while ((match = attribute.exec(body))) {
      if (Object.hasOwn(attrs, match[1])) incomplete = true;
      attrs[match[1]] = match[2] ?? match[3];
      offset = attribute.lastIndex;
    }
    const tail = body.slice(offset).trim();
    if (tail && tail !== '/') incomplete = true;
    const parent = stack.at(-1);
    if (!parent) roots++;
    open(name, attrs, parent, stack.length);
    if (tail !== '/') stack.push(name);
    else close(name);
  }
  return !incomplete && !stack.length && roots === 1;
}
