import { FC, useSyncExternalStore } from 'react';
import { CustomFormatConfig, FormattedTime } from 'react-intl';

type Props = {
  value?: string | number | Date;
} & Intl.DateTimeFormatOptions &
  CustomFormatConfig;

export const formatDateTimeConfig = {
  year: 'numeric',
  month: 'long',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit'
} as const;

const subscribe = () => () => undefined;

export const FormattedDateTime: FC<Props> = ({ value, ...props }) => {
  // サーバーと閲覧者のタイムゾーンは異なるため、ハイドレーションが終わってから現地時刻にする
  const isHydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false
  );

  return (
    <FormattedTime
      year="numeric"
      month="long"
      day="2-digit"
      hour="2-digit"
      minute="2-digit"
      timeZone={isHydrated ? undefined : 'UTC'}
      value={value}
      {...props}
    />
  );
};
