import { NextApiRequest, NextApiResponse } from 'next';

/** IOS_APP_IDS のアプリを、このドメインの webcredentials として Apple に示す */
const api = (_: NextApiRequest, res: NextApiResponse) => {
  const apps = (process.env.IOS_APP_IDS || '')
    .split(',')
    .map(id => id.trim())
    .filter(Boolean);
  if (!apps.length) {
    res.status(404).end();
    return;
  }

  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.status(200).json({ webcredentials: { apps } });
};

export default api;
