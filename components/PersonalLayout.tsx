"use client";
import { useState, useSyncExternalStore, type HTMLAttributes, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { DndContext, KeyboardSensor, MeasuringStrategy, MouseSensor, TouchSensor, closestCorners, pointerWithin, useSensor, useSensors, type Active, type CollisionDetection } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { navigationOrder as defaultNavigationOrder, orderedIds } from '@/lib/layoutPreferences';
import type { LayoutPreferencesController } from '@/lib/useLayoutPreferences';

type Language = 'de' | 'sv' | 'en';
const word = (language: Language, de: string, sv: string, en: string) => language === 'de' ? de : language === 'sv' ? sv : en;
const collision: CollisionDetection = (args) => {
  if (args.pointerCoordinates) return pointerWithin(args);
  const origin = args.droppableRects.get(args.active.id);
  const moved = origin && (Math.abs(origin.left - args.collisionRect.left) > 1 || Math.abs(origin.top - args.collisionRect.top) > 1);
  // A tall keyboard-dragged block can still overlap its original slot after
  // moving to a short neighbour. Do not let that slot mask the new target.
  return closestCorners({ ...args, droppableContainers: moved ? args.droppableContainers.filter(item => item.id !== args.active.id) : args.droppableContainers });
};
export function SortableOrder({ ids, disabled, change, language, children, activate, cancel }: { ids: string[]; disabled: boolean; change: (ids: string[]) => void; language: Language; children: ReactNode; activate: () => void; cancel: () => void }) {
  const options = { activationConstraint: { delay: 500, tolerance: 8 } };
  const sensors = useSensors(useSensor(MouseSensor, options), useSensor(TouchSensor, options), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, scrollBehavior: 'auto' }));
  const name = (item: Active) => String(item.data.current?.label ?? item.id);
  return <DndContext sensors={sensors} collisionDetection={collision} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }} accessibility={{
    screenReaderInstructions: { draggable: word(language, 'Leertaste zum Aufnehmen. Pfeiltasten zum Verschieben. Leertaste zum Ablegen, Escape zum Abbrechen.', 'Tryck blanksteg, flytta med piltangenterna och släpp med blanksteg. Escape avbryter.', 'Press Space to pick up, arrow keys to move, Space to drop, Escape to cancel.') },
    announcements: {
      onDragStart: ({ active }) => word(language, `${name(active)} aufgenommen.`, `${name(active)} vald.`, `${name(active)} picked up.`),
      onDragOver: ({ over }) => over ? word(language, `Position ${ids.indexOf(String(over.id)) + 1} von ${ids.length}.`, `Position ${ids.indexOf(String(over.id)) + 1} av ${ids.length}.`, `Position ${ids.indexOf(String(over.id)) + 1} of ${ids.length}.`) : undefined,
      onDragEnd: () => word(language, 'Verschieben beendet.', 'Flytt avslutad.', 'Move ended.'),
      onDragCancel: () => word(language, 'Verschieben abgebrochen.', 'Flytt avbruten.', 'Move cancelled.'),
    },
  }} onDragStart={activate} onDragCancel={cancel} onDragEnd={({ active, over }) => {
    cancel();
    if (disabled || !over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id)), to = ids.indexOf(String(over.id));
    if (from >= 0 && to >= 0) change(arrayMove(ids, from, to));
  }}><SortableContext items={ids} strategy={rectSortingStrategy}>{children}</SortableContext></DndContext>;
}
export type LongPressBindings = Pick<HTMLAttributes<HTMLElement>, 'onMouseDown' | 'onTouchStart' | 'onContextMenu'>;
export function SortableRow({ id, label, language, disabled, className, children, nav = false }: { id: string; label: string; language: Language; disabled: boolean; className: string; children: (controls: { handle: ReactNode; press: LongPressBindings }) => ReactNode; nav?: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging, isOver } = useSortable({ id, disabled, data: { label } });
  const title = word(language, `${label} ziehen und verschieben`, `${label} dra och flytta`, `${label} drag to reorder`);
  const handle = <button ref={setActivatorNodeRef} {...attributes} {...listeners} type="button" className="personal-drag-handle" disabled={disabled} title={title} aria-label={title} data-label={label}/>;
  const press: LongPressBindings = { onMouseDown: (event) => listeners?.onMouseDown?.(event), onTouchStart: (event) => listeners?.onTouchStart?.(event), onContextMenu: (event) => { if (!disabled) event.preventDefault(); } };
  return <div ref={setNodeRef} data-sort-id={id} data-nav-id={nav ? id : undefined} data-block-id={nav ? undefined : id} className={`${className}${isDragging ? ' personal-dragging' : isOver ? ' personal-drop-target' : ''}`} style={{ transform: CSS.Translate.toString(transform), transition, position: 'relative', zIndex: isDragging ? 2 : undefined }}>{children({ handle, press })}</div>;
}
export function OrderToolbar({ controller, language }: { controller: Pick<LayoutPreferencesController, 'ready' | 'saving' | 'error' | 'retry'>; language: Language }) {
  if (!controller.error && !controller.saving) return null;
  return <div className="personal-order-toolbar" aria-busy={controller.saving}>
    {controller.error && <button className="ghost-button" type="button" onClick={controller.retry}>{word(language, 'Einstellungen erneut laden', 'Ladda inställningar igen', 'Reload preferences')}</button>}
    <span role="status">{controller.saving ? word(language, 'Speichert…', 'Sparar…', 'Saving…') : word(language, 'Nicht gespeichert', 'Inte sparat', 'Not saved')}</span>
  </div>;
}
const phoneQuery = '(max-width: 780px)';
const subscribePhone = (change: () => void) => { const media = window.matchMedia(phoneQuery); media.addEventListener('change', change); return () => media.removeEventListener('change', change); };
export type NavigationItem = { id: string; label: string; icon: ReactNode };
export type NavigationGroup = { id: string; label: string; icon: ReactNode; items: NavigationItem[]; trailing?: ReactNode };
/** Grouped main menu. A group with a single entry is a plain link, all others open in place. The phone sheet shows every group at once. */
export function PersonalNavigation({ groups, selected, selectedGroup, select, controller, language }: { groups: NavigationGroup[]; selected: string; selectedGroup?: string; select: (id: string) => void; controller: LayoutPreferencesController; language: Language }) {
  const [arranging, setArranging] = useState(false);
  const phone = useSyncExternalStore(subscribePhone, () => window.matchMedia(phoneQuery).matches, () => false);
  const activeGroup = selectedGroup ?? groups.find(group => group.items.some(item => item.id === selected))?.id ?? '';
  const [toggled, setToggled] = useState<{ page: string; group: string } | null>(null);
  const page = `${activeGroup}/${selected}`;
  // Changing the page always reveals its own group; a manual choice lasts until then.
  const openGroup = toggled?.page === page ? toggled.group : activeGroup;
  const stored = controller.preferences.navigationOrder;
  const customised = !defaultNavigationOrder.every((id, index) => stored[index] === id);
  const sorted = groups.map(group => { const ids = group.items.map(item => item.id); return { ...group, ids: customised ? orderedIds(stored, ids) : ids }; });
  const disabled = !controller.ready || controller.saving;
  const link = (item: NavigationItem, press?: LongPressBindings) => <button {...press} type="button" className={selected === item.id ? 'nav-link active' : 'nav-link'} aria-current={selected === item.id ? 'page' : undefined} data-testid={`nav-${item.id}`} onClick={() => { if (!arranging) select(item.id); }}>{item.icon}<span>{item.label}</span></button>;
  return <div className={`personal-navigation${arranging ? ' personal-arranging' : ''}`} onKeyDownCapture={(event) => { if (arranging && event.key === 'Escape') { event.preventDefault(); setArranging(false); } }}>
    <OrderToolbar controller={controller} language={language}/>
    <nav aria-label={word(language, 'Hauptnavigation', 'Huvudnavigation', 'Main navigation')}>{sorted.map((group) => {
      if (group.items.length === 1 && !group.trailing) return <div className="nav-group nav-group-single" key={group.id}>{link(group.items[0])}</div>;
      const expanded = phone || openGroup === group.id;
      const current = activeGroup === group.id;
      const saveOrder = (value: string[]) => {
        const visible = sorted.flatMap(entry => entry.id === group.id ? value : entry.ids);
        void controller.save('navigationOrder', [...visible, ...stored.filter(id => !visible.includes(id))]);
      };
      return <div className={`nav-group${expanded ? ' nav-group-open' : ''}`} key={group.id}>
        {phone ? <p className="nav-group-title" id={`nav-group-${group.id}`}>{group.label}</p>
          : <button type="button" id={`nav-group-${group.id}`} className={`nav-group-toggle${current ? ' current' : ''}`} data-testid={`nav-group-${group.id}`} aria-expanded={expanded} aria-controls={`nav-group-items-${group.id}`} onClick={() => setToggled({ page, group: expanded ? '' : group.id })}>{group.icon}<span>{group.label}</span><ChevronDown className="nav-group-chevron" size={16} aria-hidden="true"/></button>}
        <div className="nav-group-items" id={`nav-group-items-${group.id}`} role="group" aria-labelledby={`nav-group-${group.id}`} hidden={!expanded}>
          <SortableOrder ids={group.ids} disabled={disabled} language={language} activate={() => setArranging(true)} cancel={() => setArranging(false)} change={saveOrder}>{group.ids.map((id) => {
            const item = group.items.find((entry) => entry.id === id)!;
            return <SortableRow className="personal-nav-entry" key={id} id={id} label={item.label} language={language} nav disabled={disabled}>{({ handle, press }) => <>{link(item, press)}{handle}</>}</SortableRow>;
          })}</SortableOrder>
          {group.trailing}
        </div>
      </div>;
    })}</nav>
  </div>;
}
export function PersonalVehicleBlocks({ blocks, controller, language, locked = false }: { blocks: { id: string; title: string; count: number; content: ReactNode }[]; controller: LayoutPreferencesController; language: Language; locked?: boolean }) {
  const [open, setOpen] = useState<string[]>([]);
  const [arranging, setArranging] = useState(false);
  const ids = orderedIds(controller.preferences.vehicleBlockOrder, blocks.map((block) => block.id));
  return <div className={`wide personal-vehicle-blocks${arranging ? ' personal-arranging' : ''}`} onKeyDownCapture={(event) => { if (arranging && event.key === 'Escape') { event.preventDefault(); setArranging(false); } }}>
    <OrderToolbar controller={controller} language={language}/>
    <SortableOrder ids={ids} disabled={locked || !controller.ready || controller.saving} language={language} activate={() => setArranging(true)} cancel={() => setArranging(false)} change={(value) => void controller.save('vehicleBlockOrder', value)}>{ids.map((id) => {
      const block = blocks.find((item) => item.id === id)!;
      const expanded = open.includes(id);
      return <SortableRow className="personal-vehicle-block" id={id} key={id} label={block.title} language={language} disabled={locked || !controller.ready || controller.saving}>{({ handle, press }) => <>
        <div className="personal-vehicle-heading"><button {...press} className="vehicle-disclosure" type="button" aria-expanded={expanded} aria-controls={`vehicle-block-${id}`} disabled={locked && id === 'standardTrips'} onClick={() => { if (!arranging) setOpen((current) => expanded ? current.filter((item) => item !== id) : [...current, id]); }}><ChevronRight size={18} className={expanded ? 'expanded' : ''}/><span>{block.title}</span><small>{block.count}</small></button>
          {handle}
        </div>
        <div className="vehicle-block-content" id={`vehicle-block-${id}`} hidden={!expanded}>{block.content}</div>
      </>}</SortableRow>;
    })}</SortableOrder>
  </div>;
}
