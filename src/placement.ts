export class Placement {
  private resized: {
    element: HTMLElement;
    original: string;
    priority: string;
    applied: string;
  } | null = null;

  restore(): void {
    const state = this.resized;
    if (state && state.element.style.getPropertyValue('scale') === state.applied) {
      if (state.original)
        state.element.style.setProperty('scale', state.original, state.priority);
      else state.element.style.removeProperty('scale');
    }
    this.resized = null;
  }

  update(
    elements: HTMLElement[],
    video: HTMLVideoElement,
    container: HTMLElement,
  ): boolean {
    this.restore();
    const fixed = elements.filter((element) => element.dataset.position !== 'author');
    if (!fixed.length) return true;
    const bottom = fixed.filter((element) => element.dataset.position === 'bottom');
    for (const element of fixed)
      element.style.cssText =
        'position:fixed;z-index:2147483646;transform:translateX(-50%);width:max-content;text-align:center;pointer-events:none;margin:0;';
    const baseline = video.getBoundingClientRect();
    const computed = getComputedStyle(container);
    const scales =
      computed.scale === 'none' ? [1, 1] : computed.scale.split(' ').map(Number);
    const scaleX = scales[0] ?? 1;
    const scaleY = scales[1] ?? scaleX;
    const originY = Number.parseFloat(computed.transformOrigin.split(' ')[1] ?? '0');
    const bottomGain =
      baseline.bottom - (container.getBoundingClientRect().top + originY * scaleY);
    let factor = 1;
    for (let attempt = 0; attempt < 5; attempt++) {
      const rect = video.getBoundingClientRect();
      for (const element of fixed)
        element.style.maxWidth = `${Math.max(80, Math.min(480, rect.width - 20, innerWidth - 16))}px`;
      const height = bottom.reduce(
        (sum, element) => sum + element.getBoundingClientRect().height + 5,
        -5,
      );
      const overflow = rect.bottom + 8 + height - (innerHeight - 8);
      if (!bottom.length || overflow <= 0.5) {
        let topY = Math.max(8, rect.top + 12);
        let bottomY = rect.bottom + 8;
        for (const element of fixed) {
          const top = element.dataset.position === 'top';
          element.style.left = `${rect.left + rect.width / 2}px`;
          element.style.top = `${top ? topY : bottomY}px`;
          const step = element.getBoundingClientRect().height + 5;
          if (top) topY += step;
          else bottomY += step;
        }
        return true;
      }
      if (bottomGain <= 0 || !Number.isFinite(scaleX + scaleY)) break;
      factor -= (overflow + 1) / bottomGain;
      if (factor < Math.max(0.35, 121 / baseline.height)) break;
      if (!this.resized) {
        this.resized = {
          element: container,
          original: container.style.getPropertyValue('scale'),
          priority: container.style.getPropertyPriority('scale'),
          applied: '',
        };
      }
      container.style.setProperty(
        'scale',
        `${scaleX * factor} ${scaleY * factor}`,
        'important',
      );
      this.resized.applied = container.style.getPropertyValue('scale');
    }
    this.restore();
    // Avoid a remove/reinsert loop when the available viewport is too small.
    for (const element of bottom) element.style.visibility = 'hidden';
    if (bottom.length)
      this.update(
        fixed.filter((element) => element.dataset.position === 'top'),
        video,
        container,
      );
    return false;
  }
}
