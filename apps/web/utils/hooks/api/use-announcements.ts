import useSWR from 'swr';

type Announcement = {
  url: string;
  title: string;
  id: string;
};

const fetcher = async (url: string) => {
  const res = await fetch(url);
  if (res.status === 400) {
    // お知らせが設定されていない
    return [];
  }
  if (!res.ok) {
    throw new Error('Failed to fetch announcements');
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
