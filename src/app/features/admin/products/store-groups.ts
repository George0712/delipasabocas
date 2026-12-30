import { Campaign, campaignStatus, todayIso } from '../../../core/models/campaign.model';
import { isCombo, Product } from '../../../core/models/product.model';

/** Productos que en la tienda salen juntos, uno detrás de otro. */
export interface StoreGroup {
  key: string;
  label: string;
  /** Combos de una campaña: el primero es «La estrella» de la portada. */
  campaign: boolean;
  products: Product[];
}

/**
 * Los grupos de la portada (home.ts), de arriba abajo: la campaña vigente, los
 * combos y las bandejas de fiesta, los desayunos y las campañas que vienen. Los
 * de una campaña terminada no están: ya no se venden.
 */
export function storeGroups(products: Product[], campaigns: Campaign[], today = todayIso()): StoreGroup[] {
  const regular = products.filter((p) => !p.campaignId);
  const party = regular.filter((p) => p.category === 'party');
  const special = [...new Set(products.map((p) => p.campaignId))].flatMap((id) => {
    const campaign = campaigns.find((c) => c.id === id);
    if (!id || (campaign && campaign.endsOn < today)) {
      return [];
    }
    return {
      live: !!campaign && campaignStatus(campaign, today) === 'live',
      key: id,
      label: campaign?.name ?? 'Campaña',
      campaign: true,
      products: products.filter((p) => p.campaignId === id),
    };
  });
  const fixed = [
    { key: 'combos', label: 'Combos de fiesta', campaign: false, products: party.filter((p) => isCombo(p)) },
    { key: 'trays', label: 'Bandejas de fiesta', campaign: false, products: party.filter((p) => !isCombo(p)) },
    { key: 'breakfast', label: 'Desayunos', campaign: false, products: regular.filter((p) => p.category === 'breakfast') },
  ];
  return [...special.filter((g) => g.live), ...fixed, ...special.filter((g) => !g.live)].filter((g) => g.products.length > 0);
}
