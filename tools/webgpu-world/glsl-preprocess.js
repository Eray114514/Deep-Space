// Minimal GLSL preprocessor for translation sources: evaluates #if / #ifdef /
// #ifndef / #elif / #else / #endif against the program's own #defines and
// drops inactive branches. #define lines are kept (the translator turns them
// into WGSL constants or inlines them); macro bodies are not expanded.
export function preprocessGLSL(source, extraDefines = {}) {
  const defines = new Map(Object.entries(extraDefines).map(([k, v]) => [k, String(v)]));
  const out = [];
  const stack = [];          // { active, taken }
  const active = () => stack.every((s) => s.active);

  const evalExpr = (expr) => {
    // defined(X) / defined X -> 1/0, then substitute macros (repeatedly).
    let e = expr.replace(/defined\s*\(\s*(\w+)\s*\)|defined\s+(\w+)/g,
      (_, a, b) => (defines.has(a || b) ? '1' : '0'));
    for (let i = 0; i < 8; i++) {
      const next = e.replace(/\b[A-Za-z_]\w*\b/g, (name) => (defines.has(name) ? `(${defines.get(name) || '0'})` : '0'));
      if (next === e) break;
      e = next;
    }
    e = e.replace(/\b(\d+)[uU]\b/g, '$1');
    if (!/^[\d\s()+\-*/%<>=!&|.~^]*$/.test(e)) throw new Error(`Unsupported #if expression: ${expr} -> ${e}`);
    // eslint-disable-next-line no-new-func
    return Boolean(Function(`return (${e});`)());
  };

  for (const raw of source.split('\n')) {
    const line = raw.trim();
    const m = line.match(/^#\s*(\w+)\s*(.*)$/);
    if (m) {
      const [, directive, rest] = m;
      if (directive === 'ifdef' || directive === 'ifndef' || directive === 'if') {
        const parentActive = active();
        let cond = false;
        if (parentActive) {
          if (directive === 'ifdef') cond = defines.has(rest.trim());
          else if (directive === 'ifndef') cond = !defines.has(rest.trim());
          else cond = evalExpr(rest);
        }
        stack.push({ active: parentActive && cond, taken: cond, parentActive });
        continue;
      }
      if (directive === 'elif') {
        const top = stack[stack.length - 1];
        const cond = !top.taken && top.parentActive && evalExpr(rest);
        top.active = cond;
        top.taken ||= cond;
        continue;
      }
      if (directive === 'else') {
        const top = stack[stack.length - 1];
        top.active = !top.taken && top.parentActive;
        top.taken = true;
        continue;
      }
      if (directive === 'endif') { stack.pop(); continue; }
      if (!active()) continue;
      if (directive === 'define') {
        const d = rest.match(/^(\w+)(\([^)]*\))?\s*(.*)$/);
        if (d && !d[2]) defines.set(d[1], d[3].trim());
        else if (d) defines.set(d[1], '1');
        out.push(raw);
        continue;
      }
      if (directive === 'undef') { defines.delete(rest.trim()); continue; }
      out.push(raw);   // #version, #extension, #pragma, precision handled by the translator
      continue;
    }
    if (active()) out.push(raw);
  }
  if (stack.length) throw new Error('Unbalanced #if in GLSL source');
  // Collapse runs of blank lines left by removed branches.
  return out.join('\n').replace(/\n\s*\n(\s*\n)+/g, '\n\n');
}
