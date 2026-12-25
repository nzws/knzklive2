import aspida from '@aspida/fetch';
import { api } from 'api-types';

export const baseURL = process.env.SERVER_ENDPOINT || '';
export const serverToken = process.env.SERVER_TOKEN || '';

const fetchConfig = {
  baseURL,
  throwHttpErrors: true
};

// 応答がないまま、後の処理を待たせ続けないようにする
const fetchWithTimeout: typeof fetch = (input, init) =>
  fetch(input, { signal: AbortSignal.timeout(30 * 1000), ...init });

export const client = api(aspida(fetchWithTimeout, fetchConfig));
