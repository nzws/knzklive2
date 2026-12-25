import '../env';

import { parseArgs } from 'util';
import { addUser } from './add-user';
import { createInviteCode } from './create-invite-code';
import { generateKey } from './generate-key';

const usage = `KnzkLive CLI

yarn workspace server cli <command>

  generateKey                             鍵と SERVER_TOKEN を生成する
  createInviteCode                        招待コードを作成する
  addUser -a <account> [--create-tenant]  ユーザーを追加する (例: nzws@don.nzws.me)
`;

const run = async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      account: { type: 'string', short: 'a' },
      'create-tenant': { type: 'boolean', short: 'c' }
    }
  });

  switch (positionals[0]) {
    case 'generateKey':
      return generateKey();
    case 'createInviteCode':
      return createInviteCode();
    case 'addUser':
      return addUser({
        account: values.account,
        createTenant: values['create-tenant']
      });
    case undefined:
      console.log(usage);
      return;
    default:
      throw new Error(`Unknown command: ${positionals[0]}\n\n${usage}`);
  }
};

// Redis などの接続が残っていると終了しないので、明示的に終了する
run().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  }
);
