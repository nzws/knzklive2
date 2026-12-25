/** テナントの slug として使える文字だけか */
export const isValidSlug = (slug: string) =>
  slug.length <= 100 && /^[a-z0-9_](?:[a-z0-9_.-]*[a-z0-9_])?$/i.test(slug);

export const isValidId = (id: string) => /^[1-9]\d{0,9}$/.test(id);
