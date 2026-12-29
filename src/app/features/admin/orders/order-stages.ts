import { OrderStatus } from '../../../core/models/order.model';
import { nationalPhone, OrderView } from '../shared/order-view';

export type TabKey = 'activos' | 'verificar' | 'preparar' | 'cocina' | 'camino' | 'historial';

export interface TabDef {
  key: TabKey;
  label: string;
  statuses: OrderStatus[];
  /** Resalta el contador: hay algo que hacer en esta etapa. */
  alert?: boolean;
}

export const TABS: TabDef[] = [
  { key: 'activos', label: 'Por atender', statuses: ['pending_payment', 'payment_validated', 'preparing', 'on_the_way'] },
  { key: 'verificar', label: 'Verificar pago', statuses: ['pending_payment'], alert: true },
  { key: 'preparar', label: 'Por preparar', statuses: ['payment_validated'] },
  { key: 'cocina', label: 'En cocina', statuses: ['preparing'] },
  { key: 'camino', label: 'En camino', statuses: ['on_the_way'] },
  { key: 'historial', label: 'Historial', statuses: ['delivered', 'cancelled'] },
];

export interface OrderGroup {
  key: string;
  label: string;
  late: boolean;
  views: OrderView[];
  /** Cuántos hay, si no caben todos en `views`. */
  total?: number;
}

/** Lo que se busca, sin mayúsculas ni el «#» del número. */
export function searchText(query: string): string {
  return query.trim().toLowerCase().replace(/^#/, '');
}

/** Pedidos por número, cliente o celular (desde 4 dígitos). `text` sale de searchText. */
export function matchingOrders(views: OrderView[], text: string): OrderView[] {
  const digits = text.replace(/[^0-9]/g, '');
  return views.filter(
    (v) =>
      v.number.toLowerCase().includes(text) ||
      v.order.customerName.toLowerCase().includes(text) ||
      (digits.length >= 4 && nationalPhone(v.order.customerPhone).includes(digits)),
  );
}

/** Entregados y cancelados, el último cambio primero. */
export function historyOf(views: OrderView[]): OrderView[] {
  const changed = (v: OrderView) => v.order.updatedAt ?? v.order.createdAt ?? '';
  return views.filter((v) => !v.active).sort((a, b) => changed(b).localeCompare(changed(a)));
}

/** Resultados de la búsqueda, cada uno bajo la pestaña donde está. */
export function groupByStage(views: OrderView[], historyLimit: number): OrderGroup[] {
  const active = views.filter((v) => v.active).sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  const history = historyOf(views);
  return TABS.filter((tab) => tab.key !== 'activos')
    .map(({ key, label, statuses }) =>
      key === 'historial'
        ? { key, label, late: false, views: history.slice(0, historyLimit), total: history.length }
        : { key, label, late: false, views: active.filter((v) => statuses.includes(v.order.status)) },
    )
    .filter((group) => group.views.length > 0);
}
