import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isStationId } from '../../shared/stations.ts';
import { badRequest, notFound } from '../errors.ts';
import type { RadioService } from '../modules/radio/radio.service.ts';
import type { TracksRepository } from '../modules/radio/tracks.repository.ts';
import type { UsersRepository } from '../modules/users/users.repository.ts';
import type { WeatherService } from '../modules/weather/weather.service.ts';

const weatherQuerySchema = z.union([
  z.object({ city: z.string().trim().min(1).max(100) }),
  z.object({ lat: z.coerce.number().min(-90).max(90), lon: z.coerce.number().min(-180).max(180) }),
]);

export function apiRoutes(
  app: FastifyInstance,
  deps: {
    weather: WeatherService;
    radio: RadioService;
    tracks: TracksRepository;
    users: UsersRepository;
    defaultCity: string;
    musicDir: string;
  },
) {
  app.get('/api/config', async () => ({ defaultCity: deps.defaultCity }));

  app.get('/api/weather', async (req) => {
    const parsed = weatherQuerySchema.safeParse(req.query);
    if (!parsed.success) throw badRequest('Give ?city=… or ?lat=…&lon=…');
    const q = parsed.data;
    const report = await deps.weather.get('city' in q ? { city: q.city } : { latitude: q.lat, longitude: q.lon });
    if (!report) throw notFound('City not found');
    return report;
  });

  app.get<{ Params: { id: string } }>('/api/stations/:id/history', async (req) => {
    if (!isStationId(req.params.id)) throw notFound('Unknown station');
    return deps.radio.history(req.params.id);
  });

  app.get('/api/stats', async () => ({ registered: await deps.users.count() }));

  // Audio files are served by track id, never by a path coming from the
  // browser, so nobody can ask for "../../.env". @fastify/static adds
  // HTTP Range support, which the <audio> element needs for seeking.
  app.get<{ Params: { id: string } }>('/media/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw notFound();
    const filePath = await deps.tracks.filePath(id);
    if (!filePath) throw notFound('Track not found');
    return reply.sendFile(filePath, deps.musicDir, { maxAge: '1d', cacheControl: true });
  });
}
