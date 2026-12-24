// Model gateway endpoints: status, settings (API keys always shortened), test call.
import type { FastifyInstance } from 'fastify';
import type { ModelGatewayAdapter } from '../../shared/adapters';
import {
  routePatterns,
  type ModelStatusResponse,
  type ModelTestResponse,
  type UpdateModelSettingsResponse,
} from '../../shared/api';
import { ModelTestBodySchema, UpdateModelSettingsBodySchema } from '../../shared/schemas';
import type { ServerDeps } from '../deps';
import { ApiError, parseBody } from '../http';

export function requireGateway(deps: ServerDeps): ModelGatewayAdapter {
  if (!deps.gateway) throw new ApiError('NO_MODEL_CONFIGURED', 'The model gateway is not available');
  return deps.gateway;
}

export default async function modelsRoutes(app: FastifyInstance, deps: ServerDeps) {
  app.get(routePatterns.modelStatus, async (req): Promise<ModelStatusResponse> => {
    const gateway = requireGateway(deps);
    const [providers, settings] = await Promise.all([
      gateway.describeProviders ? gateway.describeProviders({ fresh: (req.query as { fresh?: string }).fresh === '1' }) : gateway.detectAvailableProviders(),
      gateway.getSettings(),
    ]);
    return { providers, settings };
  });

  app.put(routePatterns.modelSettings, async (req): Promise<UpdateModelSettingsResponse> => {
    const gateway = requireGateway(deps);
    const body = parseBody(UpdateModelSettingsBodySchema, req.body ?? {});
    return { settings: await gateway.updateSettings(body) };
  });

  app.post(routePatterns.modelTest, async (req): Promise<ModelTestResponse> => {
    const gateway = requireGateway(deps);
    const { tier, route, prompt } = parseBody(ModelTestBodySchema, req.body ?? {});
    const res = await gateway.generateText({
      tier,
      ...(route ? { route } : {}),
      messages: [{ role: 'user', content: prompt ?? 'Reply with one short sentence confirming you are connected.' }],
      maxTokens: 200,
    });
    return { ok: true, text: res.text, provider: res.provider, model: res.model, tier };
  });
}
