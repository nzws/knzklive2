import { MOCK_URL } from './config.ts';
import { startMock, startServer, stopAll } from './process.ts';

export default async () => {
  await startMock();
  await startServer(MOCK_URL);

  return stopAll;
};
