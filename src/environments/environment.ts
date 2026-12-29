export const environment = {
  production: true,
  supabaseUrl: 'https://ugeywpbymtwojvrcjcdz.supabase.co',
  supabaseAnonKey: 'sb_publishable_miOKonGtvzkYmaL4jtWqOA_Xjo1kDZW',
  /** Perfil de Instagram: botón «Síguenos» en el inicio y en la confirmación. */
  instagramUrl: 'https://www.instagram.com/delisana.pasabocas',
  /** Nequi, Bancolombia y WhatsApp no van aquí: solo salen de Ajustes (business_settings). */
  business: {
    name: 'DelisAna',
    city: 'Malambo, Atlántico',
    /** Ruta del QR de Nequi en /public (usa PNG recortado solo al código). */
    nequiQrImage: '/nequi-qr2.jpeg',
    /** Número al que paga ese QR: si en Ajustes hay otro, el QR no se muestra. */
    nequiQrNumber: '3226195867',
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
