import { Middleware } from 'koa';

export const middlewareCatch: Middleware = async (ctx, next) => {
  try {
    await next();
  } catch (err) {
    const e = err as Record<string, unknown>;
    const code = e?.statusCode || e?.status || 500;

    if (code === 500) {
      // Redis のエラーにはコマンドの引数がすべて含まれる
      console.error(err instanceof Error && 'command' in err ? err.stack : err);

      ctx.status = 500;
      ctx.body = {
        errorCode: 'internal_server_error'
      };
    }
  }
};
