export interface AdmQuestion {
  title: string;
  text?: string;
  /** Texto del botón que acepta. */
  ok: string;
  /** Texto del otro botón. */
  cancel?: string;
  /** Borra o descarta algo: el botón va en rojo. */
  danger?: boolean;
}

/** Al salir de un formulario con cambios. */
export const DISCARD_QUESTION: AdmQuestion = {
  title: '¿Descartar los cambios?',
  text: 'Todavía no los has guardado.',
  ok: 'Descartar',
  danger: true,
};

const LEAVE_MS = 180;

let dismissCurrent: (() => void) | undefined;

/**
 * Al cambiar de pantalla (por ejemplo, al tocar la notificación de un pedido) lo
 * que preguntaba la anterior ya no se ve: cuenta como «Cancelar».
 */
export function admAskDismiss(): void {
  dismissCurrent?.();
}

/**
 * Aviso de confirmación como los de iOS, en lugar del `confirm()` del navegador,
 * que muestra la dirección web y no sigue el tema del panel. Se dibuja encima de
 * todo, también de las hojas. Tocar fuera no lo cierra, igual que en iOS.
 */
export async function admAsk(question: AdmQuestion): Promise<boolean> {
  return (await admChoose(question)) === true;
}

/** Igual, pero distingue el otro botón (`false`) de salir sin responder (`null`). */
export function admChoose({ title, text, ok, cancel = 'Cancelar', danger }: AdmQuestion): Promise<boolean | null> {
  const dialog = document.createElement('dialog');
  dialog.className = 'adm-confirm';
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-labelledby', 'adm-confirm-title');
  dialog.tabIndex = -1;

  const heading = document.createElement('h2');
  heading.id = 'adm-confirm-title';
  heading.textContent = title;
  dialog.append(heading);
  if (text) {
    const body = document.createElement('p');
    body.id = 'adm-confirm-text';
    body.textContent = text;
    dialog.setAttribute('aria-describedby', body.id);
    dialog.append(body);
  }

  const button = (label: string, className: string, answer: boolean): HTMLButtonElement => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `adm-btn ${className}`;
    el.textContent = label;
    el.addEventListener('click', () => close(answer));
    return el;
  };
  const actions = document.createElement('div');
  actions.className = 'adm-confirm-actions';
  actions.append(button(cancel, '', false), button(ok, danger ? 'adm-btn-danger' : 'adm-btn-primary', true));
  dialog.append(actions);

  let answered = false;
  let resolve: (answer: boolean | null) => void;
  const answer = new Promise<boolean | null>((done) => (resolve = done));
  const onBack = (): void => close(null);

  function close(value: boolean | null): void {
    if (answered) {
      return;
    }
    answered = true;
    if (dismissCurrent === onBack) {
      dismissCurrent = undefined;
    }
    window.removeEventListener('popstate', onBack);
    dialog.classList.add('adm-confirm-out');
    setTimeout(() => {
      dialog.close();
      dialog.remove();
      resolve(value);
    }, LEAVE_MS);
  }

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close(null);
  });
  // Escape cierra el aviso, no la hoja que tenga debajo.
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
    }
  });
  window.addEventListener('popstate', onBack);

  // Dentro del panel, para heredar su tema.
  (document.querySelector('.admin-shell') ?? document.body).append(dialog);
  dialog.showModal();
  // El foco va al aviso: en un botón, a veces se dibuja un borde.
  dialog.focus();
  dismissCurrent = onBack;
  return answer;
}
