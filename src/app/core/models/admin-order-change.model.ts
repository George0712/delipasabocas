export type AdminOrderEventType = 'INSERT' | 'UPDATE' | 'DELETE' | 'RESYNC';

export interface AdminOrderRecord {
  id?: string;
  order_number?: string;
  customer_name?: string;
  total?: number;
  from_panel?: boolean;
}

export interface AdminOrderChange {
  eventType: AdminOrderEventType;
  record: AdminOrderRecord;
}
