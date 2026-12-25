import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

export const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    // pg の既定値は無制限なので、DB に繋がらないときに待ち続けないようにする
    connectionTimeoutMillis: 5000
  })
});
