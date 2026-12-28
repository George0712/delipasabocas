import { computed, Injectable, signal } from '@angular/core';

export type AdminTheme = 'light' | 'dark';
/** auto: el del celular. */
export type AdminThemeChoice = AdminTheme | 'auto';

const STORAGE_KEY = 'dp-admin-theme';

@Injectable({ providedIn: 'root' })
export class AdminThemeService {
  private readonly system = matchMedia('(prefers-color-scheme: dark)');
  private readonly systemDark = signal(this.system.matches);

  readonly choice = signal<AdminThemeChoice>(this.readStored());
  readonly theme = computed<AdminTheme>(() => {
    const choice = this.choice();
    return choice === 'auto' ? (this.systemDark() ? 'dark' : 'light') : choice;
  });

  constructor() {
    this.system.addEventListener('change', (event) => this.systemDark.set(event.matches));
  }

  setChoice(choice: AdminThemeChoice): void {
    this.choice.set(choice);
    localStorage.setItem(STORAGE_KEY, choice);
  }

  private readStored(): AdminThemeChoice {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === 'dark' || stored === 'light' ? stored : 'auto';
  }
}
