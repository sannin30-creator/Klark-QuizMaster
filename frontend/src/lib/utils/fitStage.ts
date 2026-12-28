/** Shrinks what stands on the projector until all of it is on the screen. Full-screen pictures are not touched. */
export function fitStage(stage: HTMLElement) {
  let frame = 0;
  const parts = (node: Element = stage): HTMLElement[] => [...node.children].flatMap((child) => {
    if (!(child instanceof HTMLElement) || getComputedStyle(child).position === "fixed") return [];
    return child.querySelector("img.cover, img.qimg, img.intro-image") ? parts(child) : [child];
  });
  function fit() {
    frame = 0;
    const list = parts();
    list.forEach((part) => (part.style.zoom = ""));
    for (let zoom = 1; zoom > 0.45; zoom -= 0.05) {
      const boxes = list.map((part) => part.getBoundingClientRect()).filter((box) => box.height > 0);
      if (!boxes.length) return;
      const height = Math.max(...boxes.map((box) => box.bottom)) - Math.min(...boxes.map((box) => box.top));
      if (height <= stage.clientHeight * 0.97) return;
      list.forEach((part) => (part.style.zoom = String(zoom - 0.05)));
    }
  }
  const later = () => { if (!frame) frame = requestAnimationFrame(fit); };
  const content = new MutationObserver(later);
  content.observe(stage, { childList: true, subtree: true, characterData: true });
  const size = new ResizeObserver(later);
  size.observe(stage);
  stage.addEventListener("load", later, true); // pictures that arrive later
  void document.fonts?.ready.then(later);
  later();
  return { destroy() { content.disconnect(); size.disconnect(); stage.removeEventListener("load", later, true); cancelAnimationFrame(frame); } };
}
