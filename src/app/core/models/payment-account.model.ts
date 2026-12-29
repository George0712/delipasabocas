import { environment } from '../../../environments/environment';
import { colombianMobile } from '../../shared/utils/phone';
import { BusinessSettings } from './business-settings.model';
import { PaymentMethod } from './order.model';

/** A dónde transfiere el cliente, según los Ajustes del negocio. */
export interface PaymentAccount {
  method: PaymentMethod;
  /** «Nequi» · «Bancolombia». */
  name: string;
  /** Qué es el número: «Número Nequi» · «Cuenta de ahorros Bancolombia». */
  label: string;
  /** Tal como lo escribió el negocio. */
  number: string;
  holder: string;
}

export type PaymentSettings = Pick<BusinessSettings, 'nequi' | 'bancolombiaAccount' | 'bancolombiaHolder'>;

/** Los datos de ejemplo con los que nace la base: nadie puede pagar ahí. */
const SAMPLES = ['3009999999', '12345678910'];

/** La cuenta de ese medio, o `null` si el negocio no la ha configurado. */
export function paymentAccount(settings: PaymentSettings | null, method: PaymentMethod): PaymentAccount | null {
  const nequi = method === 'nequi';
  const number = ((nequi ? settings?.nequi : settings?.bancolombiaAccount) ?? '').trim();
  const digits = number.replace(/\D/g, '');
  if (digits.length < 6 || SAMPLES.includes(digits)) {
    return null;
  }
  return {
    method,
    name: nequi ? 'Nequi' : 'Bancolombia',
    label: nequi ? 'Número Nequi' : 'Cuenta de ahorros Bancolombia',
    number,
    holder: nequi ? '' : (settings?.bancolombiaHolder ?? '').trim(),
  };
}

/** El QR es una imagen fija: solo sirve si el Nequi de Ajustes es el mismo. */
export function nequiQrMatches(nequi: string): boolean {
  return colombianMobile(nequi) === environment.business.nequiQrNumber;
}
