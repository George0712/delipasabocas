/** Franja de entregas: de 7:00 a. m. a 8:00 p. m., cada 30 minutos. */
const FIRST_SLOT_MINUTES = 7 * 60;
const LAST_SLOT_MINUTES = 20 * 60;
const SLOT_STEP_MINUTES = 30;

/** Horas de entrega (HH:mm) que se pueden escoger. */
export const DELIVERY_SLOTS: readonly string[] = Array.from(
  { length: (LAST_SLOT_MINUTES - FIRST_SLOT_MINUTES) / SLOT_STEP_MINUTES + 1 },
  (_, i) => {
    const t = FIRST_SLOT_MINUTES + i * SLOT_STEP_MINUTES;
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  },
);
