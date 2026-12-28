import { connection } from 'next/server';

import { isServedTile } from '@/lib/mapTiles';
import { allow, clientIp } from '@/server/rateLimit';

/** One OpenStreetMap tile, through our server. Tiles change rarely: a week in every cache */
const TILE_SERVER = 'https://tile.openstreetmap.org';
const USER_AGENT = 'EnSushi-pedidos/1.0 (mapa de envios de un local de comida)';
const MAX_CACHED = 1500;
const CACHE_HEADER = 'public, max-age=604800, stale-while-revalidate=86400';

interface CachedTile {
  body: ArrayBuffer;
  type: string;
}

const store = globalThis as typeof globalThis & { ensushiTiles?: Map<string, CachedTile>; ensushiTileFetches?: Map<string, Promise<CachedTile | null>> };
const cache = (store.ensushiTiles ??= new Map());
const inFlight = (store.ensushiTileFetches ??= new Map());

const fetchTile = async (key: string): Promise<CachedTile | null> => {
  try {
    const response = await fetch(`${TILE_SERVER}/${key}.png`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const tile = { body: await response.arrayBuffer(), type: response.headers.get('content-type') ?? 'image/png' };
    // A small LRU: the oldest goes first
    cache.set(key, tile);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
    return tile;
  } catch {
    return null;
  }
};

/** GET /api/mapa/[z]/[x]/[y].png */
export async function GET(request: Request, { params }: RouteContext<'/api/mapa/[z]/[x]/[y]'>) {
  await connection();
  const { z, x, y } = await params;
  const match = /^(\d+)\.png$/.exec(y);
  const [zoom, column, row] = [Number(z), Number(x), Number(match?.[1])];
  if (!match || !isServedTile(zoom, column, row)) return new Response('Fuera del mapa.', { status: 404 });
  // A map moving around asks for many tiles at once: a generous limit, only against abuse
  if (!allow(`mapa:${clientIp(request)}`, 900, 60_000)) return new Response('Demasiados pedidos.', { status: 429 });

  const key = `${zoom}/${column}/${row}`;
  let tile = cache.get(key) ?? null;
  if (tile) {
    cache.delete(key);
    cache.set(key, tile);
  } else {
    let pending = inFlight.get(key);
    if (!pending) {
      pending = fetchTile(key).finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }
    tile = await pending;
  }
  if (!tile) return new Response('No se pudo bajar el mapa.', { status: 502, headers: { 'Cache-Control': 'no-store' } });
  return new Response(tile.body, { headers: { 'Content-Type': tile.type, 'Cache-Control': CACHE_HEADER } });
}
