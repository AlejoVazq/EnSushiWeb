'use client';

import { useEffect, type ComponentType, type KeyboardEvent, type SVGProps } from 'react';

import { BoxIcon, BurgerIcon, ChevronLeftIcon, ChevronRightIcon, DumplingIcon, RollsIcon, SauceIcon } from '@/components/ui/icons';
import { MENU_CATEGORIES } from '@/data/menu';
import { useRowScroll } from '@/hooks/useRowScroll';
import { cn } from '@/lib/cn';
import type { CategoryId } from '@/types';

interface CategoryNavProps {
  active: CategoryId;
  onSelect: (id: CategoryId) => void;
}

export const categoryTabId = (id: CategoryId): string => `tab-${id}`;

/** One per category, hidden ones included, so a category shows its icon as soon as it's unhidden */
const CATEGORY_ICONS: Record<CategoryId, ComponentType<SVGProps<SVGSVGElement>>> = {
  'arma-tu-combo': BoxIcon,
  sushiburgers: BurgerIcon,
  acompanamientos: DumplingIcon,
  combos: RollsIcon,
  salsas: SauceIcon,
};

interface TabsArrowProps {
  side: 'left' | 'right';
  /** There are more tabs on this side */
  shown: boolean;
  onClick: () => void;
}

/** Over the end of the tabs while there are more that way. Out of the tab order: the keyboard moves between tabs with ← → */
function TabsArrow({ side, shown, onClick }: TabsArrowProps) {
  const Icon = side === 'left' ? ChevronLeftIcon : ChevronRightIcon;
  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-y-0 flex w-20 items-center from-sumi from-60% to-transparent transition-opacity',
        side === 'left' ? 'left-0 justify-start bg-linear-to-r pl-2' : 'right-0 justify-end bg-linear-to-l pr-2',
        !shown && 'opacity-0',
      )}
    >
      <button
        type="button"
        tabIndex={-1}
        disabled={!shown}
        onClick={onClick}
        className={cn('grid size-11 place-items-center', shown && 'pointer-events-auto')}
      >
        <span className="grid size-9 place-items-center rounded-full bg-washi text-sumi">
          <Icon className={cn('size-5', side === 'right' && shown && 'animate-nudge')} />
        </span>
      </button>
    </div>
  );
}

/** Category tabs: only the selected category is shown below */
export function CategoryNav({ active, onSelect }: CategoryNavProps) {
  const { rowRef: listRef, edges, scroll } = useRowScroll<HTMLDivElement>();

  // The chosen tab goes to the middle, clear of the arrows, with its neighbors in sight
  useEffect(() => {
    const list = listRef.current;
    const tab = list?.querySelector<HTMLElement>(`#${categoryTabId(active)}`);
    if (!list || !tab) return;
    const offset = tab.getBoundingClientRect().left - list.getBoundingClientRect().left;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    list.scrollBy({ left: offset - (list.clientWidth - tab.offsetWidth) / 2, behavior: reduced ? 'auto' : 'smooth' });
  }, [active, listRef]);

  // Arrow keys move between tabs (WAI-ARIA tabs pattern)
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = MENU_CATEGORIES.findIndex((c) => c.id === active);
    const next = MENU_CATEGORIES[(index + step + MENU_CATEGORIES.length) % MENU_CATEGORIES.length];
    if (!next) return;
    onSelect(next.id);
    listRef.current?.querySelector<HTMLElement>(`#${categoryTabId(next.id)}`)?.focus();
  };

  return (
    <nav
      aria-label="Categorías"
      className="sticky top-14 z-30 -mx-4 mb-8 border-b border-hairline bg-sumi px-4 sm:-mx-6 sm:px-6"
    >
      <div
        ref={listRef}
        role="tablist"
        aria-label="Categorías del menú"
        onKeyDown={handleKeyDown}
        className="scrollbar-none -mx-2 flex gap-3 overflow-x-auto"
      >
        {MENU_CATEGORIES.map((category) => {
          const selected = category.id === active;
          const Icon = CATEGORY_ICONS[category.id];
          return (
            <button
              key={category.id}
              id={categoryTabId(category.id)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={category.id}
              tabIndex={selected ? 0 : -1}
              onClick={() => onSelect(category.id)}
              className={cn(
                'inline-flex h-17 shrink-0 flex-col items-center justify-center gap-1 px-2.5 text-[0.8125rem] transition',
                'focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-washi',
                selected
                  ? 'font-bold text-washi shadow-[inset_0_-2px_0_currentColor]'
                  : 'font-medium text-washi-muted hover:text-washi',
              )}
            >
              <Icon className={cn('size-6', selected && 'animate-tab-pop')} />
              {category.name}
            </button>
          );
        })}
      </div>
      <TabsArrow side="left" shown={edges.back} onClick={() => scroll(-1)} />
      <TabsArrow side="right" shown={edges.forward} onClick={() => scroll(1)} />
    </nav>
  );
}
