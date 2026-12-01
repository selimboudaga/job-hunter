import type { MetadataRoute } from 'next';

/** Private tool without auth: no crawler may index anything (next.config.ts also sends X-Robots-Tag: noindex). */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', disallow: '/' } };
}
