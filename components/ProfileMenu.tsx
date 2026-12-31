"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { UserRound } from "lucide-react";

/** Rarely used personal settings, kept one tap away instead of filling the header. */
export function ProfileMenu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return <div className="profile-menu" ref={root}
    onKeyDown={event => { if (open && event.key === "Escape") { event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button ref={trigger} type="button" className="ghost-button icon-button profile-menu-trigger" aria-label={label} title={label} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(current => !current)}><UserRound size={20} /></button>
    {open && <div className="profile-menu-panel" id={panelId} role="group" aria-label={label}>{children(() => setOpen(false))}</div>}
  </div>;
}
