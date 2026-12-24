// Asks a model for one JSON object, and once more when the answer is none.
import type { ZodType } from 'zod';
import type { ModelGatewayAdapter } from '../../shared/adapters';
import { extractAndValidateJson, JsonExtractionError } from '../../shared/schemas';
import type { ModelTier } from '../../shared/types';

export interface JsonRequest<T> {
  tier?: ModelTier;
  system: string;
  user: string;
  schema: ZodType<T>;
  signal?: AbortSignal;
}

export async function generateJson<T>(gateway: ModelGatewayAdapter, { tier = 'fast', system, user, schema, signal }: JsonRequest<T>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const content = attempt === 0 ? user : `${user}\n\nYour previous answer was not valid JSON for the schema. Output only the JSON object.`;
    const res = await gateway.generateText({ tier, system, messages: [{ role: 'user', content }], jsonMode: true, signal });
    try {
      return extractAndValidateJson(res.text, schema);
    } catch (err) {
      if (!(err instanceof JsonExtractionError)) throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}
