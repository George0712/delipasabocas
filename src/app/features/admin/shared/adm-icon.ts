import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type AdmIconName =
  | 'home'
  | 'orders'
  | 'products'
  | 'campaigns'
  | 'refresh'
  | 'search'
  | 'phone'
  | 'whatsapp'
  | 'map'
  | 'clock'
  | 'calendar'
  | 'check'
  | 'chevron'
  | 'close'
  | 'plus'
  | 'minus'
  | 'alert'
  | 'truck'
  | 'flame'
  | 'wallet'
  | 'pot'
  | 'camera'
  | 'bell'
  | 'ticket'
  | 'back'
  | 'gear'
  | 'external'
  | 'updown'
  | 'grip'
  | 'copy'
  | 'chart'
  | 'help';

/** Íconos de línea del panel (24×24, trazo 1.8), heredan el color del texto. */
@Component({
  selector: 'adm-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'adm-icon', 'aria-hidden': 'true' },
  template: `
    @if (name() === 'whatsapp') {
      <svg viewBox="0 0 32 32" fill="currentColor"><path d="M16.04 3C9.4 3 4 8.4 4 15.04c0 2.12.56 4.18 1.62 6L4 29l8.16-1.58a12 12 0 0 0 3.88.66h.01C22.7 28.08 28.1 22.68 28.1 16.04 28.1 8.4 22.7 3 16.04 3Zm7.05 17.2c-.3.84-1.74 1.6-2.38 1.66-.6.06-1.38.08-2.22-.14-.51-.16-1.17-.38-2.02-.74-3.56-1.54-5.88-5.12-6.06-5.36-.18-.24-1.45-1.93-1.45-3.68 0-1.74.92-2.6 1.24-2.96.33-.35.71-.44.95-.44.24 0 .47.01.68.01.22.01.51-.08.8.61.3.71 1 2.45 1.08 2.63.09.18.15.39.03.62-.11.24-.17.39-.34.6-.17.21-.36.46-.51.62-.17.18-.35.37-.15.72.2.35.86 1.42 1.86 2.3 1.28 1.14 2.36 1.5 2.7 1.67.33.18.53.15.72-.09.2-.24.83-.96 1.05-1.29.22-.33.44-.27.74-.16.3.11 1.93.91 2.26 1.07.33.16.55.24.63.38.08.14.08.8-.22 1.64Z" /></svg>
    } @else {
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        @switch (name()) {
          @case ('home') { <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1Z" /> }
          @case ('orders') { <path d="M7 4h10a1 1 0 0 1 1 1v15l-2.5-1.5L13 20l-2.5-1.5L8 20l-2-1.2V5a1 1 0 0 1 1-1Z" /><path d="M9.5 9h5M9.5 12.5h5" /> }
          @case ('products') { <path d="M3.5 14.5h17a8.5 8.5 0 0 0-17 0Z" /><path d="M7.6 8.6l1.2 1.4M12 6.5v1.8M16.4 8.6l-1.2 1.4" /><path d="M3 18h18" /> }
          @case ('campaigns') { <path d="M20 12v8H4v-8" /><path d="M2.5 7.5h19v4.5h-19z" /><path d="M12 20V7.5" /><path d="M12 7.5H8a2.25 2.25 0 1 1 0-4.5c2.8 0 4 4.5 4 4.5Zm0 0h4a2.25 2.25 0 1 0 0-4.5c-2.8 0-4 4.5-4 4.5Z" /> }
          @case ('search') { <circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.4-4.4" /> }
          @case ('refresh') { <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9" /><path d="M19.5 4.5V9H15" /> }
          @case ('phone') { <path d="M5 4h3.5l1.7 4.3-2.2 1.4a11 11 0 0 0 6.3 6.3l1.4-2.2L20 15.5V19a1.5 1.5 0 0 1-1.6 1.5A16.5 16.5 0 0 1 3.5 5.6 1.5 1.5 0 0 1 5 4Z" /> }
          @case ('map') { <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.3" /> }
          @case ('clock') { <circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /> }
          @case ('calendar') { <rect x="4" y="5.5" width="16" height="14.5" rx="2.5" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /> }
          @case ('check') { <path d="m5 12.5 4.5 4.5L19 7.5" /> }
          @case ('chevron') { <path d="m9.5 6 6 6-6 6" /> }
          @case ('close') { <path d="M6 6l12 12M18 6 6 18" /> }
          @case ('minus') { <path d="M5 12h14" /> }
          @case ('plus') { <path d="M12 5v14M5 12h14" /> }
          @case ('alert') { <path d="M12 4 2.8 19.5h18.4Z" /><path d="M12 10v4.5M12 17.2v.1" /> }
          @case ('truck') { <path d="M3 6.5h11V16H3zM14 9.5h3.8L21 13v3h-7" /><circle cx="7" cy="17.5" r="1.8" /><circle cx="17.5" cy="17.5" r="1.8" /> }
          @case ('flame') { <path d="M12 21a6 6 0 0 0 6-6c0-3.5-2.5-5.5-3.5-8.5-1.5 2-2 3-3.5 3.5C11 7 10 5 9 3.5 7.5 7 6 9.5 6 15a6 6 0 0 0 6 6Z" /> }
          @case ('wallet') { <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v2.5" /><path d="M4 7.5V18a1.5 1.5 0 0 0 1.5 1.5H20V9H5.5A1.5 1.5 0 0 1 4 7.5Z" /><circle cx="16" cy="14.2" r="1" /> }
          @case ('pot') { <path d="M4 10h16v3.5a6.5 6.5 0 0 1-6.5 6.5h-3A6.5 6.5 0 0 1 4 13.5Z" /><path d="M2.5 10h19M9 6.5c0-1 1-1.5 1-2.5M14 6.5c0-1 1-1.5 1-2.5" /> }
          @case ('bell') { <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5Z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /> }
          @case ('ticket') { <path d="M3.5 9V6.5a1 1 0 0 1 1-1h15a1 1 0 0 1 1 1V9a3 3 0 0 0 0 6v2.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1V15a3 3 0 0 0 0-6Z" /><path d="M14.5 5.5v13" stroke-dasharray="2 2.2" /> }
          @case ('camera') { <path d="M4 8.5h3l1.6-2.5h6.8L17 8.5h3V19H4z" /><circle cx="12" cy="13.2" r="3.4" /> }
          @case ('back') { <path d="m14.5 5-7 7 7 7" /> }
          @case ('gear') { <path d="M12.2 2.8h-.4a1.8 1.8 0 0 0-1.8 1.8v.2a1.8 1.8 0 0 1-.9 1.5l-.4.3a1.8 1.8 0 0 1-1.8 0l-.1-.1a1.8 1.8 0 0 0-2.5.7l-.2.3a1.8 1.8 0 0 0 .7 2.5l.1.1a1.8 1.8 0 0 1 .9 1.5v.5a1.8 1.8 0 0 1-.9 1.6l-.1.1a1.8 1.8 0 0 0-.7 2.4l.2.4a1.8 1.8 0 0 0 2.5.6l.1-.1a1.8 1.8 0 0 1 1.8 0l.4.3a1.8 1.8 0 0 1 .9 1.5v.2a1.8 1.8 0 0 0 1.8 1.8h.4a1.8 1.8 0 0 0 1.8-1.8v-.2a1.8 1.8 0 0 1 .9-1.5l.4-.3a1.8 1.8 0 0 1 1.8 0l.1.1a1.8 1.8 0 0 0 2.5-.6l.2-.4a1.8 1.8 0 0 0-.7-2.4l-.1-.1a1.8 1.8 0 0 1-.9-1.6v-.5a1.8 1.8 0 0 1 .9-1.5l.1-.1a1.8 1.8 0 0 0 .7-2.5l-.2-.3a1.8 1.8 0 0 0-2.5-.7l-.1.1a1.8 1.8 0 0 1-1.8 0l-.4-.3a1.8 1.8 0 0 1-.9-1.5v-.2a1.8 1.8 0 0 0-1.8-1.8Z" /><circle cx="12" cy="12" r="2.9" /> }
          @case ('external') { <path d="M8 16 16.5 7.5M9.5 7.5h7v7" /> }
          @case ('updown') { <path d="m8.5 9.5 3.5-3.5 3.5 3.5M8.5 14.5 12 18l3.5-3.5" /> }
          @case ('grip') { <path d="M4 8h16M4 12h16M4 16h16" /> }
          @case ('copy') { <rect x="8.5" y="8.5" width="11" height="11" rx="2.2" /><path d="M15.5 8.5V6.7a2.2 2.2 0 0 0-2.2-2.2H6.7a2.2 2.2 0 0 0-2.2 2.2v6.6a2.2 2.2 0 0 0 2.2 2.2h1.8" /> }
          @case ('chart') { <path d="M5 19.5v-6M12 19.5v-14M19 19.5v-9" /> }
          @case ('help') { <circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.6a2.4 2.4 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.6M12 16.4v.1" /> }
        }
      </svg>
    }
  `,
})
export class AdmIcon {
  readonly name = input.required<AdmIconName>();
}
