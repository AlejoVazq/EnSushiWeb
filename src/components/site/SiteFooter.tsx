import Link from 'next/link';
import type { ComponentType, SVGProps } from 'react';

import { InstagramIcon, MailIcon, WhatsAppIcon } from '@/components/ui/icons';
import { BUSINESS } from '@/config/business';
import { CONSUMER_DEFENSE, LEGAL_PAGES } from '@/config/legal';
import { cn } from '@/lib/cn';
import { describeOpenDays } from '@/lib/schedule';

interface ContactButtonProps {
  href: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  name: string;
  /** The number, handle or address: on hover and for screen readers, there's no room to write it */
  detail: string;
}

function ContactButton({ href, icon: Icon, name, detail }: ContactButtonProps) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={detail}
      className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-hairline-strong bg-sumi-1 text-sm font-bold transition hover:border-washi hover:bg-sumi focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-washi active:scale-[0.98] max-[22rem]:gap-1 max-[22rem]:text-[0.8125rem] md:px-5"
    >
      <Icon className="size-5 shrink-0 max-[22rem]:size-4" />
      {name}
      <span className="sr-only">: {detail}</span>
    </a>
  );
}

const legalLinkClassName =
  'transition hover:text-washi hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-washi';

interface SiteFooterProps {
  /** Extra room at the bottom on the menu, while the "Ver pedido" bar floats over the page */
  className?: string;
}

/** Contact, address, hours and legal links in a few lines, on the menu and on the legal pages */
export function SiteFooter({ className }: SiteFooterProps) {
  const { operatingHours } = BUSINESS.schedule;

  return (
    <footer className="border-t border-hairline">
      <div className={cn('mx-auto max-w-7xl px-4 pt-3.5 pb-3 text-center sm:px-6 md:pt-5 md:pb-5', className)}>
        <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
          <div className="grid grid-cols-3 gap-2">
            <ContactButton
              href={`https://wa.me/${BUSINESS.whatsappNumber}`}
              icon={WhatsAppIcon}
              name="WhatsApp"
              detail={BUSINESS.whatsappDisplay}
            />
            <ContactButton
              href={BUSINESS.contact.instagram.url}
              icon={InstagramIcon}
              name="Instagram"
              detail={BUSINESS.contact.instagram.handle}
            />
            <ContactButton href={`mailto:${BUSINESS.contact.email}`} icon={MailIcon} name="Correo" detail={BUSINESS.contact.email} />
          </div>
          <p className="text-[0.8125rem] leading-snug font-medium text-balance tabular-nums md:text-sm">
            {BUSINESS.pickup.address} · {describeOpenDays()}, {operatingHours.open} a {operatingHours.close}
          </p>
        </div>

        {/* The revocation button and the consumer-defense link have to be in plain sight: never behind a menu */}
        <nav
          aria-label="Información legal"
          className="mt-1 text-xs leading-6 text-washi-muted md:mt-3 md:flex md:justify-between"
        >
          <ul className="flex flex-wrap justify-center gap-x-4">
            {LEGAL_PAGES.map((page) => (
              <li key={page.href}>
                <Link href={page.href} className={cn('inline-block', legalLinkClassName)}>
                  {page.shortLabel ?? page.label}
                </Link>
              </li>
            ))}
          </ul>
          <a href={CONSUMER_DEFENSE.url} target="_blank" rel="noopener noreferrer" className={cn('inline-block', legalLinkClassName)}>
            {CONSUMER_DEFENSE.label} <span className="underline underline-offset-2">{CONSUMER_DEFENSE.linkLabel}</span>
          </a>
        </nav>
      </div>
    </footer>
  );
}
