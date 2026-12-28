import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  signal,
} from '@angular/core';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

@Component({
  selector: 'app-pwa-install',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (visible()) {
      <div class="adm-toast adm-install adm-float-bottom">
        <p class="adm-toast-text">
          <strong>Instala el panel</strong>
          Queda en tu pantalla de inicio, como una app.
        </p>
        <button type="button" (click)="install()" class="adm-btn adm-btn-primary">Instalar</button>
        <button type="button" (click)="dismiss()" class="adm-toast-close" aria-label="Ahora no">
          <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </div>
    }
  `,
})
export class PwaInstall implements OnInit {
  private static readonly DISMISS_KEY = 'admin-pwa-install-dismissed';

  readonly visible = signal(false);

  private deferredPrompt: BeforeInstallPromptEvent | null = null;

  ngOnInit(): void {
    if (this.isStandalone()) {
      return;
    }

    if (localStorage.getItem(PwaInstall.DISMISS_KEY) === '1') {
      return;
    }

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.deferredPrompt = event as BeforeInstallPromptEvent;
      this.visible.set(true);
    });
  }

  async install(): Promise<void> {
    const prompt = this.deferredPrompt;
    if (!prompt) {
      return;
    }

    await prompt.prompt();
    const choice = await prompt.userChoice;
    this.deferredPrompt = null;
    this.visible.set(false);

    if (choice.outcome === 'dismissed') {
      localStorage.setItem(PwaInstall.DISMISS_KEY, '1');
    }
  }

  dismiss(): void {
    this.visible.set(false);
    localStorage.setItem(PwaInstall.DISMISS_KEY, '1');
  }

  private isStandalone(): boolean {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      ('standalone' in navigator &&
        (navigator as Navigator & { standalone?: boolean }).standalone === true)
    );
  }
}

