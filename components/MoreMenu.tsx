"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";

/** Keeps every secondary action of a row reachable behind one button. */
export function MoreMenu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useLayoutEffect(() => {
    const element = panel.current;
    if (!open || !element) return;
    // The trigger sits left or right depending on the width; keep the panel inside its list.
    const box = element.getBoundingClientRect();
    const frame = element.closest(".workspace, dialog, .modal")?.getBoundingClientRect() ?? document.documentElement.getBoundingClientRect();
    const shift = Math.max(frame.left + 12 - box.left, 0) || Math.min(frame.right - 12 - box.right, 0);
    if (shift) element.style.transform = `translateX(${Math.round(shift)}px)`;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    panel.current?.scrollIntoView({ block: "nearest" });
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return <div className="more-menu" ref={root} onKeyDown={event => { if (open && event.key === "Escape") { event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
    <button ref={trigger} type="button" className="icon-button more-menu-trigger" aria-label={label} title={label} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(current => !current)}><MoreHorizontal size={20} /></button>
    {open && <div className="more-menu-panel" id={panelId} ref={panel} role="group" aria-label={label}>{children(() => setOpen(false))}</div>}
  </div>;
}

export function MenuAction({ icon, text, label, danger = false, onClick }: { icon: ReactNode; text: string; label?: string; danger?: boolean; onClick: () => void }) {
  return <button type="button" className={danger ? "menu-action danger" : "menu-action"} aria-label={label} onClick={onClick}>{icon}<span>{text}</span></button>;
}
