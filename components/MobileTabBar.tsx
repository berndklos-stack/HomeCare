"use client";

import type { ReactNode } from "react";
import { Menu } from "lucide-react";

export type MobileTab = { id: string; label: string; icon: ReactNode; primary?: boolean };

/** Phone-only bottom bar: the daily pages with one tap, everything else behind the last entry. */
export function MobileTabBar({ tabs, selected, select, moreLabel, moreOpen, toggleMore, ariaLabel }: { tabs: MobileTab[]; selected: string; select: (id: string) => void; moreLabel: string; moreOpen: boolean; toggleMore: () => void; ariaLabel: string }) {
  const known = tabs.some(tab => tab.id === selected);
  return <nav className="mobile-tabbar" aria-label={ariaLabel}>
    {tabs.map(tab => {
      const current = !moreOpen && selected === tab.id;
      return <button key={tab.id} type="button" data-testid={`tab-${tab.id}`} aria-current={current ? "page" : undefined} className={`${tab.primary ? "mobile-tab-primary" : ""}${current ? " active" : ""}`.trim() || undefined} onClick={() => select(tab.id)}>{tab.icon}<span>{tab.label}</span></button>;
    })}
    <button type="button" data-testid="tab-more" aria-expanded={moreOpen} aria-controls="main-menu" className={moreOpen || !known ? "active" : undefined} onClick={toggleMore}><Menu size={22} /><span>{moreLabel}</span></button>
  </nav>;
}
