import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { parseDatabaseUrl } from '../utils/database-url';

const { config, schema } = parseDatabaseUrl(process.env.DATABASE_URL);

export const prisma = new PrismaClient({
  adapter: new PrismaPg(config, { schema })
});
