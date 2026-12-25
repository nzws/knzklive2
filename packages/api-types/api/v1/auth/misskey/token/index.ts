export type Methods = {
  post: {
    reqBody: {
      domain: string;
      code: string;
      codeVerifier: string;
    };

    resBody: {
      misskeyToken: string;
      liveToken: string;
    };
  };
};
