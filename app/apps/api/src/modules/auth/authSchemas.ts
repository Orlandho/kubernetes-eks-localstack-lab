import { z } from 'zod';

export const loginPayloadSchema = z
  .object({
    username: z.string().trim().min(2).max(64),
    password: z.string().min(8).max(128),
  })
  .strict();

export type LoginPayload = z.infer<typeof loginPayloadSchema>;
