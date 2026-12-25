import type { AspidaClient } from 'aspida';
import { dataToURLString } from 'aspida';
import type { Methods as Methods_b3exqt } from './v1/about';
import type { Methods as Methods_11s0s81 } from './v1/auth/mastodon/callback/_domain@string';
import type { Methods as Methods_yck5jm } from './v1/auth/mastodon/login';
import type { Methods as Methods_g7lqtw } from './v1/auth/mastodon/refresh';
import type { Methods as Methods_1alo4nn } from './v1/auth/mastodon/revoke';
import type { Methods as Methods_vwwzrm } from './v1/auth/mastodon/token';
import type { Methods as Methods_tmbgln } from './v1/auth/misskey/callback/_domain@string';
import type { Methods as Methods_rweivk } from './v1/auth/misskey/login';
import type { Methods as Methods_7ek692 } from './v1/auth/misskey/refresh';
import type { Methods as Methods_12e73wp } from './v1/auth/misskey/revoke';
import type { Methods as Methods_oqqrxc } from './v1/auth/misskey/token';
import type { Methods as Methods_ugx0k } from './v1/auth/mycroblog/callback/_domain@string';
import type { Methods as Methods_18b7nfv } from './v1/auth/mycroblog/login';
import type { Methods as Methods_1kb270l } from './v1/auth/mycroblog/refresh';
import type { Methods as Methods_o04tsc } from './v1/auth/mycroblog/revoke';
import type { Methods as Methods_6chkro } from './v1/auth/mycroblog/statuses';
import type { Methods as Methods_mdeuob } from './v1/auth/mycroblog/token';
import type { Methods as Methods_1xr7ihc } from './v1/auth/server';
import type { Methods as Methods_1l7izl6 } from './v1/internals/push/action';
import type { Methods as Methods_jvbbec } from './v1/internals/push/check-token';
import type { Methods as Methods_1iiv4ik } from './v1/internals/video/check-outdated';
import type { Methods as Methods_gu6xh7 } from './v1/internals/video/signal';
import type { Methods as Methods_a24e26 } from './v1/invites';
import type { Methods as Methods_l6a9uv } from './v1/lives/_liveId@number';
import type { Methods as Methods_1xrcwxj } from './v1/lives/_liveId@number/check-relation';
import type { Methods as Methods_1n6zere } from './v1/lives/_liveId@number/comments';
import type { Methods as Methods_1lxg5o7 } from './v1/lives/_liveId@number/count';
import type { Methods as Methods_hchnah } from './v1/lives/_liveId@number/url';
import type { Methods as Methods_1ou31sr } from './v1/lives/explore';
import type { Methods as Methods_1jqr2r8 } from './v1/lives/find/_slug@string/_idInTenant@number';
import type { Methods as Methods_5gnb9l } from './v1/streams';
import type { Methods as Methods_1veam95 } from './v1/streams/_liveId@number';
import type { Methods as Methods_1rprl8g } from './v1/streams/_liveId@number/action';
import type { Methods as Methods_xu6x0k } from './v1/streams/_liveId@number/comment-viewer-url';
import type { Methods as Methods_1atwewx } from './v1/streams/_liveId@number/recording';
import type { Methods as Methods_dnsr } from './v1/streams/_liveId@number/url';
import type { Methods as Methods_9qhh6i } from './v1/streams/thumbnail';
import type { Methods as Methods_1jkaejl } from './v1/tenants';
import type { Methods as Methods_e5218j } from './v1/tenants/_tenantId@number';
import type { Methods as Methods_oshzm6 } from './v1/tenants/_tenantId@number/auto-mod';
import type { Methods as Methods_bvnwsq } from './v1/tenants/_tenantId@number/auto-mod/_id@number';
import type { Methods as Methods_14fcgzb } from './v1/tenants/_tenantId@number/lives';
import type { Methods as Methods_15me5i4 } from './v1/tenants/find/_slugOrId';
import type { Methods as Methods_1dslozc } from './v1/tenants/find/_slugOrId/lives';
import type { Methods as Methods_1npqkyd } from './v1/users/_userId@number';
import type { Methods as Methods_zyr5pb } from './v1/users/me';
import type { Methods as Methods_1g8nz8q } from './v1/videos/_liveId@number';
import type { Methods as Methods_117kp4t } from './v1/videos/_liveId@number/event';

const api = <T>({ baseURL, fetch }: AspidaClient<T>) => {
  const prefix = (baseURL === undefined ? '' : baseURL).replace(/\/$/, '');
  const PATH0 = '/v1/about';
  const PATH1 = '/v1/auth/mastodon/callback';
  const PATH2 = '/v1/auth/mastodon/login';
  const PATH3 = '/v1/auth/mastodon/refresh';
  const PATH4 = '/v1/auth/mastodon/revoke';
  const PATH5 = '/v1/auth/mastodon/token';
  const PATH6 = '/v1/auth/misskey/callback';
  const PATH7 = '/v1/auth/misskey/login';
  const PATH8 = '/v1/auth/misskey/refresh';
  const PATH9 = '/v1/auth/misskey/revoke';
  const PATH10 = '/v1/auth/misskey/token';
  const PATH11 = '/v1/auth/mycroblog/callback';
  const PATH12 = '/v1/auth/mycroblog/login';
  const PATH13 = '/v1/auth/mycroblog/refresh';
  const PATH14 = '/v1/auth/mycroblog/revoke';
  const PATH15 = '/v1/auth/mycroblog/statuses';
  const PATH16 = '/v1/auth/mycroblog/token';
  const PATH17 = '/v1/auth/server';
  const PATH18 = '/v1/internals/push/action';
  const PATH19 = '/v1/internals/push/check-token';
  const PATH20 = '/v1/internals/video/check-outdated';
  const PATH21 = '/v1/internals/video/signal';
  const PATH22 = '/v1/invites';
  const PATH23 = '/v1/lives';
  const PATH24 = '/check-relation';
  const PATH25 = '/comments';
  const PATH26 = '/count';
  const PATH27 = '/url';
  const PATH28 = '/v1/lives/explore';
  const PATH29 = '/v1/lives/find';
  const PATH30 = '/v1/streams';
  const PATH31 = '/action';
  const PATH32 = '/comment-viewer-url';
  const PATH33 = '/recording';
  const PATH34 = '/v1/streams/thumbnail';
  const PATH35 = '/v1/tenants';
  const PATH36 = '/auto-mod';
  const PATH37 = '/lives';
  const PATH38 = '/v1/tenants/find';
  const PATH39 = '/v1/users';
  const PATH40 = '/v1/users/me';
  const PATH41 = '/v1/videos';
  const PATH42 = '/event';
  const GET = 'GET';
  const POST = 'POST';
  const DELETE = 'DELETE';
  const PATCH = 'PATCH';

  return {
    v1: {
      about: {
        get: (option?: { headers?: Methods_b3exqt['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
          fetch<Methods_b3exqt['get']['resBody']>(prefix, PATH0, GET, option).json(),
        $get: (option?: { headers?: Methods_b3exqt['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
          fetch<Methods_b3exqt['get']['resBody']>(prefix, PATH0, GET, option).json().then(r => r.body),
        $path: () => `${prefix}${PATH0}`,
      },
      auth: {
        mastodon: {
          callback: {
            _domain: (val4: string) => {
              const prefix4 = `${PATH1}/${val4}`;

              return {
                get: (option: { query: Methods_11s0s81['get']['query'], config?: T | undefined }) =>
                  fetch<Methods_11s0s81['get']['resBody']>(prefix, prefix4, GET, option).json(),
                $get: (option: { query: Methods_11s0s81['get']['query'], config?: T | undefined }) =>
                  fetch<Methods_11s0s81['get']['resBody']>(prefix, prefix4, GET, option).json().then(r => r.body),
                $path: (option?: { method?: 'get' | undefined; query: Methods_11s0s81['get']['query'] } | undefined) =>
                  `${prefix}${prefix4}${option && option.query ? `?${dataToURLString(option.query)}` : ''}`,
              };
            },
          },
          login: {
            get: (option: { query: Methods_yck5jm['get']['query'], config?: T | undefined }) =>
              fetch<Methods_yck5jm['get']['resBody']>(prefix, PATH2, GET, option).json(),
            $get: (option: { query: Methods_yck5jm['get']['query'], config?: T | undefined }) =>
              fetch<Methods_yck5jm['get']['resBody']>(prefix, PATH2, GET, option).json().then(r => r.body),
            $path: (option?: { method?: 'get' | undefined; query: Methods_yck5jm['get']['query'] } | undefined) =>
              `${prefix}${PATH2}${option && option.query ? `?${dataToURLString(option.query)}` : ''}`,
          },
          refresh: {
            post: (option: { body: Methods_g7lqtw['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_g7lqtw['post']['resBody']>(prefix, PATH3, POST, option).json(),
            $post: (option: { body: Methods_g7lqtw['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_g7lqtw['post']['resBody']>(prefix, PATH3, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH3}`,
          },
          revoke: {
            post: (option: { body: Methods_1alo4nn['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_1alo4nn['post']['resBody']>(prefix, PATH4, POST, option).json(),
            $post: (option: { body: Methods_1alo4nn['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_1alo4nn['post']['resBody']>(prefix, PATH4, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH4}`,
          },
          token: {
            post: (option: { body: Methods_vwwzrm['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_vwwzrm['post']['resBody']>(prefix, PATH5, POST, option).json(),
            $post: (option: { body: Methods_vwwzrm['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_vwwzrm['post']['resBody']>(prefix, PATH5, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH5}`,
          },
        },
        misskey: {
          callback: {
            _domain: (val4: string) => {
              const prefix4 = `${PATH6}/${val4}`;

              return {
                get: (option: { query: Methods_tmbgln['get']['query'], config?: T | undefined }) =>
                  fetch<Methods_tmbgln['get']['resBody']>(prefix, prefix4, GET, option).json(),
                $get: (option: { query: Methods_tmbgln['get']['query'], config?: T | undefined }) =>
                  fetch<Methods_tmbgln['get']['resBody']>(prefix, prefix4, GET, option).json().then(r => r.body),
                $path: (option?: { method?: 'get' | undefined; query: Methods_tmbgln['get']['query'] } | undefined) =>
                  `${prefix}${prefix4}${option && option.query ? `?${dataToURLString(option.query)}` : ''}`,
              };
            },
          },
          login: {
            get: (option: { query: Methods_rweivk['get']['query'], config?: T | undefined }) =>
              fetch<Methods_rweivk['get']['resBody']>(prefix, PATH7, GET, option).json(),
            $get: (option: { query: Methods_rweivk['get']['query'], config?: T | undefined }) =>
              fetch<Methods_rweivk['get']['resBody']>(prefix, PATH7, GET, option).json().then(r => r.body),
            $path: (option?: { method?: 'get' | undefined; query: Methods_rweivk['get']['query'] } | undefined) =>
              `${prefix}${PATH7}${option && option.query ? `?${dataToURLString(option.query)}` : ''}`,
          },
          refresh: {
            post: (option: { body: Methods_7ek692['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_7ek692['post']['resBody']>(prefix, PATH8, POST, option).json(),
            $post: (option: { body: Methods_7ek692['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_7ek692['post']['resBody']>(prefix, PATH8, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH8}`,
          },
          revoke: {
            post: (option: { body: Methods_12e73wp['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_12e73wp['post']['resBody']>(prefix, PATH9, POST, option).json(),
            $post: (option: { body: Methods_12e73wp['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_12e73wp['post']['resBody']>(prefix, PATH9, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH9}`,
          },
          token: {
            post: (option: { body: Methods_oqqrxc['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_oqqrxc['post']['resBody']>(prefix, PATH10, POST, option).json(),
            $post: (option: { body: Methods_oqqrxc['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_oqqrxc['post']['resBody']>(prefix, PATH10, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH10}`,
          },
        },
        mycroblog: {
          callback: {
            _domain: (val4: string) => {
              const prefix4 = `${PATH11}/${val4}`;

              return {
                get: (option: { query: Methods_ugx0k['get']['query'], config?: T | undefined }) =>
                  fetch<Methods_ugx0k['get']['resBody']>(prefix, prefix4, GET, option).json(),
                $get: (option: { query: Methods_ugx0k['get']['query'], config?: T | undefined }) =>
                  fetch<Methods_ugx0k['get']['resBody']>(prefix, prefix4, GET, option).json().then(r => r.body),
                $path: (option?: { method?: 'get' | undefined; query: Methods_ugx0k['get']['query'] } | undefined) =>
                  `${prefix}${prefix4}${option && option.query ? `?${dataToURLString(option.query)}` : ''}`,
              };
            },
          },
          login: {
            get: (option: { query: Methods_18b7nfv['get']['query'], config?: T | undefined }) =>
              fetch<Methods_18b7nfv['get']['resBody']>(prefix, PATH12, GET, option).json(),
            $get: (option: { query: Methods_18b7nfv['get']['query'], config?: T | undefined }) =>
              fetch<Methods_18b7nfv['get']['resBody']>(prefix, PATH12, GET, option).json().then(r => r.body),
            $path: (option?: { method?: 'get' | undefined; query: Methods_18b7nfv['get']['query'] } | undefined) =>
              `${prefix}${PATH12}${option && option.query ? `?${dataToURLString(option.query)}` : ''}`,
          },
          refresh: {
            post: (option: { body: Methods_1kb270l['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_1kb270l['post']['resBody']>(prefix, PATH13, POST, option).json(),
            $post: (option: { body: Methods_1kb270l['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_1kb270l['post']['resBody']>(prefix, PATH13, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH13}`,
          },
          revoke: {
            post: (option: { body: Methods_o04tsc['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_o04tsc['post']['resBody']>(prefix, PATH14, POST, option).json(),
            $post: (option: { body: Methods_o04tsc['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_o04tsc['post']['resBody']>(prefix, PATH14, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH14}`,
          },
          statuses: {
            post: (option: { body: Methods_6chkro['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_6chkro['post']['resBody']>(prefix, PATH15, POST, option).json(),
            $post: (option: { body: Methods_6chkro['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_6chkro['post']['resBody']>(prefix, PATH15, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH15}`,
          },
          token: {
            post: (option: { body: Methods_mdeuob['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_mdeuob['post']['resBody']>(prefix, PATH16, POST, option).json(),
            $post: (option: { body: Methods_mdeuob['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_mdeuob['post']['resBody']>(prefix, PATH16, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH16}`,
          },
        },
        server: {
          get: (option: { query: Methods_1xr7ihc['get']['query'], config?: T | undefined }) =>
            fetch<Methods_1xr7ihc['get']['resBody']>(prefix, PATH17, GET, option).json(),
          $get: (option: { query: Methods_1xr7ihc['get']['query'], config?: T | undefined }) =>
            fetch<Methods_1xr7ihc['get']['resBody']>(prefix, PATH17, GET, option).json().then(r => r.body),
          $path: (option?: { method?: 'get' | undefined; query: Methods_1xr7ihc['get']['query'] } | undefined) =>
            `${prefix}${PATH17}${option && option.query ? `?${dataToURLString(option.query)}` : ''}`,
        },
      },
      internals: {
        push: {
          action: {
            post: (option: { body: Methods_1l7izl6['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_1l7izl6['post']['resBody']>(prefix, PATH18, POST, option).json(),
            $post: (option: { body: Methods_1l7izl6['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_1l7izl6['post']['resBody']>(prefix, PATH18, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH18}`,
          },
          check_token: {
            post: (option: { body: Methods_jvbbec['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_jvbbec['post']['resBody']>(prefix, PATH19, POST, option).json(),
            $post: (option: { body: Methods_jvbbec['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_jvbbec['post']['resBody']>(prefix, PATH19, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH19}`,
          },
        },
        video: {
          check_outdated: {
            post: (option: { body: Methods_1iiv4ik['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_1iiv4ik['post']['resBody']>(prefix, PATH20, POST, option).json(),
            $post: (option: { body: Methods_1iiv4ik['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_1iiv4ik['post']['resBody']>(prefix, PATH20, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH20}`,
          },
          signal: {
            post: (option: { body: Methods_gu6xh7['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_gu6xh7['post']['resBody']>(prefix, PATH21, POST, option).json(),
            $post: (option: { body: Methods_gu6xh7['post']['reqBody'], config?: T | undefined }) =>
              fetch<Methods_gu6xh7['post']['resBody']>(prefix, PATH21, POST, option).json().then(r => r.body),
            $path: () => `${prefix}${PATH21}`,
          },
        },
      },
      invites: {
        get: (option: { headers: Methods_a24e26['get']['reqHeaders'], config?: T | undefined }) =>
          fetch<Methods_a24e26['get']['resBody']>(prefix, PATH22, GET, option).json(),
        $get: (option: { headers: Methods_a24e26['get']['reqHeaders'], config?: T | undefined }) =>
          fetch<Methods_a24e26['get']['resBody']>(prefix, PATH22, GET, option).json().then(r => r.body),
        post: (option: { headers: Methods_a24e26['post']['reqHeaders'], config?: T | undefined }) =>
          fetch<Methods_a24e26['post']['resBody']>(prefix, PATH22, POST, option).json(),
        $post: (option: { headers: Methods_a24e26['post']['reqHeaders'], config?: T | undefined }) =>
          fetch<Methods_a24e26['post']['resBody']>(prefix, PATH22, POST, option).json().then(r => r.body),
        $path: () => `${prefix}${PATH22}`,
      },
      lives: {
        _liveId: (val2: number) => {
          const prefix2 = `${PATH23}/${val2}`;

          return {
            check_relation: {
              post: (option: { body: Methods_1xrcwxj['post']['reqBody'], headers?: Methods_1xrcwxj['post']['reqHeaders'] | undefined, config?: T | undefined }) =>
                fetch<Methods_1xrcwxj['post']['resBody']>(prefix, `${prefix2}${PATH24}`, POST, option).json(),
              $post: (option: { body: Methods_1xrcwxj['post']['reqBody'], headers?: Methods_1xrcwxj['post']['reqHeaders'] | undefined, config?: T | undefined }) =>
                fetch<Methods_1xrcwxj['post']['resBody']>(prefix, `${prefix2}${PATH24}`, POST, option).json().then(r => r.body),
              $path: () => `${prefix}${prefix2}${PATH24}`,
            },
            comments: {
              get: (option?: { query?: Methods_1n6zere['get']['query'] | undefined, headers?: Methods_1n6zere['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                fetch<Methods_1n6zere['get']['resBody']>(prefix, `${prefix2}${PATH25}`, GET, option).json(),
              $get: (option?: { query?: Methods_1n6zere['get']['query'] | undefined, headers?: Methods_1n6zere['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                fetch<Methods_1n6zere['get']['resBody']>(prefix, `${prefix2}${PATH25}`, GET, option).json().then(r => r.body),
              post: (option: { body: Methods_1n6zere['post']['reqBody'], headers: Methods_1n6zere['post']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_1n6zere['post']['resBody']>(prefix, `${prefix2}${PATH25}`, POST, option).json(),
              $post: (option: { body: Methods_1n6zere['post']['reqBody'], headers: Methods_1n6zere['post']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_1n6zere['post']['resBody']>(prefix, `${prefix2}${PATH25}`, POST, option).json().then(r => r.body),
              delete: (option: { query: Methods_1n6zere['delete']['query'], headers: Methods_1n6zere['delete']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_1n6zere['delete']['resBody']>(prefix, `${prefix2}${PATH25}`, DELETE, option).json(),
              $delete: (option: { query: Methods_1n6zere['delete']['query'], headers: Methods_1n6zere['delete']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_1n6zere['delete']['resBody']>(prefix, `${prefix2}${PATH25}`, DELETE, option).json().then(r => r.body),
              $path: (option?: { method?: 'get' | undefined; query: Methods_1n6zere['get']['query'] } | { method: 'delete'; query: Methods_1n6zere['delete']['query'] } | undefined) =>
                `${prefix}${prefix2}${PATH25}${option && option.query ? `?${dataToURLString(option.query)}` : ''}`,
            },
            count: {
              get: (option?: { headers?: Methods_1lxg5o7['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                fetch<Methods_1lxg5o7['get']['resBody']>(prefix, `${prefix2}${PATH26}`, GET, option).json(),
              $get: (option?: { headers?: Methods_1lxg5o7['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                fetch<Methods_1lxg5o7['get']['resBody']>(prefix, `${prefix2}${PATH26}`, GET, option).json().then(r => r.body),
              $path: () => `${prefix}${prefix2}${PATH26}`,
            },
            url: {
              get: (option?: { headers?: Methods_hchnah['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                fetch<Methods_hchnah['get']['resBody']>(prefix, `${prefix2}${PATH27}`, GET, option).json(),
              $get: (option?: { headers?: Methods_hchnah['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                fetch<Methods_hchnah['get']['resBody']>(prefix, `${prefix2}${PATH27}`, GET, option).json().then(r => r.body),
              $path: () => `${prefix}${prefix2}${PATH27}`,
            },
            get: (option?: { headers?: Methods_l6a9uv['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
              fetch<Methods_l6a9uv['get']['resBody']>(prefix, prefix2, GET, option).json(),
            $get: (option?: { headers?: Methods_l6a9uv['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
              fetch<Methods_l6a9uv['get']['resBody']>(prefix, prefix2, GET, option).json().then(r => r.body),
            $path: () => `${prefix}${prefix2}`,
          };
        },
        explore: {
          get: (option?: { headers?: Methods_1ou31sr['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
            fetch<Methods_1ou31sr['get']['resBody']>(prefix, PATH28, GET, option).json(),
          $get: (option?: { headers?: Methods_1ou31sr['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
            fetch<Methods_1ou31sr['get']['resBody']>(prefix, PATH28, GET, option).json().then(r => r.body),
          $path: () => `${prefix}${PATH28}`,
        },
        find: {
          _slug: (val3: string) => {
            const prefix3 = `${PATH29}/${val3}`;

            return {
              _idInTenant: (val4: number) => {
                const prefix4 = `${prefix3}/${val4}`;

                return {
                  get: (option?: { headers?: Methods_1jqr2r8['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                    fetch<Methods_1jqr2r8['get']['resBody']>(prefix, prefix4, GET, option).json(),
                  $get: (option?: { headers?: Methods_1jqr2r8['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                    fetch<Methods_1jqr2r8['get']['resBody']>(prefix, prefix4, GET, option).json().then(r => r.body),
                  $path: () => `${prefix}${prefix4}`,
                };
              },
            };
          },
        },
      },
      streams: {
        _liveId: (val2: number) => {
          const prefix2 = `${PATH30}/${val2}`;

          return {
            action: {
              post: (option: { body: Methods_1rprl8g['post']['reqBody'], headers: Methods_1rprl8g['post']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_1rprl8g['post']['resBody']>(prefix, `${prefix2}${PATH31}`, POST, option).json(),
              $post: (option: { body: Methods_1rprl8g['post']['reqBody'], headers: Methods_1rprl8g['post']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_1rprl8g['post']['resBody']>(prefix, `${prefix2}${PATH31}`, POST, option).json().then(r => r.body),
              $path: () => `${prefix}${prefix2}${PATH31}`,
            },
            comment_viewer_url: {
              get: (option: { headers: Methods_xu6x0k['get']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_xu6x0k['get']['resBody']>(prefix, `${prefix2}${PATH32}`, GET, option).json(),
              $get: (option: { headers: Methods_xu6x0k['get']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_xu6x0k['get']['resBody']>(prefix, `${prefix2}${PATH32}`, GET, option).json().then(r => r.body),
              $path: () => `${prefix}${prefix2}${PATH32}`,
            },
            recording: {
              post: (option: { headers: Methods_1atwewx['post']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_1atwewx['post']['resBody']>(prefix, `${prefix2}${PATH33}`, POST, option).json(),
              $post: (option: { headers: Methods_1atwewx['post']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_1atwewx['post']['resBody']>(prefix, `${prefix2}${PATH33}`, POST, option).json().then(r => r.body),
              delete: (option: { headers: Methods_1atwewx['delete']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_1atwewx['delete']['resBody']>(prefix, `${prefix2}${PATH33}`, DELETE, option).json(),
              $delete: (option: { headers: Methods_1atwewx['delete']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_1atwewx['delete']['resBody']>(prefix, `${prefix2}${PATH33}`, DELETE, option).json().then(r => r.body),
              $path: () => `${prefix}${prefix2}${PATH33}`,
            },
            url: {
              get: (option: { headers: Methods_dnsr['get']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_dnsr['get']['resBody']>(prefix, `${prefix2}${PATH27}`, GET, option).json(),
              $get: (option: { headers: Methods_dnsr['get']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_dnsr['get']['resBody']>(prefix, `${prefix2}${PATH27}`, GET, option).json().then(r => r.body),
              $path: () => `${prefix}${prefix2}${PATH27}`,
            },
            patch: (option: { body: Methods_1veam95['patch']['reqBody'], headers: Methods_1veam95['patch']['reqHeaders'], config?: T | undefined }) =>
              fetch<Methods_1veam95['patch']['resBody']>(prefix, prefix2, PATCH, option).json(),
            $patch: (option: { body: Methods_1veam95['patch']['reqBody'], headers: Methods_1veam95['patch']['reqHeaders'], config?: T | undefined }) =>
              fetch<Methods_1veam95['patch']['resBody']>(prefix, prefix2, PATCH, option).json().then(r => r.body),
            get: (option: { headers: Methods_1veam95['get']['reqHeaders'], config?: T | undefined }) =>
              fetch<Methods_1veam95['get']['resBody']>(prefix, prefix2, GET, option).json(),
            $get: (option: { headers: Methods_1veam95['get']['reqHeaders'], config?: T | undefined }) =>
              fetch<Methods_1veam95['get']['resBody']>(prefix, prefix2, GET, option).json().then(r => r.body),
            delete: (option: { headers: Methods_1veam95['delete']['reqHeaders'], config?: T | undefined }) =>
              fetch<Methods_1veam95['delete']['resBody']>(prefix, prefix2, DELETE, option).json(),
            $delete: (option: { headers: Methods_1veam95['delete']['reqHeaders'], config?: T | undefined }) =>
              fetch<Methods_1veam95['delete']['resBody']>(prefix, prefix2, DELETE, option).json().then(r => r.body),
            $path: () => `${prefix}${prefix2}`,
          };
        },
        thumbnail: {
          post: (option: { body: Methods_9qhh6i['post']['reqBody'], headers: Methods_9qhh6i['post']['reqHeaders'], config?: T | undefined }) =>
            fetch<Methods_9qhh6i['post']['resBody']>(prefix, PATH34, POST, option, 'FormData').json(),
          $post: (option: { body: Methods_9qhh6i['post']['reqBody'], headers: Methods_9qhh6i['post']['reqHeaders'], config?: T | undefined }) =>
            fetch<Methods_9qhh6i['post']['resBody']>(prefix, PATH34, POST, option, 'FormData').json().then(r => r.body),
          $path: () => `${prefix}${PATH34}`,
        },
        post: (option: { body: Methods_5gnb9l['post']['reqBody'], headers: Methods_5gnb9l['post']['reqHeaders'], config?: T | undefined }) =>
          fetch<Methods_5gnb9l['post']['resBody']>(prefix, PATH30, POST, option).json(),
        $post: (option: { body: Methods_5gnb9l['post']['reqBody'], headers: Methods_5gnb9l['post']['reqHeaders'], config?: T | undefined }) =>
          fetch<Methods_5gnb9l['post']['resBody']>(prefix, PATH30, POST, option).json().then(r => r.body),
        $path: () => `${prefix}${PATH30}`,
      },
      tenants: {
        _tenantId: (val2: number) => {
          const prefix2 = `${PATH35}/${val2}`;

          return {
            auto_mod: {
              _id: (val4: number) => {
                const prefix4 = `${prefix2}${PATH36}/${val4}`;

                return {
                  delete: (option: { headers: Methods_bvnwsq['delete']['reqHeaders'], config?: T | undefined }) =>
                    fetch<Methods_bvnwsq['delete']['resBody']>(prefix, prefix4, DELETE, option).json(),
                  $delete: (option: { headers: Methods_bvnwsq['delete']['reqHeaders'], config?: T | undefined }) =>
                    fetch<Methods_bvnwsq['delete']['resBody']>(prefix, prefix4, DELETE, option).json().then(r => r.body),
                  $path: () => `${prefix}${prefix4}`,
                };
              },
              get: (option: { headers: Methods_oshzm6['get']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_oshzm6['get']['resBody']>(prefix, `${prefix2}${PATH36}`, GET, option).json(),
              $get: (option: { headers: Methods_oshzm6['get']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_oshzm6['get']['resBody']>(prefix, `${prefix2}${PATH36}`, GET, option).json().then(r => r.body),
              post: (option: { body: Methods_oshzm6['post']['reqBody'], headers: Methods_oshzm6['post']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_oshzm6['post']['resBody']>(prefix, `${prefix2}${PATH36}`, POST, option).json(),
              $post: (option: { body: Methods_oshzm6['post']['reqBody'], headers: Methods_oshzm6['post']['reqHeaders'], config?: T | undefined }) =>
                fetch<Methods_oshzm6['post']['resBody']>(prefix, `${prefix2}${PATH36}`, POST, option).json().then(r => r.body),
              $path: () => `${prefix}${prefix2}${PATH36}`,
            },
            lives: {
              get: (option?: { query?: Methods_14fcgzb['get']['query'] | undefined, headers?: Methods_14fcgzb['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                fetch<Methods_14fcgzb['get']['resBody']>(prefix, `${prefix2}${PATH37}`, GET, option).json(),
              $get: (option?: { query?: Methods_14fcgzb['get']['query'] | undefined, headers?: Methods_14fcgzb['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                fetch<Methods_14fcgzb['get']['resBody']>(prefix, `${prefix2}${PATH37}`, GET, option).json().then(r => r.body),
              $path: (option?: { method?: 'get' | undefined; query: Methods_14fcgzb['get']['query'] } | undefined) =>
                `${prefix}${prefix2}${PATH37}${option && option.query ? `?${dataToURLString(option.query)}` : ''}`,
            },
            patch: (option: { body: Methods_e5218j['patch']['reqBody'], headers: Methods_e5218j['patch']['reqHeaders'], config?: T | undefined }) =>
              fetch<Methods_e5218j['patch']['resBody']>(prefix, prefix2, PATCH, option).json(),
            $patch: (option: { body: Methods_e5218j['patch']['reqBody'], headers: Methods_e5218j['patch']['reqHeaders'], config?: T | undefined }) =>
              fetch<Methods_e5218j['patch']['resBody']>(prefix, prefix2, PATCH, option).json().then(r => r.body),
            get: (option: { headers: Methods_e5218j['get']['reqHeaders'], config?: T | undefined }) =>
              fetch<Methods_e5218j['get']['resBody']>(prefix, prefix2, GET, option).json(),
            $get: (option: { headers: Methods_e5218j['get']['reqHeaders'], config?: T | undefined }) =>
              fetch<Methods_e5218j['get']['resBody']>(prefix, prefix2, GET, option).json().then(r => r.body),
            $path: () => `${prefix}${prefix2}`,
          };
        },
        find: {
          _slugOrId: (val3: number | string) => {
            const prefix3 = `${PATH38}/${val3}`;

            return {
              lives: {
                get: (option?: { query?: Methods_1dslozc['get']['query'] | undefined, headers?: Methods_1dslozc['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                  fetch<Methods_1dslozc['get']['resBody']>(prefix, `${prefix3}${PATH37}`, GET, option).json(),
                $get: (option?: { query?: Methods_1dslozc['get']['query'] | undefined, headers?: Methods_1dslozc['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                  fetch<Methods_1dslozc['get']['resBody']>(prefix, `${prefix3}${PATH37}`, GET, option).json().then(r => r.body),
                $path: (option?: { method?: 'get' | undefined; query: Methods_1dslozc['get']['query'] } | undefined) =>
                  `${prefix}${prefix3}${PATH37}${option && option.query ? `?${dataToURLString(option.query)}` : ''}`,
              },
              get: (option?: { headers?: Methods_15me5i4['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                fetch<Methods_15me5i4['get']['resBody']>(prefix, prefix3, GET, option).json(),
              $get: (option?: { headers?: Methods_15me5i4['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
                fetch<Methods_15me5i4['get']['resBody']>(prefix, prefix3, GET, option).json().then(r => r.body),
              $path: () => `${prefix}${prefix3}`,
            };
          },
        },
        get: (option: { headers: Methods_1jkaejl['get']['reqHeaders'], config?: T | undefined }) =>
          fetch<Methods_1jkaejl['get']['resBody']>(prefix, PATH35, GET, option).json(),
        $get: (option: { headers: Methods_1jkaejl['get']['reqHeaders'], config?: T | undefined }) =>
          fetch<Methods_1jkaejl['get']['resBody']>(prefix, PATH35, GET, option).json().then(r => r.body),
        post: (option: { body: Methods_1jkaejl['post']['reqBody'], headers: Methods_1jkaejl['post']['reqHeaders'], config?: T | undefined }) =>
          fetch<Methods_1jkaejl['post']['resBody']>(prefix, PATH35, POST, option).json(),
        $post: (option: { body: Methods_1jkaejl['post']['reqBody'], headers: Methods_1jkaejl['post']['reqHeaders'], config?: T | undefined }) =>
          fetch<Methods_1jkaejl['post']['resBody']>(prefix, PATH35, POST, option).json().then(r => r.body),
        $path: () => `${prefix}${PATH35}`,
      },
      users: {
        _userId: (val2: number) => {
          const prefix2 = `${PATH39}/${val2}`;

          return {
            get: (option?: { headers?: Methods_1npqkyd['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
              fetch<Methods_1npqkyd['get']['resBody']>(prefix, prefix2, GET, option).json(),
            $get: (option?: { headers?: Methods_1npqkyd['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
              fetch<Methods_1npqkyd['get']['resBody']>(prefix, prefix2, GET, option).json().then(r => r.body),
            $path: () => `${prefix}${prefix2}`,
          };
        },
        me: {
          get: (option: { headers: Methods_zyr5pb['get']['reqHeaders'], config?: T | undefined }) =>
            fetch<Methods_zyr5pb['get']['resBody']>(prefix, PATH40, GET, option).json(),
          $get: (option: { headers: Methods_zyr5pb['get']['reqHeaders'], config?: T | undefined }) =>
            fetch<Methods_zyr5pb['get']['resBody']>(prefix, PATH40, GET, option).json().then(r => r.body),
          $path: () => `${prefix}${PATH40}`,
        },
      },
      videos: {
        _liveId: (val2: number) => {
          const prefix2 = `${PATH41}/${val2}`;

          return {
            event: {
              post: (option: { body: Methods_117kp4t['post']['reqBody'], headers?: Methods_117kp4t['post']['reqHeaders'] | undefined, config?: T | undefined }) =>
                fetch<Methods_117kp4t['post']['resBody']>(prefix, `${prefix2}${PATH42}`, POST, option).json(),
              $post: (option: { body: Methods_117kp4t['post']['reqBody'], headers?: Methods_117kp4t['post']['reqHeaders'] | undefined, config?: T | undefined }) =>
                fetch<Methods_117kp4t['post']['resBody']>(prefix, `${prefix2}${PATH42}`, POST, option).json().then(r => r.body),
              $path: () => `${prefix}${prefix2}${PATH42}`,
            },
            get: (option?: { headers?: Methods_1g8nz8q['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
              fetch<Methods_1g8nz8q['get']['resBody']>(prefix, prefix2, GET, option).json(),
            $get: (option?: { headers?: Methods_1g8nz8q['get']['reqHeaders'] | undefined, config?: T | undefined } | undefined) =>
              fetch<Methods_1g8nz8q['get']['resBody']>(prefix, prefix2, GET, option).json().then(r => r.body),
            $path: () => `${prefix}${prefix2}`,
          };
        },
      },
    },
  };
};

export type ApiInstance = ReturnType<typeof api>;
export default api;
