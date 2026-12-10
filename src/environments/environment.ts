export const environment = {
  production: true,
  supabaseUrl: 'https://ugeywpbymtwojvrcjcdz.supabase.co',
  supabaseAnonKey: 'sb_publishable_miOKonGtvzkYmaL4jtWqOA_Xjo1kDZW',
  whatsappNumber: '573184305407',
  /** Perfil de Instagram: botón «Síguenos» en el inicio y en la confirmación. */
  instagramUrl: 'https://www.instagram.com/delisana.pasabocas',
  business: {
    name: 'DelisAna',
    city: 'Malambo, Atlántico',
    nequi: '3184305407',
    bancolombiaAccount: '123 456 78910',
    bancolombiaHolder: 'Deli Pasabocas',
    /** Ruta del QR de Nequi en /public (usa PNG recortado solo al código). */
    nequiQrImage: '/nequi-qr2.jpeg',
    /** Picadas fritas (fiestas): valor por cada 100 und o fracción. */
    frying: {
      pricePer100: 10000,
    },
    /** Máximo de unidades del mismo producto en un pedido. */
    maxPerProduct: 30,
    /** Punto de producción y reglas de domicilio (Malambo = gratis). */
    shipping: {
      origin: {
        lat: 10.852982,
        lng: -74.78122,
        label: 'DelisAna, Malambo',
      },
      freeRadiusKm: 2.5,
      localCost: 0,
      malamboCost: 4000,
      soledadCost: 8000,
      farCost: 12000,
    },
  },
};
