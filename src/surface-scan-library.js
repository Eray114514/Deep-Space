// One in-flight manifest per scan collection. Long shader compilation or a
// network interruption during landing can consume the first timeout. A
// failed optional download must not disable every subsequent landing.
export function scanManifest(section, directory, request = globalThis.fetch) {
  let pending;
  const load = async (base) => {
    for (const timeout of [8000, 20000]) {
      try {
        const response = await request(base + 'manifest.json', {
          cache: 'no-cache', signal: AbortSignal.timeout(timeout),
        });
        if (response.status === 408 || response.status >= 500) continue;
        if (!response.ok) return null;
        const json = await response.json();
        return json?.[section] ? { base, [section]: json[section], loaded: new Map() } : null;
      } catch (error) {
        if (error instanceof SyntaxError) return null;
      }
    }
    return null;
  };
  return () => {
    if (pending) return pending;
    const base = directory();
    if (!base) return Promise.resolve(null);
    pending = load(base).then(library => {
      if (!library) pending = null;
      return library;
    });
    return pending;
  };
}
