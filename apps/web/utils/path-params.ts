/** テナントの slug として使える文字だけか */
export const isValidSlug = (slug: string) => /^[a-z0-9]{1,100}$/i.test(slug);

export const isValidId = (id: string) => /^[1-9]\d{0,9}$/.test(id);
