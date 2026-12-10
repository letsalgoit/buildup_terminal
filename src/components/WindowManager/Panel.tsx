import type { ReactNode } from "react";
import "./Panel.css";

interface PanelProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** Panel chrome: title bar + close button. Resizing is native CSS `resize: both` on the body
 * (see Panel.css) - deliberately no custom drag/resize JS, keeping this fast and dependency-free
 * per the "avoid unnecessary animations/heavy visual effects" requirement. */
export function Panel({ title, onClose, children }: PanelProps) {
  return (
    <section className="panel" data-panel-title={title}>
      <header className="panel-titlebar">
        <span className="panel-title">{title}</span>
        <button className="panel-close" aria-label={`Close ${title}`} onClick={onClose}>
          ×
        </button>
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}
