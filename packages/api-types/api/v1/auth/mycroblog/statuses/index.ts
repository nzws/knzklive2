export type Methods = {
  post: {
    reqBody: {
      domain: string;
      token: string;
      text: string;
      visibility: 'public' | 'unlisted';
    };

    resBody: { success: boolean };
  };
};
