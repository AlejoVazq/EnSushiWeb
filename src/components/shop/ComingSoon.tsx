import type { ReactNode } from 'react';

import { RollsIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';

/** Enough repeats for half a strip to cover the widest screen: the loop moves exactly one half */
const REPEATS = Array.from({ length: 14 }, (_, i) => i);

interface StripProps {
  children: string;
  className?: string;
  /** Which way the words run; the two strips go opposite ways */
  reverse?: boolean;
}

/** One strip, wider than the screen so its tilted ends never show, with its words running along it */
function Strip({ children, className, reverse = false }: StripProps) {
  return (
    <div className={cn('absolute inset-x-0 flex h-13 items-center overflow-hidden shadow-lg shadow-black/25 lg:h-16', className)}>
      <div
        className={cn(
          'flex w-max shrink-0 animate-strip-run will-change-transform motion-reduce:animate-none',
          reverse && '[animation-direction:reverse]',
        )}
      >
        {[0, 1].map((half) => (
          <div key={half} className="flex shrink-0">
            {REPEATS.map((i) => (
              <span key={i} className="flex items-center gap-5 pr-5 font-title text-2xl whitespace-nowrap lg:gap-7 lg:pr-7 lg:text-3xl">
                {children}
                <RollsIcon className="size-7 shrink-0 lg:size-8" />
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The contents of a category still being prepared (`Category.comingSoon`): visible, but can't be used */
export function ComingSoon({ children }: { children: ReactNode }) {
  return (
    <>
      <p className="sr-only">Próximamente: lo estamos preparando y todavía no se puede pedir.</p>
      <div inert className="opacity-60 select-none">
        {children}
      </div>
    </>
  );
}

/**
 * Two crossed strips that run like sushi belts over a "Próximamente" tab. That tab is exactly one screen and doesn't
 * scroll (`data-coming-soon`, globals.css), so they're placed against the screen and always show whole. The shop
 * clips what sticks out sideways, and the order panel goes in front.
 */
export function ComingSoonStrips() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute top-[64%] left-1/2 w-[150vw] -translate-x-1/2 animate-fade-in">
      <Strip reverse className="top-12 rotate-[9deg] bg-washi text-sumi lg:rotate-[5deg]">
        En preparación
      </Strip>
      <Strip className="top-0 -rotate-[13deg] bg-shu text-shu-fg lg:-rotate-[7deg]">Próximamente</Strip>
    </div>
  );
}
