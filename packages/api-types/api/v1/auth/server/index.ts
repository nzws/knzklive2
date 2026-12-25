import type { ServerType } from '../../../../common/types';

export type Methods = {
  get: {
    query: {
      /** 利用者が入力した文字列。URL や `@user@example.com` でもよい */
      domain: string;
    };

    resBody: {
      type: ServerType;
      domain: string;
    };
  };
};
