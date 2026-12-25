export type Methods = {
  post: {
    reqBody: {
      domain: string;
      code: string;
      codeVerifier: string;
    };

    resBody: {
      mycroblogToken: string;
      liveToken: string;
    };
  };
};
