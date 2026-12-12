// Three assets can outlive a view (e.g. portal previews), and a view can
// outlive the assets. Detach listeners whichever side is disposed first.
// Never keep the asset alive simply to be able to enumerate its listener.
export class ResourceOwners {
  constructor(release) {
    this.sources = new Set();
    this.references = new WeakMap();
    this.release = release;
    this.onDispose = event => this.remove(event.target);
    this.sweepAt = 128;
  }

  watch(source) {
    if (this.references.has(source)) return;
    if (this.sources.size >= this.sweepAt) {
      for (const ref of this.sources) if (!ref.deref()) this.sources.delete(ref);
      this.sweepAt = Math.max(128, this.sources.size * 2);
    }
    const ref = new WeakRef(source);
    this.sources.add(ref);
    this.references.set(source, ref);
    source.addEventListener('dispose', this.onDispose);
  }

  remove(source) {
    if (!this.sources.delete(this.references.get(source))) return;
    this.references.delete(source);
    source.removeEventListener('dispose', this.onDispose);
    this.release(source);
  }

  dispose() {
    for (const ref of this.sources) {
      const source = ref.deref();
      if (source) this.remove(source);
    }
    this.sources.clear();
  }
}
