import { invites } from '../models';

export const createInviteCode = async () => {
  const invite = await invites.createInviteByAdmin();
  console.log(`invite code created: ${invite.inviteId}`);
  process.exit(0);
};
