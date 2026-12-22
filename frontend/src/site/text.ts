export const T = (s: string, p?: Record<string, string | number>) => (p ? s.replace(/\{(\w+)\}/g, (a, k) => (k in p ? String(p[k]) : a)) : s);
export const N = (n: number, one: string, many: string, p?: Record<string, string | number>) => T(n === 1 ? one : many, { n: n.toLocaleString('en'), ...p });
