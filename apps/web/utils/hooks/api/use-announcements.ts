import useSWR from 'swr';

type Announcement = {
  url: string;
  title: string;
  id: string;
};

const fetcher = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) {
    // お知らせが未設定、または取得に失敗してもページ自体は表示する
    return [];
  }

  return (await res.json()) as Announcement[];
};

export const useAnnouncements = () => {
  const { data } = useSWR('/api/announcements', fetcher, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false
  });

  return data;
};
