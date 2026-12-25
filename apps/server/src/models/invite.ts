import type { Invite, PrismaClient, User } from '../generated/prisma/client';
import crypto from 'crypto';
import { InvitePublic } from 'api-types/common/types';
import { tenants } from '.';
import { prisma } from './_client';

export const Invites = (prismaInvite: PrismaClient['invite']) =>
  Object.assign(prismaInvite, {
    get: async (inviteId: string): Promise<Invite | undefined> => {
      return (
        (await prismaInvite.findUnique({
          where: {
            inviteId
          }
        })) || undefined
      );
    },
    getPublic: (invite: Invite): InvitePublic => ({
      inviteId: invite.inviteId,
      createdBy: invite.createdById || undefined,
      usedBy: invite.usedById || undefined
    }),
    getList: async (userId: number): Promise<Invite[]> => {
      return await prismaInvite.findMany({
        where: {
          createdById: userId
        }
      });
    },
    createInvite: async (user: User): Promise<Invite> => {
      if (!process.env.ALLOW_ANONYMOUS_INVITE) {
        throw new InviteDisabledError();
      }

      const currentTenants = await tenants.getByOwnerId(user.id);
      if (currentTenants.length <= 0) {
        throw new NoTenantError();
      }

      return await prisma.$transaction(async tx => {
        // 同時に発行しても上限を超えないように、同じユーザーの発行を順番に処理する
        await tx.user.update({
          where: { id: user.id },
          data: { id: user.id }
        });

        const count = await tx.invite.count({
          where: {
            createdById: user.id
          }
        });
        if (count >= 5) {
          throw new TooManyInvitesError();
        }

        return await tx.invite.create({
          data: {
            inviteId: crypto.randomUUID(),
            createdById: user.id
          }
        });
      });
    },
    createInviteByAdmin: async (): Promise<Invite> => {
      const inviteId = crypto.randomUUID();

      const invite = await prismaInvite.create({
        data: {
          inviteId
        }
      });

      return invite;
    }
  });

export class TooManyInvitesError extends Error {
  constructor() {
    super('Too many invites');
  }
}

export class NoTenantError extends Error {
  constructor() {
    super('Invite user must have a tenant');
  }
}

export class InviteDisabledError extends Error {
  constructor() {
    super('Invites are disabled');
  }
}
