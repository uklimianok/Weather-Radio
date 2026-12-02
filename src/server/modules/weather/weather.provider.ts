import type { WeatherReport } from '../../../shared/types.ts';

export type WeatherQuery = { city: string } | { latitude: number; longitude: number };

export interface WeatherProvider {
  /** Returns null when the city is not found. */
  get(query: WeatherQuery): Promise<WeatherReport | null>;
}
