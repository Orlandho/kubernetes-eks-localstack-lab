import { z } from 'zod';

export const clientTelemetrySchema = z
  .object({
    category: z.enum([
      'pageview',
      'cli_command',
      'simulator_action',
      'chat_session',
      'ui_interaction',
    ]),
    route: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^\/[a-zA-Z0-9/_-]*$/, 'route must be a sanitized path'),
    latencyMs: z.number().min(0).max(60_000).default(0),
    statusCode: z.number().int().min(100).max(599).default(200),
  })
  .strict();

export type ClientTelemetryPayload = z.infer<typeof clientTelemetrySchema>;
