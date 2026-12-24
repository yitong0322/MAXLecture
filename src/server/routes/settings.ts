// The app's settings (src/shared/settings.ts): the language of the interface and of what the AI writes.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { routePatterns } from '../../shared/api';
import { LANGUAGES, type Language } from '../../shared/i18n';
import type { AppSettingsResponse } from '../../shared/settings';
import type { ServerDeps } from '../deps';
import { parseBody } from '../http';
import { createSettingsStore, type SettingsStore } from '../settings/appSettings';

const UpdateBodySchema = z.object({ language: z.enum(LANGUAGES as [Language, ...Language[]]).optional() });

export default async function settingsRoutes(app: FastifyInstance, deps: ServerDeps) {
  const settings: SettingsStore = deps.settings ?? createSettingsStore(deps.dataDir);
  app.get(routePatterns.settings, async (): Promise<AppSettingsResponse> => ({ settings: settings.get() }));
  app.put(routePatterns.settings, async (req): Promise<AppSettingsResponse> => ({ settings: settings.update(parseBody(UpdateBodySchema, req.body ?? {})) }));
}
