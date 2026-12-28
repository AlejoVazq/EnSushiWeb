'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Button } from '@/components/ui/Button';
import { BUSINESS } from '@/config/business';
import { useScheduleStatus } from '@/hooks/useScheduleStatus';
import { getShopDate } from '@/lib/schedule';

/** The day the notice was already shown in this tab: once a night is enough */
const SEEN_KEY = 'ensushi-cocina-cerrada';

/**
 * When the shop pauses orders for the night (nothing left to cook), the page says so out loud: a card with the red
 * "Cocina cerrada" stamp falling on it, once per day in each tab. Closing it leaves the menu to look at, with the
 * band and the cart still saying it.
 */
export function ClosedKitchen() {
  const status = useScheduleStatus();
  const button = useRef<HTMLButtonElement>(null);
  // Already seen tonight in this tab (read once; on the server there's nothing to read and nothing shows)
  const [seenBefore] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      return sessionStorage.getItem(SEEN_KEY) === getShopDate();
    } catch {
      return false;
    }
  });
  const [dismissed, setDismissed] = useState(false);
  const open = (status?.isPaused ?? false) && !seenBefore && !dismissed;

  // Shown: remember it for the rest of the night
  useEffect(() => {
    if (!open) return;
    try {
      sessionStorage.setItem(SEEN_KEY, getShopDate());
    } catch {
      // Private mode without storage: it shows once per page load
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    button.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDismissed(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open || !status) return null;

  const reopening = status.nextOpening
    ? `Volvé a pedir ${status.nextOpening} desde las ${BUSINESS.schedule.operatingHours.open}.`
    : 'Volvé a pedir la próxima vez que abramos.';

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center p-5">
      <div aria-hidden="true" className="animate-fade-in absolute inset-0 bg-washi/50" onClick={() => setDismissed(true)} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="closed-kitchen-title"
        aria-describedby="closed-kitchen-text"
        className="animate-dialog-in relative w-full max-w-sm"
      >
        <div className="animate-hanko-thud rounded-2xl bg-sumi-1 px-6 pt-[5.5rem] pb-6 text-center shadow-2xl">
          <div
            aria-hidden="true"
            className="animate-hanko-in absolute -top-9 left-1/2 -ml-[6.5rem] grid h-[5.5rem] w-[13rem] place-items-center rounded-xl border-[5px] border-shu bg-sumi-1/90 font-title text-[1.65rem] leading-none font-extrabold tracking-wide text-shu uppercase"
          >
            <span>
              Cocina
              <br />
              cerrada
            </span>
          </div>
          <h2 id="closed-kitchen-title" className="font-title text-2xl leading-tight font-bold text-washi">
            Por hoy no nos queda nada más
          </h2>
          <p id="closed-kitchen-text" className="mt-3 text-base text-washi-muted">
            Cocinamos todo lo que teníamos. ¡Gracias por elegirnos! {reopening}
          </p>
          <Button ref={button} variant="secondary" fullWidth className="mt-6" onClick={() => setDismissed(true)}>
            Ver el menú igual
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
