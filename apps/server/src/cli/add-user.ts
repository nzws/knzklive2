import { tenants, users } from '../models';

export const addUser = async (flags: {
  account?: string;
  createTenant?: boolean;
}) => {
  const { createTenant, account } = flags;
  if (!account) {
    throw new Error('account (e.g. nzws@don.nzws.me) is required');
  }

  const user = await users.createAccount(account);
  console.log(`user ${user.account} (id=${user.id}) created`);

  if (!createTenant) {
    process.exit(0);
  }

  const slug = user.account.split('@')[0];
  if (!slug) {
    throw new Error('Invalid account');
  }

  const tenant = await tenants.createTenant(slug, user);

  console.log(`tenant ${tenant.slug} (id=${tenant.id}) created`);
  process.exit(0);
};
