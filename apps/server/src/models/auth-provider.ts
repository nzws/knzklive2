import { AuthProviderType, PrismaClient } from '../generated/prisma/client';

export const AuthProviders = (
  prismaAuthProvider: PrismaClient['authProvider']
) =>
  Object.assign(prismaAuthProvider, {
    /** 同時に登録された場合は、先に保存されたものを返す */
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

      await prismaAuthProvider.createMany({
        data: { domain, ...data },
        skipDuplicates: true
      });
      await prismaAuthProvider.updateMany({
        where: {
          domain,
          OR: [{ redirectUrl: null }, { redirectUrl: { not: redirectUrl } }]
        },
        data
      });

      return prismaAuthProvider.findUniqueOrThrow({ where: { domain } });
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
