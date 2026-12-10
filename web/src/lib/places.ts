/**
 * "Stockholm area": a plain name for where the home is, worked out on the device from a short list of
 * cities. Nothing is looked up online and no address is used: only the nearest big town to the two
 * numbers, and only when it is close enough to be honest.
 */

/** [name, lat, lon] */
type Place = readonly [string, number, number];

// Big towns, with the Nordic countries a little denser (Lumen's home market).
const PLACES: readonly Place[] = [
  // Sweden
  ['Stockholm', 59.3293, 18.0686], ['Gothenburg', 57.7089, 11.9746], ['Malmö', 55.605, 13.0038],
  ['Uppsala', 59.8586, 17.6389], ['Västerås', 59.6099, 16.5448], ['Örebro', 59.2753, 15.2134],
  ['Linköping', 58.4108, 15.6214], ['Helsingborg', 56.0465, 12.6945], ['Jönköping', 57.7826, 14.1618],
  ['Norrköping', 58.5877, 16.1924], ['Lund', 55.7047, 13.191], ['Umeå', 63.8258, 20.263],
  ['Gävle', 60.6745, 17.1417], ['Borås', 57.721, 12.9401], ['Södertälje', 59.1955, 17.6253],
  ['Eskilstuna', 59.3666, 16.5077], ['Karlstad', 59.3793, 13.5036], ['Växjö', 56.8777, 14.8091],
  ['Halmstad', 56.6745, 12.8578], ['Sundsvall', 62.3908, 17.3069], ['Luleå', 65.5848, 22.1547],
  ['Trollhättan', 58.2837, 12.2886], ['Östersund', 63.1792, 14.6357], ['Kalmar', 56.6634, 16.3568],
  ['Falun', 60.6065, 15.6355], ['Skellefteå', 64.7507, 20.9528], ['Kristianstad', 56.0294, 14.1567],
  ['Karlskrona', 56.1612, 15.5869], ['Visby', 57.6348, 18.2948], ['Kiruna', 67.8558, 20.2253],
  ['Nyköping', 58.753, 17.0079], ['Varberg', 57.1056, 12.2508],
  // Norway, Denmark, Finland, Iceland
  ['Oslo', 59.9139, 10.7522], ['Bergen', 60.3913, 5.3221], ['Trondheim', 63.4305, 10.3951],
  ['Stavanger', 58.97, 5.7331], ['Tromsø', 69.6492, 18.9553], ['Kristiansand', 58.1599, 8.0182],
  ['Copenhagen', 55.6761, 12.5683], ['Aarhus', 56.1629, 10.2039], ['Odense', 55.4038, 10.4024],
  ['Aalborg', 57.048, 9.9187], ['Helsinki', 60.1699, 24.9384], ['Espoo', 60.2055, 24.6559],
  ['Tampere', 61.4978, 23.761], ['Turku', 60.4518, 22.2666], ['Oulu', 65.0121, 25.4651],
  ['Reykjavík', 64.1466, -21.9426],
  // Rest of Europe
  ['London', 51.5074, -0.1278], ['Manchester', 53.4808, -2.2426], ['Birmingham', 52.4862, -1.8904],
  ['Glasgow', 55.8642, -4.2518], ['Edinburgh', 55.9533, -3.1883], ['Leeds', 53.8008, -1.5491],
  ['Liverpool', 53.4084, -2.9916], ['Bristol', 51.4545, -2.5879], ['Belfast', 54.5973, -5.9301],
  ['Dublin', 53.3498, -6.2603], ['Cork', 51.8985, -8.4756], ['Paris', 48.8566, 2.3522],
  ['Lyon', 45.764, 4.8357], ['Marseille', 43.2965, 5.3698], ['Toulouse', 43.6047, 1.4442],
  ['Nice', 43.7102, 7.262], ['Bordeaux', 44.8378, -0.5792], ['Lille', 50.6292, 3.0573],
  ['Nantes', 47.2184, -1.5536], ['Strasbourg', 48.5734, 7.7521], ['Brussels', 50.8503, 4.3517],
  ['Antwerp', 51.2194, 4.4025], ['Amsterdam', 52.3676, 4.9041], ['Rotterdam', 51.9244, 4.4777],
  ['The Hague', 52.0705, 4.3007], ['Utrecht', 52.0907, 5.1214], ['Eindhoven', 51.4416, 5.4697],
  ['Luxembourg', 49.6116, 6.1319], ['Berlin', 52.52, 13.405], ['Hamburg', 53.5511, 9.9937],
  ['Munich', 48.1351, 11.582], ['Cologne', 50.9375, 6.9603], ['Frankfurt', 50.1109, 8.6821],
  ['Stuttgart', 48.7758, 9.1829], ['Düsseldorf', 51.2277, 6.7735], ['Leipzig', 51.3397, 12.3731],
  ['Dresden', 51.0504, 13.7373], ['Hanover', 52.3759, 9.732], ['Nuremberg', 49.4521, 11.0767],
  ['Bremen', 53.0793, 8.8017], ['Kiel', 54.3233, 10.1228], ['Vienna', 48.2082, 16.3738],
  ['Graz', 47.0707, 15.4395], ['Salzburg', 47.8095, 13.055], ['Zurich', 47.3769, 8.5417],
  ['Geneva', 46.2044, 6.1432], ['Basel', 47.5596, 7.5886], ['Bern', 46.948, 7.4474],
  ['Madrid', 40.4168, -3.7038], ['Barcelona', 41.3874, 2.1686], ['Valencia', 39.4699, -0.3763],
  ['Seville', 37.3891, -5.9845], ['Málaga', 36.7213, -4.4214], ['Bilbao', 43.263, -2.935],
  ['Palma', 39.5696, 2.6502], ['Las Palmas', 28.1235, -15.4363], ['Lisbon', 38.7223, -9.1393],
  ['Porto', 41.1579, -8.6291], ['Rome', 41.9028, 12.4964], ['Milan', 45.4642, 9.19],
  ['Naples', 40.8518, 14.2681], ['Turin', 45.0703, 7.6869], ['Florence', 43.7696, 11.2558],
  ['Bologna', 44.4949, 11.3426], ['Venice', 45.4408, 12.3155], ['Palermo', 38.1157, 13.3615],
  ['Athens', 37.9838, 23.7275], ['Thessaloniki', 40.6401, 22.9444], ['Warsaw', 52.2297, 21.0122],
  ['Kraków', 50.0647, 19.945], ['Gdańsk', 54.352, 18.6466], ['Wrocław', 51.1079, 17.0385],
  ['Poznań', 52.4064, 16.9252], ['Prague', 50.0755, 14.4378], ['Brno', 49.1951, 16.6068],
  ['Bratislava', 48.1486, 17.1077], ['Budapest', 47.4979, 19.0402], ['Ljubljana', 46.0569, 14.5058],
  ['Zagreb', 45.815, 15.9819], ['Belgrade', 44.7866, 20.4489], ['Sarajevo', 43.8563, 18.4131],
  ['Sofia', 42.6977, 23.3219], ['Bucharest', 44.4268, 26.1025], ['Cluj-Napoca', 46.7712, 23.6236],
  ['Chișinău', 47.0105, 28.8638], ['Kyiv', 50.4501, 30.5234], ['Lviv', 49.8397, 24.0297],
  ['Odesa', 46.4825, 30.7233], ['Minsk', 53.9006, 27.559], ['Vilnius', 54.6872, 25.2797],
  ['Riga', 56.9496, 24.1052], ['Tallinn', 59.437, 24.7536], ['Moscow', 55.7558, 37.6173],
  ['Saint Petersburg', 59.9311, 30.3609], ['Istanbul', 41.0082, 28.9784], ['Ankara', 39.9334, 32.8597],
  ['Izmir', 38.4237, 27.1428], ['Valletta', 35.8989, 14.5146], ['Nicosia', 35.1856, 33.3823],
  // Middle East and Africa
  ['Tel Aviv', 32.0853, 34.7818], ['Jerusalem', 31.7683, 35.2137], ['Beirut', 33.8938, 35.5018],
  ['Amman', 31.9454, 35.9284], ['Dubai', 25.2048, 55.2708], ['Abu Dhabi', 24.4539, 54.3773],
  ['Doha', 25.2854, 51.531], ['Riyadh', 24.7136, 46.6753], ['Jeddah', 21.4858, 39.1925],
  ['Kuwait City', 29.3759, 47.9774], ['Tehran', 35.6892, 51.389], ['Baghdad', 33.3152, 44.3661],
  ['Cairo', 30.0444, 31.2357], ['Alexandria', 31.2001, 29.9187], ['Casablanca', 33.5731, -7.5898],
  ['Marrakesh', 31.6295, -7.9811], ['Tunis', 36.8065, 10.1815], ['Algiers', 36.7538, 3.0588],
  ['Lagos', 6.5244, 3.3792], ['Accra', 5.6037, -0.187], ['Nairobi', -1.2921, 36.8219],
  ['Addis Ababa', 9.03, 38.74], ['Kampala', 0.3476, 32.5825], ['Dar es Salaam', -6.7924, 39.2083],
  ['Johannesburg', -26.2041, 28.0473], ['Cape Town', -33.9249, 18.4241], ['Durban', -29.8587, 31.0218],
  ['Dakar', 14.7167, -17.4677], ['Kinshasa', -4.4419, 15.2663], ['Luanda', -8.839, 13.2894],
  // Asia and Oceania
  ['Mumbai', 19.076, 72.8777], ['Delhi', 28.7041, 77.1025], ['Bangalore', 12.9716, 77.5946],
  ['Chennai', 13.0827, 80.2707], ['Kolkata', 22.5726, 88.3639], ['Hyderabad', 17.385, 78.4867],
  ['Karachi', 24.8607, 67.0011], ['Lahore', 31.5204, 74.3587], ['Dhaka', 23.8103, 90.4125],
  ['Colombo', 6.9271, 79.8612], ['Kathmandu', 27.7172, 85.324], ['Bangkok', 13.7563, 100.5018],
  ['Kuala Lumpur', 3.139, 101.6869], ['Singapore', 1.3521, 103.8198], ['Jakarta', -6.2088, 106.8456],
  ['Manila', 14.5995, 120.9842], ['Ho Chi Minh City', 10.8231, 106.6297], ['Hanoi', 21.0278, 105.8342],
  ['Hong Kong', 22.3193, 114.1694], ['Taipei', 25.033, 121.5654], ['Shanghai', 31.2304, 121.4737],
  ['Beijing', 39.9042, 116.4074], ['Shenzhen', 22.5431, 114.0579], ['Guangzhou', 23.1291, 113.2644],
  ['Chengdu', 30.5728, 104.0668], ['Seoul', 37.5665, 126.978], ['Busan', 35.1796, 129.0756],
  ['Tokyo', 35.6762, 139.6503], ['Osaka', 34.6937, 135.5023], ['Nagoya', 35.1815, 136.9066],
  ['Sapporo', 43.0618, 141.3545], ['Fukuoka', 33.5904, 130.4017], ['Almaty', 43.222, 76.8512],
  ['Tashkent', 41.2995, 69.2401], ['Sydney', -33.8688, 151.2093], ['Melbourne', -37.8136, 144.9631],
  ['Brisbane', -27.4698, 153.0251], ['Perth', -31.9505, 115.8605], ['Adelaide', -34.9285, 138.6007],
  ['Canberra', -35.2809, 149.13], ['Auckland', -36.8485, 174.7633], ['Wellington', -41.2865, 174.7762],
  ['Christchurch', -43.5321, 172.6362],
  // The Americas
  ['New York', 40.7128, -74.006], ['Los Angeles', 34.0522, -118.2437], ['Chicago', 41.8781, -87.6298],
  ['Houston', 29.7604, -95.3698], ['Phoenix', 33.4484, -112.074], ['Philadelphia', 39.9526, -75.1652],
  ['San Antonio', 29.4241, -98.4936], ['San Diego', 32.7157, -117.1611], ['Dallas', 32.7767, -96.797],
  ['Austin', 30.2672, -97.7431], ['San Francisco', 37.7749, -122.4194], ['San Jose', 37.3382, -121.8863],
  ['Seattle', 47.6062, -122.3321], ['Portland', 45.5152, -122.6784], ['Denver', 39.7392, -104.9903],
  ['Las Vegas', 36.1699, -115.1398], ['Salt Lake City', 40.7608, -111.891], ['Minneapolis', 44.9778, -93.265],
  ['Kansas City', 39.0997, -94.5786], ['St. Louis', 38.627, -90.1994], ['Detroit', 42.3314, -83.0458],
  ['Cleveland', 41.4993, -81.6944], ['Pittsburgh', 40.4406, -79.9959], ['Boston', 42.3601, -71.0589],
  ['Washington', 38.9072, -77.0369], ['Baltimore', 39.2904, -76.6122], ['Atlanta', 33.749, -84.388],
  ['Miami', 25.7617, -80.1918], ['Orlando', 28.5383, -81.3792], ['Tampa', 27.9506, -82.4572],
  ['Charlotte', 35.2271, -80.8431], ['Nashville', 36.1627, -86.7816], ['New Orleans', 29.9511, -90.0715],
  ['Honolulu', 21.3069, -157.8583], ['Anchorage', 61.2181, -149.9003], ['Toronto', 43.6532, -79.3832],
  ['Montreal', 45.5017, -73.5673], ['Vancouver', 49.2827, -123.1207], ['Calgary', 51.0447, -114.0719],
  ['Edmonton', 53.5461, -113.4938], ['Ottawa', 45.4215, -75.6972], ['Winnipeg', 49.8951, -97.1384],
  ['Quebec City', 46.8139, -71.208], ['Halifax', 44.6488, -63.5752], ['Mexico City', 19.4326, -99.1332],
  ['Guadalajara', 20.6597, -103.3496], ['Monterrey', 25.6866, -100.3161], ['Havana', 23.1136, -82.3666],
  ['San Juan', 18.4655, -66.1057], ['Panama City', 8.9824, -79.5199], ['Bogotá', 4.711, -74.0721],
  ['Medellín', 6.2442, -75.5812], ['Caracas', 10.4806, -66.9036], ['Quito', -0.1807, -78.4678],
  ['Lima', -12.0464, -77.0428], ['Santiago', -33.4489, -70.6693], ['Buenos Aires', -34.6037, -58.3816],
  ['Montevideo', -34.9011, -56.1645], ['São Paulo', -23.5505, -46.6333], ['Rio de Janeiro', -22.9068, -43.1729],
  ['Brasília', -15.7975, -47.8919], ['Belo Horizonte', -19.9167, -43.9345], ['Porto Alegre', -30.0346, -51.2177],
];

/** How far (km) a home may be from a town and still be called "<town> area". */
export const AREA_KM = 60;

/** Great-circle distance in km. */
export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = Math.PI / 180;
  const dLat = (bLat - aLat) * r;
  const dLon = (bLon - aLon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "Stockholm area" for a home near a town on the list, or null when none is close. */
export function areaName(lat: number, lon: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  let best: Place | null = null;
  let bestKm = Infinity;
  for (const p of PLACES) {
    const d = distanceKm(lat, lon, p[1], p[2]);
    if (d < bestKm) { bestKm = d; best = p; }
  }
  return best && bestKm <= AREA_KM ? `${best[0]} area` : null;
}

/**
 * Where north points on the plan, in words: "at the top", "on the right", "at the bottom left".
 * northDeg is clockwise from plan up (CONTRACT v1.4).
 */
export function northWords(northDeg: number): string {
  const d = ((Math.round(Number.isFinite(northDeg) ? northDeg : 0) % 360) + 360) % 360;
  const WORDS = ['at the top', 'at the top right', 'on the right', 'at the bottom right', 'at the bottom', 'at the bottom left', 'on the left', 'at the top left'];
  return WORDS[Math.round(d / 45) % 8]!;
}
