import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().default(''),
  DB_NAME: z.string().regex(/^[a-z0-9_]+$/),
  DB_POOL_SIZE: z.coerce.number().int().positive().default(10),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  ORG_NAME: z.string().default('ORG_NAME'),
  ORG_CONTACT: z.string().default('ORG_CONTACT'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const config = parsed.data;
