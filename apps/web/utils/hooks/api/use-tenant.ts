import useAspidaSWR from '@aspida/swr';
import { TenantPublic } from 'api-types/common/types';
import { client } from '~/utils/api/client';
import { useAPIError } from './use-api-error';

export const useTenant = (
  slug?: string | number,
  fallbackData?: TenantPublic
) => {
  // oxlint-disable-next-line typescript/no-unsafe-assignment
  const { data, error } = useAspidaSWR(
    client.v1.tenants.find._slugOrId(encodeURIComponent(slug || '')),
    {
      fallbackData,
      key: slug ? undefined : null
    }
  );
  useAPIError(error);

  return [data];
};
