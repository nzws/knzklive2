import { AuthProviderType, PrismaClient } from '../generated/prisma/client';

export const AuthProviders = (
  prismaAuthProvider: PrismaClient['authProvider']
) =>
  Object.assign(prismaAuthProvider, {
    createClient: async (
      domain: string,
      clientId: string,
      clientSecret: string,
      redirectUrl: string
    ) => {
      const data = {
        type: AuthProviderType.Mastodon,
        clientId,
        clientSecret,
        redirectUrl
      };

      await prismaAuthProvider.upsert({
        where: { domain },
        create: { domain, ...data },
        update: data
      });
    },
    get: async (domain: string) => {
      const authProvider = await prismaAuthProvider.findUnique({
        where: {
          domain
        }
      });

      return authProvider || undefined;
    }
  });
