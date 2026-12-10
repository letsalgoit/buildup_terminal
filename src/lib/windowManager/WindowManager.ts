import { liveConnection } from "../live/singleton";

export interface WindowSelection {
  /** Window content type - "chain" (default) is the option-chain analysis window; "futures-board"
   * is the dedicated live futures board; "market-capital" is the bullish/bearish capital tool. */
  kind: "chain" | "futures-board" | "market-capital";
  symbol: string | null;
  instrumentId: number | null;
  expiry: string | null;
  futExpiry: string | null;
  date: string | null;
  interval: number;
  mode: "live" | "back";
}

export interface WindowGeometry {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface WindowContentController {
  el: HTMLElement;
  render(): void;
  onMinimize?(): void;
  onRestore?(): void;
  destroy?(): void;
}

export interface WindowRecord {
  id: string;
  el: HTMLElement;
  state: "normal" | "minimized";
  selection: WindowSelection;
  controller: WindowContentController | null;
  chipEl: HTMLButtonElement | null;
}

const DEFAULT_WIDTH = 920;
const DEFAULT_HEIGHT = 560;
const CASCADE_OFFSET = 28;
const MIN_WIDTH = 420;
const MIN_HEIGHT = 240;
const TITLEBAR_GRAB_MARGIN = 30;

export type ContentFactory = (record: WindowRecord, opts: { onTitleChange: (symbol: string) => void }) => WindowContentController;

/**
 * Ported logic-for-logic from Buildup_v1's desktop/ui/js/windowManager.js - the same proven
 * floating-window mechanics (cascade positioning, rAF-batched drag/resize, minimize-to-taskbar,
 * layout persistence), deliberately kept as plain imperative DOM code rather than React state,
 * for the same reason v1 did it this way: dragging/resizing at 60fps by writing React state on
 * every mousemove would force a re-render per frame, which is exactly what v1's own rAF-batching
 * comment says was the actual cause of "dragging doesn't feel smooth" before it was fixed there.
 * React only mounts/unmounts each window's CONTENT (see windows/AnalysisWindow) into the body
 * div this class creates - the window chrome itself (position/size/z-index) is untouched by React.
 */
export class WindowManager {
  windows = new Map<string, WindowRecord>();
  onChange: (() => void) | null = null;

  private nextWindowId = 1;
  private nextZ = 10;

  constructor(
    private readonly desktopEl: HTMLElement,
    private readonly taskbarEl: HTMLElement,
    private readonly contentFactory: ContentFactory,
  ) {}

  createWindow(initialSelection: Partial<WindowSelection> = {}, geometry: Partial<WindowGeometry> | null = null): WindowRecord {
    const id = `w${this.nextWindowId++}`;
    const index = this.windows.size;
    const el = document.createElement("div");
    el.className = "dw-window";
    el.style.left = `${geometry?.left ?? 24 + (index % 8) * CASCADE_OFFSET}px`;
    el.style.top = `${geometry?.top ?? 24 + (index % 8) * CASCADE_OFFSET}px`;
    el.style.width = `${geometry?.width ?? DEFAULT_WIDTH}px`;
    el.style.height = `${geometry?.height ?? DEFAULT_HEIGHT}px`;

    el.innerHTML = `
      <div class="dw-titlebar" data-role="titlebar">
        <span class="dw-title" data-role="title">New Window</span>
        <span class="dw-controls">
          <button class="dw-btn" data-role="minimize" title="Minimize">&#95;</button>
          <button class="dw-btn dw-btn-close" data-role="close" title="Close">&times;</button>
        </span>
      </div>
      <div class="dw-body" data-role="body"></div>
      <div class="dw-resize-handle" data-role="resize"></div>
    `;
    this.desktopEl.appendChild(el);

    const record: WindowRecord = {
      id,
      el,
      state: "normal",
      selection: { kind: "chain", symbol: null, instrumentId: null, expiry: null, futExpiry: null, date: null, interval: 5, mode: "live", ...initialSelection },
      controller: null,
      chipEl: null,
    };
    this.windows.set(id, record);

    record.controller = this.contentFactory(record, { onTitleChange: (symbol) => this.setTitle(id, symbol) });
    el.querySelector('[data-role="body"]')!.appendChild(record.controller.el);
    record.controller.render();

    this.wireChrome(record);
    this.bringToFront(id);
    this.onChange?.();
    return record;
  }

  private wireChrome(record: WindowRecord): void {
    const { el } = record;
    el.addEventListener("mousedown", () => this.bringToFront(record.id), { capture: true });
    el.querySelector('[data-role="close"]')!.addEventListener("click", () => this.close(record.id));
    el.querySelector('[data-role="minimize"]')!.addEventListener("click", () => this.minimize(record.id));

    const titlebar = el.querySelector('[data-role="titlebar"]') as HTMLElement;
    titlebar.addEventListener("mousedown", (e) => this.startDrag(record, e));

    const handle = el.querySelector('[data-role="resize"]') as HTMLElement;
    handle.addEventListener("mousedown", (e) => this.startResize(record, e));
  }

  private startDrag(record: WindowRecord, downEvent: MouseEvent): void {
    if ((downEvent.target as HTMLElement).closest(".dw-btn")) return;
    downEvent.preventDefault();
    const startX = downEvent.clientX;
    const startY = downEvent.clientY;
    const startLeft = record.el.offsetLeft;
    const startTop = record.el.offsetTop;
    const desktopWidth = this.desktopEl.clientWidth;
    const desktopHeight = this.desktopEl.clientHeight;
    const winWidth = record.el.offsetWidth;

    document.body.classList.add("dw-dragging");
    let pendingLeft = startLeft;
    let pendingTop = startTop;
    let rafId: number | null = null;
    const applyFrame = () => {
      rafId = null;
      record.el.style.left = `${pendingLeft}px`;
      record.el.style.top = `${pendingTop}px`;
    };

    const onMove = (moveEvent: MouseEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const minLeft = TITLEBAR_GRAB_MARGIN - winWidth;
      const maxLeft = desktopWidth - TITLEBAR_GRAB_MARGIN;
      const minTop = 0;
      const maxTop = desktopHeight - TITLEBAR_GRAB_MARGIN;
      pendingLeft = Math.min(maxLeft, Math.max(minLeft, startLeft + dx));
      pendingTop = Math.min(maxTop, Math.max(minTop, startTop + dy));
      if (rafId === null) rafId = requestAnimationFrame(applyFrame);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (rafId !== null) cancelAnimationFrame(rafId);
      document.body.classList.remove("dw-dragging");
      this.onChange?.();
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  private startResize(record: WindowRecord, downEvent: MouseEvent): void {
    downEvent.preventDefault();
    downEvent.stopPropagation();
    const startX = downEvent.clientX;
    const startY = downEvent.clientY;
    const startWidth = record.el.offsetWidth;
    const startHeight = record.el.offsetHeight;

    document.body.classList.add("dw-dragging");
    let pendingWidth = startWidth;
    let pendingHeight = startHeight;
    let rafId: number | null = null;
    const applyFrame = () => {
      rafId = null;
      record.el.style.width = `${pendingWidth}px`;
      record.el.style.height = `${pendingHeight}px`;
    };

    const onMove = (moveEvent: MouseEvent) => {
      const dw = moveEvent.clientX - startX;
      const dh = moveEvent.clientY - startY;
      pendingWidth = Math.max(MIN_WIDTH, startWidth + dw);
      pendingHeight = Math.max(MIN_HEIGHT, startHeight + dh);
      if (rafId === null) rafId = requestAnimationFrame(applyFrame);
    };
    const onUp = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      document.body.classList.remove("dw-dragging");
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      this.onChange?.();
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  bringToFront(id: string): void {
    const record = this.windows.get(id);
    if (!record) return;
    record.el.style.zIndex = String(this.nextZ++);
  }

  setTitle(id: string, title: string): void {
    const record = this.windows.get(id);
    if (!record) return;
    record.el.querySelector('[data-role="title"]')!.textContent = title;
    if (record.chipEl) record.chipEl.textContent = title;
  }

  minimize(id: string): void {
    const record = this.windows.get(id);
    if (!record || record.state === "minimized") return;
    record.state = "minimized";
    record.el.style.display = "none";
    record.controller?.onMinimize?.();

    const chip = document.createElement("button");
    chip.className = "dw-taskbar-chip";
    chip.textContent = record.el.querySelector('[data-role="title"]')!.textContent;
    chip.addEventListener("click", () => this.restore(id));
    this.taskbarEl.appendChild(chip);
    record.chipEl = chip;
    this.syncTaskbarVisibility();
    this.onChange?.();
  }

  private syncTaskbarVisibility(): void {
    this.taskbarEl.classList.toggle("has-items", this.taskbarEl.children.length > 0);
  }

  restore(id: string): void {
    const record = this.windows.get(id);
    if (!record || record.state !== "minimized") return;
    record.state = "normal";
    record.el.style.display = "";
    record.chipEl?.remove();
    record.chipEl = null;
    this.syncTaskbarVisibility();
    this.bringToFront(id);
    record.controller?.onRestore?.();
    this.onChange?.();
  }

  close(id: string): void {
    const record = this.windows.get(id);
    if (!record) return;
    record.controller?.destroy?.();
    liveConnection.closeWindow(id);
    record.chipEl?.remove();
    record.el.remove();
    this.windows.delete(id);
    this.syncTaskbarVisibility();
    this.onChange?.();
  }

  listWindows(): WindowRecord[] {
    return [...this.windows.values()];
  }

  serialize() {
    return this.listWindows().map((record) => ({
      selection: record.selection,
      minimized: record.state === "minimized",
      left: record.el.offsetLeft,
      top: record.el.offsetTop,
      width: record.el.offsetWidth,
      height: record.el.offsetHeight,
    }));
  }
}
