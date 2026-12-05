import type { APIRoute } from 'astro';

export const prerender = true;

interface EarthEvent {
  id: string;
  title: string;
  category: 'storm' | 'wildfire' | 'volcano';
  lat: number;
  lon: number;
  intensity: number;
  date: string;
}

// 离线或构建期超时时的气候基准兜底（常见活跃火山与季风气旋带）
const FALLBACK_EVENTS: EarthEvent[] = [
  { id: 'fallback-kilauea', title: 'Kilauea Volcano', category: 'volcano', lat: 19.4069, lon: -155.2834, intensity: 0.85, date: '' },
  { id: 'fallback-etna', title: 'Mount Etna', category: 'volcano', lat: 37.751, lon: 14.9934, intensity: 0.78, date: '' },
  { id: 'fallback-sakurajima', title: 'Sakurajima', category: 'volcano', lat: 31.585, lon: 130.657, intensity: 0.72, date: '' },
  { id: 'fallback-wpac', title: 'Western Pacific Low', category: 'storm', lat: 16.5, lon: 136.0, intensity: 0.9, date: '' },
  { id: 'fallback-natl', title: 'North Atlantic Cyclone', category: 'storm', lat: 24.0, lon: -62.0, intensity: 0.75, date: '' },
];

function mapEonetCategory(catId: string): EarthEvent['category'] | null {
  if (catId === 'severeStorms') return 'storm';
  if (catId === 'wildfires') return 'wildfire';
  if (catId === 'volcanoes') return 'volcano';
  return null;
}

async function fetchNasaEonetSnapshot(): Promise<{ source: string; events: EarthEvent[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);

  try {
    const res = await fetch(
      'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=28&category=severeStorms,wildfires,volcanoes',
      {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json: any = await res.json();
    const rawEvents: any[] = Array.isArray(json?.events) ? json.events : [];

    const events: EarthEvent[] = [];
    for (const ev of rawEvents) {
      const catId = ev?.categories?.[0]?.id || '';
      const category = mapEonetCategory(catId);
      if (!category) continue;
      const geoms: any[] = Array.isArray(ev?.geometry) ? ev.geometry : [];
      const latest = geoms[geoms.length - 1];
      const coords = latest?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) continue;

      const lon = Number(coords[0]);
      const lat = Number(coords[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

      const mag = Number(latest?.magnitudeValue || 0);
      const intensity =
        category === 'storm'
          ? Math.min(1.0, Math.max(0.55, mag > 0 ? mag / 110 : 0.82))
          : category === 'volcano'
            ? 0.85
            : 0.72;

      events.push({
        id: String(ev.id || `${category}-${events.length}`),
        title: String(ev.title || category),
        category,
        lat,
        lon,
        intensity,
        date: String(latest?.date || ''),
      });
    }

    if (events.length > 0) {
      return { source: 'nasa-eonet-ssg', events: events.slice(0, 24) };
    }
  } catch {
    // 静默降级至气候基准数据，确保 SSG 构建永远稳定通过
  } finally {
    clearTimeout(timer);
  }

  return { source: 'climate-baseline-ssg', events: FALLBACK_EVENTS };
}

export const GET: APIRoute = async () => {
  const snapshot = await fetchNasaEonetSnapshot();
  return new Response(
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      source: snapshot.source,
      events: snapshot.events,
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
      },
    }
  );
};
