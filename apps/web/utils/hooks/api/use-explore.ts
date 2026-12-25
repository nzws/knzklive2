import useAspidaSWR from '@aspida/swr';
import { client } from '~/utils/api/client';
import { useAPIError } from './use-api-error';

export const useExplore = () => {
  // oxlint-disable-next-line typescript/no-unsafe-assignment
  const { data, error } = useAspidaSWR(client.v1.lives.explore);
  useAPIError(error);

  const isLoading = data === undefined && error === undefined;

  return [data, isLoading] as const;
};
