import { beforeEach, describe, expect, it, vi } from "vitest";
import { WindowManager, type ContentFactory } from "./WindowManager";

vi.mock("../live/singleton", () => ({
  liveConnection: { closeWindow: vi.fn() },
}));

function makeContentFactory(): { factory: ContentFactory; destroyed: string[]; minimized: string[]; restored: string[] } {
  const destroyed: string[] = [];
  const minimized: string[] = [];
  const restored: string[] = [];
  const factory: ContentFactory = (record) => {
    const el = document.createElement("div");
    return {
      el,
      render: () => {},
      onMinimize: () => minimized.push(record.id),
      onRestore: () => restored.push(record.id),
      destroy: () => destroyed.push(record.id),
    };
  };
  return { factory, destroyed, minimized, restored };
}

describe("WindowManager - floating window chrome, ported from Buildup_v1's windowManager.js", () => {
  let desktopEl: HTMLElement;
  let taskbarEl: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = "";
    desktopEl = document.createElement("div");
    taskbarEl = document.createElement("div");
    document.body.append(desktopEl, taskbarEl);
  });

  it("creates a window with cascade-default geometry and mounts the content factory's element", () => {
    const { factory } = makeContentFactory();
    const mgr = new WindowManager(desktopEl, taskbarEl, factory);
    const record = mgr.createWindow();

    expect(mgr.windows.size).toBe(1);
    expect(record.el.style.left).toBe("24px");
    expect(record.el.style.top).toBe("24px");
    expect(record.el.style.width).toBe("920px");
    expect(desktopEl.contains(record.el)).toBe(true);
  });

  it("a restored geometry is used exactly, never the cascade default", () => {
    const { factory } = makeContentFactory();
    const mgr = new WindowManager(desktopEl, taskbarEl, factory);
    const record = mgr.createWindow({}, { left: 500, top: 300, width: 700, height: 400 });
    expect(record.el.style.left).toBe("500px");
    expect(record.el.style.width).toBe("700px");
  });

  it("second window cascades further from the first", () => {
    const { factory } = makeContentFactory();
    const mgr = new WindowManager(desktopEl, taskbarEl, factory);
    const r1 = mgr.createWindow();
    const r2 = mgr.createWindow();
    expect(r2.el.style.left).not.toBe(r1.el.style.left);
  });

  it("close() calls the controller's destroy(), releases the live connection window, and removes the DOM node", async () => {
    const { factory, destroyed } = makeContentFactory();
    const { liveConnection } = await import("../live/singleton");
    const mgr = new WindowManager(desktopEl, taskbarEl, factory);
    const record = mgr.createWindow();

    mgr.close(record.id);

    expect(destroyed).toEqual([record.id]);
    expect(liveConnection.closeWindow).toHaveBeenCalledWith(record.id);
    expect(mgr.windows.has(record.id)).toBe(false);
    expect(desktopEl.contains(record.el)).toBe(false);
  });

  it("minimize() hides the window, calls onMinimize, and adds a taskbar chip; restore() reverses all of it", () => {
    const { factory, minimized, restored } = makeContentFactory();
    const mgr = new WindowManager(desktopEl, taskbarEl, factory);
    const record = mgr.createWindow();
    mgr.setTitle(record.id, "NIFTY");

    mgr.minimize(record.id);
    expect(record.state).toBe("minimized");
    expect(record.el.style.display).toBe("none");
    expect(minimized).toEqual([record.id]);
    expect(taskbarEl.children).toHaveLength(1);
    expect(taskbarEl.classList.contains("has-items")).toBe(true);
    expect(taskbarEl.querySelector(".dw-taskbar-chip")!.textContent).toBe("NIFTY");

    mgr.restore(record.id);
    expect(record.state).toBe("normal");
    expect(record.el.style.display).toBe("");
    expect(restored).toEqual([record.id]);
    expect(taskbarEl.children).toHaveLength(0);
    expect(taskbarEl.classList.contains("has-items")).toBe(false);
  });

  it("minimizing an already-minimized window is a no-op (does not double-add a taskbar chip)", () => {
    const { factory } = makeContentFactory();
    const mgr = new WindowManager(desktopEl, taskbarEl, factory);
    const record = mgr.createWindow();
    mgr.minimize(record.id);
    mgr.minimize(record.id);
    expect(taskbarEl.children).toHaveLength(1);
  });

  it("closing a minimized window removes its taskbar chip too", () => {
    const { factory } = makeContentFactory();
    const mgr = new WindowManager(desktopEl, taskbarEl, factory);
    const record = mgr.createWindow();
    mgr.minimize(record.id);
    mgr.close(record.id);
    expect(taskbarEl.children).toHaveLength(0);
  });

  it("bringToFront strictly increases z-index across successive calls", () => {
    const { factory } = makeContentFactory();
    const mgr = new WindowManager(desktopEl, taskbarEl, factory);
    const r1 = mgr.createWindow();
    const r2 = mgr.createWindow();
    const z1 = Number(r1.el.style.zIndex);
    mgr.bringToFront(r1.id);
    const z1After = Number(r1.el.style.zIndex);
    expect(z1After).toBeGreaterThan(z1);
    expect(z1After).toBeGreaterThan(Number(r2.el.style.zIndex));
  });

  it("onChange fires on create/close/minimize/restore - what shell-level layout persistence hooks into", () => {
    const { factory } = makeContentFactory();
    const mgr = new WindowManager(desktopEl, taskbarEl, factory);
    const calls: string[] = [];
    mgr.onChange = () => calls.push("change");

    const record = mgr.createWindow();
    mgr.minimize(record.id);
    mgr.restore(record.id);
    mgr.close(record.id);

    expect(calls).toEqual(["change", "change", "change", "change"]);
  });

  it("serialize() reflects each window's current selection and minimized state", () => {
    const { factory } = makeContentFactory();
    const mgr = new WindowManager(desktopEl, taskbarEl, factory);
    const record = mgr.createWindow({ symbol: "NIFTY", interval: 15 });
    mgr.minimize(record.id);

    const snapshot = mgr.serialize();
    expect(snapshot).toHaveLength(1);
    expect(snapshot[0].selection.symbol).toBe("NIFTY");
    expect(snapshot[0].selection.interval).toBe(15);
    expect(snapshot[0].minimized).toBe(true);
  });
});
