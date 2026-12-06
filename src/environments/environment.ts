export const environment = {
  production: true,
  supabaseUrl: 'https://ugeywpbymtwojvrcjcdz.supabase.co',
  supabaseAnonKey: 'sb_publishable_miOKonGtvzkYmaL4jtWqOA_Xjo1kDZW',
  whatsappNumber: '573184305407',
  business: {
    name: 'DelisAna',
    city: 'Malambo, Atlántico',
    nequi: '3184305407',
    bancolombiaAccount: '123 456 78910',
    bancolombiaHolder: 'Deli Pasabocas',
    /** Ruta del QR de Nequi en /public (usa PNG recortado solo al código). */
    nequiQrImage: '/nequi-qr2.jpeg',
    /** Picadas fritas (fiestas): valor por cada 100 und y mínimo para freír. */
    frying: {
      pricePer100: 20000,
    },
    /** Máximo de unidades del mismo producto en un pedido. */
    maxPerProduct: 30,
    /** Punto de producción y reglas de domicilio (Malambo = gratis). */
    shipping: {
      origin: {
        lat: 10.859,
        lng: -74.774,
        label: 'DelisAna, Malambo',
      },
      freeRadiusKm: 10,
      localCost: 0,
      malamboReferenceCost: 3500,
      perKmBeyondFree: 450,
      maxCost: 22000,
      roundTo: 500,
    },
  },
};
