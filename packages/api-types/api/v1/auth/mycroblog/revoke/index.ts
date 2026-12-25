export type Methods = {
  post: {
    reqBody: {
      domain?: string;
      mycroblogToken?: string;
      liveToken?: string;
    };

    resBody: { success: boolean };
  };
};
